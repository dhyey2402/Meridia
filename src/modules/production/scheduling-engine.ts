import Decimal from "decimal.js";
import {
  addCalendarDays,
  addWorkingDays,
  diffCalendarDays,
  isWorkingDay,
  nextWorkingDay,
  subtractWorkingDays,
  toIsoDate,
  toUtcDate,
  type WeekdayCode,
} from "@/lib/dates/calendar";
import type {
  AssessmentStatus,
  EvaluationPipelineInput,
  ProductionResourceInput,
  ProductionScheduleOutput,
  ResourceScheduleBreakdown,
  TimelineSegment,
} from "@/modules/decisions/types";

const WHOLE_PIECE_UNITS = new Set([
  "PCS",
  "PC",
  "NOS",
  "NO",
  "SET",
  "SETS",
  "UNIT",
  "UNITS",
  "EA",
  "EACH",
]);

function computePerMachineDailyHours(
  resource: ProductionResourceInput,
  date: Date,
  companyHolidays: string[]
): Decimal {
  if (!resource.isActive) return new Decimal(0);
  const workingDays: WeekdayCode[] =
    resource.workingDays.length > 0
      ? resource.workingDays
      : ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

  if (!isWorkingDay(date, workingDays, companyHolidays)) {
    return new Decimal(0);
  }
  const iso = toIsoDate(date);
  if (resource.maintenanceDates.includes(iso)) {
    return new Decimal(0);
  }

  const hoursPerShift = new Decimal(resource.workingHoursPerDay);
  const shifts = new Decimal(Math.max(1, resource.shifts));
  const downtimePerMachine = new Decimal(resource.plannedDowntimeHoursPerDay || 0);
  const eff = new Decimal(resource.efficiencyPct || 85).div(100);

  const grossPerMachine = hoursPerShift.mul(shifts).minus(downtimePerMachine);
  if (grossPerMachine.lte(0)) return new Decimal(0);
  return grossPerMachine.mul(eff);
}

/**
 * Deterministic date-based production, material, QA, and packaging scheduling engine.
 * - Computes setups per started batch using adjusted quantity and batch size.
 * - Respects whole-piece units, resource calendars, separate machines, and existing commitments.
 * - Tracks intra-day shift finish fractions across sequential operations.
 * - Subtracts working days accurately for deadline windows.
 */
export function runProductionAndMaterialSchedule(
  input: EvaluationPipelineInput
): ProductionScheduleOutput {
  const companyWorkingDays =
    input.rules.workingDays.length > 0
      ? input.rules.workingDays
      : (["MON", "TUE", "WED", "THU", "FRI", "SAT"] as WeekdayCode[]);
  const companyHolidays = input.rules.holidays ?? [];
  const horizonDays = Math.max(30, Math.min(365, input.rules.planningHorizonDays || 180));

  const orderConfirmDate = toIsoDate(
    input.expectedOrderConfirmDate || input.evaluationReferenceDate || input.rfqDate
  );
  const confirmUtc = toUtcDate(orderConfirmDate);
  const requestedUtc = toUtcDate(input.requestedCargoReadyDate);

  const missingItems: string[] = [];
  const warnings: string[] = [];

  // 1. Material Availability Assessment
  let materialStatus: AssessmentStatus = "PASS";
  let latestMaterialReadyUtc = confirmUtc;
  let bindingMaterialName: string | null = null;
  const materialAssessments: ProductionScheduleOutput["materialAssessments"] = [];
  const materialCoverageMode: "EXPLICIT_CONFIRMED" | "UNREVIEWED_ASSUMED" =
    input.materials.length > 0 ? "EXPLICIT_CONFIRMED" : "UNREVIEWED_ASSUMED";

  if (input.materials.length === 0) {
    warnings.push(
      "Material requirements were not explicitly entered (unreviewed); assuming standard stock availability on order confirmation."
    );
  } else {
    for (const mat of input.materials) {
      const reqQty = new Decimal(mat.requiredQuantity);
      const availQty = new Decimal(mat.availableQuantity || 0);
      const shortfall = Decimal.max(new Decimal(0), reqQty.minus(availQty));

      if (shortfall.eq(0)) {
        materialAssessments.push({
          materialName: mat.materialName,
          requiredQty: reqQty.toString(),
          availableQty: availQty.toString(),
          shortfallQty: "0",
          readyDate: orderConfirmDate,
          status: "PASS",
          note: "Confirmed stock available in inventory.",
        });
      } else {
        let readyUtc: Date | null = null;
        let note = "";
        if (mat.expectedArrivalDate) {
          readyUtc = toUtcDate(mat.expectedArrivalDate);
          note = `Shortfall of ${shortfall.toString()} ${mat.unit}; expected arrival on ${toIsoDate(readyUtc)}.`;
        } else if (mat.procurementLeadDays > 0) {
          readyUtc = addCalendarDays(confirmUtc, mat.procurementLeadDays);
          note = `Shortfall of ${shortfall.toString()} ${mat.unit}; procurement lead time ${mat.procurementLeadDays} days.`;
        } else {
          materialStatus = "MISSING";
          missingItems.push(
            `Material "${mat.materialName}" has a known shortfall of ${shortfall.toString()} ${mat.unit} without an arrival date or procurement lead time.`
          );
          materialAssessments.push({
            materialName: mat.materialName,
            requiredQty: reqQty.toString(),
            availableQty: availQty.toString(),
            shortfallQty: shortfall.toString(),
            readyDate: null,
            status: "MISSING",
            note: "Missing arrival date and procurement lead time.",
          });
          continue;
        }

        if (readyUtc.getTime() > latestMaterialReadyUtc.getTime()) {
          latestMaterialReadyUtc = readyUtc;
          bindingMaterialName = mat.materialName;
        }
        materialAssessments.push({
          materialName: mat.materialName,
          requiredQty: reqQty.toString(),
          availableQty: availQty.toString(),
          shortfallQty: shortfall.toString(),
          readyDate: toIsoDate(readyUtc),
          status: "PASS",
          note,
        });
      }
    }
  }

  const materialReadyDate =
    materialStatus === "MISSING" ? null : toIsoDate(latestMaterialReadyUtc);
  const materialDelayDays = Math.max(
    0,
    diffCalendarDays(latestMaterialReadyUtc, confirmUtc)
  );

  // 2. Build Per-Machine Capacity Map over Planning Horizon [confirmUtc, confirmUtc + horizonDays]
  const resourceMap = new Map<string, ProductionResourceInput>();
  for (const r of input.resources) {
    resourceMap.set(r.id, r);
  }

  // Per resource -> per ISO date -> array of remaining hours per separate machine [m0, m1, ...]
  const machineAvail = new Map<string, Map<string, Decimal[]>>();
  const dailyGrossTotal = new Map<string, Map<string, Decimal>>();
  const dailyCommittedTotal = new Map<string, Map<string, Decimal>>();

  for (const r of input.resources) {
    const mCount = Math.max(1, r.machineCount);
    const availByDay = new Map<string, Decimal[]>();
    const grossByDay = new Map<string, Decimal>();
    const commByDay = new Map<string, Decimal>();

    for (let d = 0; d <= horizonDays; d++) {
      const dayUtc = addCalendarDays(confirmUtc, d);
      const iso = toIsoDate(dayUtc);
      const perMachine = computePerMachineDailyHours(r, dayUtc, companyHolidays);
      availByDay.set(
        iso,
        Array.from({ length: mCount }, () => perMachine)
      );
      grossByDay.set(iso, perMachine.mul(mCount));
      commByDay.set(iso, new Decimal(0));
    }

    machineAvail.set(r.id, availByDay);
    dailyGrossTotal.set(r.id, grossByDay);
    dailyCommittedTotal.set(r.id, commByDay);
  }

  // Deduct existing confirmed commitments sequentially across available machine slots on each day
  for (const comm of input.commitments) {
    if (comm.status !== "CONFIRMED") continue;
    const availByDay = machineAvail.get(comm.resourceId);
    const commByDay = dailyCommittedTotal.get(comm.resourceId);
    if (!availByDay || !commByDay) continue;

    let remainingTotal = new Decimal(comm.committedHoursTotal);
    const perDayCap = new Decimal(comm.committedHoursPerDay);
    const commStart = toUtcDate(comm.startDate);
    const commEnd = toUtcDate(comm.endDate);

    for (let d = 0; d <= horizonDays && remainingTotal.gt(0); d++) {
      const dayUtc = addCalendarDays(confirmUtc, d);
      if (dayUtc.getTime() < commStart.getTime() || dayUtc.getTime() > commEnd.getTime()) {
        continue;
      }
      const iso = toIsoDate(dayUtc);
      const slots = availByDay.get(iso);
      if (!slots) continue;

      let dayBudget = Decimal.min(perDayCap, remainingTotal);
      let deductedDay = new Decimal(0);

      for (let m = 0; m < slots.length && dayBudget.gt(0); m++) {
        const cap = slots[m]!;
        if (cap.lte(0)) continue;
        const take = Decimal.min(cap, dayBudget);
        slots[m] = cap.minus(take);
        dayBudget = dayBudget.minus(take);
        remainingTotal = remainingTotal.minus(take);
        deductedDay = deductedDay.plus(take);
      }

      if (deductedDay.gt(0)) {
        commByDay.set(iso, (commByDay.get(iso) ?? new Decimal(0)).plus(deductedDay));
      }
    }
  }

  // 3. Validate operations & batch sizes across all line items
  let hasMissingRouting = false;
  for (const line of input.lineItems) {
    if (line.typicalBatchSize <= 0) {
      hasMissingRouting = true;
      missingItems.push(
        `Product "${line.productName}" must have a positive typical batch size to calculate setups.`
      );
    }
    if (line.operations.length === 0) {
      hasMissingRouting = true;
      missingItems.push(
        `Product "${line.productName}" has no production operation or default resource assigned.`
      );
      continue;
    }
    for (const op of line.operations) {
      if (!resourceMap.has(op.resourceId)) {
        hasMissingRouting = true;
        missingItems.push(
          `Operation "${op.operationName}" for "${line.productName}" references an inactive or missing resource.`
        );
      }
    }
  }

  if (hasMissingRouting || materialStatus === "MISSING") {
    return {
      productionStatus: hasMissingRouting ? "MISSING" : "PASS",
      materialStatus,
      deadlineStatus: "MISSING",
      materialCoverageMode,
      orderConfirmDate,
      materialReadyDate,
      materialDelayDays,
      earliestProductionStartDate: null,
      productionCompletionDate: null,
      qaCompletionDate: null,
      packagingCompletionDate: null,
      feasibleCargoReadyDate: null,
      requestedCargoReadyDate: input.requestedCargoReadyDate,
      delayDays: null,
      totalRequiredHours: "0.00",
      totalAvailableHoursInWindow: "0.00",
      overallUtilizationPct: "0.00",
      bottleneckResourceId: null,
      bottleneckResourceName: null,
      bindingMaterialName,
      capacityShortageHours: "0.00",
      resourceBreakdown: [],
      materialAssessments,
      timeline: [],
      missingItems,
      warnings,
    };
  }

  // 4. Deterministic Sequential Operation Scheduling with Batch Setups & Intra-Day Handoff
  const earliestPossibleStartUtc = nextWorkingDay(
    latestMaterialReadyUtc,
    companyWorkingDays,
    companyHolidays
  );

  const rfqHoursByResource = new Map<string, Decimal>();
  const startByResource = new Map<string, Date>();
  const endByResource = new Map<string, Date>();

  let overallStartUtc: Date | null = null;
  let overallProdEndUtc: Date | null = null;
  let totalRequiredHours = new Decimal(0);
  let horizonExceeded = false;

  const sortedLines = [...input.lineItems].sort((a, b) => a.lineNumber - b.lineNumber);

  for (const line of sortedLines) {
    const baseQty = new Decimal(line.quantity);
    const scrapPct = new Decimal(line.scrapPctOverride ?? line.standardScrapPct ?? 0);
    if (scrapPct.lt(0) || scrapPct.gte(100)) {
      throw new Error(`Invalid scrap percentage for ${line.productName}`);
    }
    const rawAdjustedQty = baseQty.div(new Decimal(1).minus(scrapPct.div(100)));
    const isWholePiece = WHOLE_PIECE_UNITS.has(line.unit.trim().toUpperCase());
    const adjustedQty = isWholePiece ? rawAdjustedQty.ceil() : rawAdjustedQty;

    const batchSize = new Decimal(Math.max(1, line.typicalBatchSize));
    const batchesStarted = adjustedQty.div(batchSize).ceil();
    const isSingleIndivisibleLot = adjustedQty.lte(1) || batchesStarted.eq(1);

    const ops = [...line.operations].sort((a, b) => a.sequence - b.sequence);

    // Track cursor day + consumed shift fraction [0..1] on cursor day for sequential handoff
    let lineCursorUtc = earliestPossibleStartUtc;
    let cursorUsedFraction = new Decimal(0);

    for (const op of ops) {
      const procHours = adjustedQty.mul(new Decimal(op.cycleTimeMinutes)).div(60);
      const setupHours = batchesStarted.mul(new Decimal(op.setupTimeMinutes)).div(60);
      const opRequiredHours = procHours.plus(setupHours);
      totalRequiredHours = totalRequiredHours.plus(opRequiredHours);

      rfqHoursByResource.set(
        op.resourceId,
        (rfqHoursByResource.get(op.resourceId) ?? new Decimal(0)).plus(opRequiredHours)
      );

      const res = resourceMap.get(op.resourceId);
      const availByDay = machineAvail.get(op.resourceId);
      if (!res || !availByDay) {
        horizonExceeded = true;
        continue;
      }

      let remainingOpHours = opRequiredHours;
      let opStartUtc: Date | null = null;
      let opEndUtc: Date | null = null;
      let opEndFraction = new Decimal(1);

      const dayOffset = Math.max(0, diffCalendarDays(lineCursorUtc, confirmUtc));

      for (let d = dayOffset; d <= horizonDays && remainingOpHours.gt(0); d++) {
        const dayUtc = addCalendarDays(confirmUtc, d);
        const iso = toIsoDate(dayUtc);
        const slots = availByDay.get(iso);
        if (!slots || slots.length === 0) continue;

        const fullShiftHoursPerMachine = computePerMachineDailyHours(
          res,
          dayUtc,
          companyHolidays
        );
        if (fullShiftHoursPerMachine.lte(0)) continue;

        // If on predecessor's finish day, successor cannot consume before predecessor's finish fraction
        const startFracOnDay =
          d === dayOffset ? cursorUsedFraction : new Decimal(0);
        const maxRemainingShiftRatio = Decimal.max(
          new Decimal(0),
          new Decimal(1).minus(startFracOnDay)
        );
        if (maxRemainingShiftRatio.lte(0)) continue;

        const maxHoursPerMachineAfterHandoff = fullShiftHoursPerMachine.mul(
          maxRemainingShiftRatio
        );

        // An indivisible single piece/lot can run on at most ONE machine at a time;
        // multiple batches can utilize available parallel machines concurrently.
        const maxMachinesForOp = isSingleIndivisibleLot
          ? 1
          : Math.min(slots.length, batchesStarted.toNumber());

        let machinesUsedToday = 0;
        let maxFracUsedToday = startFracOnDay;

        // Sort or iterate machines with highest remaining hours first to minimize fragmentation
        const machineIndices = slots
          .map((hrs, idx) => ({ idx, hrs }))
          .sort((a, b) => b.hrs.cmp(a.hrs));

        for (const { idx } of machineIndices) {
          if (machinesUsedToday >= maxMachinesForOp || remainingOpHours.lte(0)) break;
          const slotCap = slots[idx]!;
          if (slotCap.lte(0)) continue;

          const usableOnSlot = Decimal.min(slotCap, maxHoursPerMachineAfterHandoff);
          if (usableOnSlot.lte(0)) continue;

          if (!opStartUtc) opStartUtc = dayUtc;
          const used = Decimal.min(usableOnSlot, remainingOpHours);
          slots[idx] = slotCap.minus(used);
          remainingOpHours = remainingOpHours.minus(used);
          opEndUtc = dayUtc;
          machinesUsedToday++;

          const fracAdded = used.div(fullShiftHoursPerMachine);
          const fracEnd = Decimal.min(new Decimal(1), startFracOnDay.plus(fracAdded));
          if (fracEnd.gt(maxFracUsedToday)) {
            maxFracUsedToday = fracEnd;
          }
        }

        if (remainingOpHours.lte(new Decimal("0.0001"))) {
          opEndFraction = maxFracUsedToday;
        }
      }

      if (remainingOpHours.gt(new Decimal("0.001"))) {
        horizonExceeded = true;
      }

      if (opStartUtc) {
        const prevResStart = startByResource.get(op.resourceId);
        if (!prevResStart || opStartUtc.getTime() < prevResStart.getTime()) {
          startByResource.set(op.resourceId, opStartUtc);
        }
        if (!overallStartUtc || opStartUtc.getTime() < overallStartUtc.getTime()) {
          overallStartUtc = opStartUtc;
        }
      }

      if (opEndUtc) {
        const prevResEnd = endByResource.get(op.resourceId);
        if (!prevResEnd || opEndUtc.getTime() > prevResEnd.getTime()) {
          endByResource.set(op.resourceId, opEndUtc);
        }
        if (!overallProdEndUtc || opEndUtc.getTime() > overallProdEndUtc.getTime()) {
          overallProdEndUtc = opEndUtc;
        }

        // Handoff to next operation: if current shift is exhausted (fraction >= 1), move to next working day
        if (opEndFraction.gte(new Decimal("0.9999"))) {
          lineCursorUtc = nextWorkingDay(
            addCalendarDays(opEndUtc, 1),
            companyWorkingDays,
            companyHolidays
          );
          cursorUsedFraction = new Decimal(0);
        } else {
          lineCursorUtc = opEndUtc;
          cursorUsedFraction = opEndFraction;
        }
      }
    }
  }

  if (horizonExceeded || !overallProdEndUtc || !overallStartUtc) {
    return {
      productionStatus: "FAIL",
      materialStatus,
      deadlineStatus: "FAIL",
      materialCoverageMode,
      orderConfirmDate,
      materialReadyDate,
      materialDelayDays,
      earliestProductionStartDate: overallStartUtc ? toIsoDate(overallStartUtc) : null,
      productionCompletionDate: null,
      qaCompletionDate: null,
      packagingCompletionDate: null,
      feasibleCargoReadyDate: null,
      requestedCargoReadyDate: input.requestedCargoReadyDate,
      delayDays: null,
      totalRequiredHours: totalRequiredHours.toFixed(2),
      totalAvailableHoursInWindow: "0.00",
      overallUtilizationPct: "100.00",
      bottleneckResourceId: null,
      bottleneckResourceName: "Planning Horizon Exceeded",
      bindingMaterialName,
      capacityShortageHours: totalRequiredHours.toFixed(2),
      resourceBreakdown: [],
      materialAssessments,
      timeline: [],
      missingItems,
      warnings: [
        ...warnings,
        `Required production capacity exceeds available capacity within the ${horizonDays}-day planning horizon.`,
      ],
    };
  }

  // 5. Post-production QA, Packaging, and Buffer
  const maxLineQa = Math.max(
    ...sortedLines.map((l) => l.defaultQaDays),
    input.rules.defaultQaDurationDays
  );
  const qaDays = input.qaDurationDaysOverride ?? maxLineQa;

  const maxLinePack = Math.max(
    ...sortedLines.map((l) => l.defaultPackagingDays),
    input.rules.defaultPackagingDurationDays
  );
  const packagingDays = input.packagingDurationDaysOverride ?? maxLinePack;
  const bufferDays =
    input.productionBufferDaysOverride ?? input.rules.defaultProductionBufferDays;

  const qaEndUtc =
    qaDays > 0
      ? addWorkingDays(overallProdEndUtc, qaDays, companyWorkingDays, companyHolidays)
      : overallProdEndUtc;
  const packEndUtc =
    packagingDays > 0
      ? addWorkingDays(qaEndUtc, packagingDays, companyWorkingDays, companyHolidays)
      : qaEndUtc;
  const feasibleCargoUtc =
    bufferDays > 0
      ? addWorkingDays(packEndUtc, bufferDays, companyWorkingDays, companyHolidays)
      : packEndUtc;

  const delayDays = diffCalendarDays(feasibleCargoUtc, requestedUtc);

  // 6. Resource Utilization & Bottleneck Breakdown inside Requested Window
  // Subtract QA + Packaging + Buffer working days from requested cargo-ready date properly!
  const postProdDays = qaDays + packagingDays + bufferDays;
  const requestedProdCutoffUtc =
    postProdDays > 0
      ? subtractWorkingDays(
          requestedUtc,
          postProdDays,
          companyWorkingDays,
          companyHolidays
        )
      : requestedUtc;

  const windowEndUtc =
    requestedProdCutoffUtc.getTime() >= earliestPossibleStartUtc.getTime()
      ? requestedProdCutoffUtc
      : earliestPossibleStartUtc;

  let bottleneckResourceId: string | null = null;
  let bottleneckResourceName: string | null = null;
  let maxDelayOrUtilScore = new Decimal(-1);
  let totalAvailableInWindow = new Decimal(0);
  let totalShortageHours = new Decimal(0);
  let totalIntrinsicShortageHours = new Decimal(0);

  const resourceBreakdown: ResourceScheduleBreakdown[] = [];

  for (const [resId, reqHrs] of rfqHoursByResource.entries()) {
    const res = resourceMap.get(resId)!;
    const grossMap = dailyGrossTotal.get(resId)!;
    const commMap = dailyCommittedTotal.get(resId)!;

    let netAvailInWindow = new Decimal(0);
    let netAvailFromConfirm = new Decimal(0);
    let commInWindow = new Decimal(0);

    // Total capacity from order confirmation through cutoff (ignoring material wait)
    if (requestedProdCutoffUtc.getTime() >= confirmUtc.getTime()) {
      const endFromConfirmIdx = Math.max(
        0,
        diffCalendarDays(requestedProdCutoffUtc, confirmUtc)
      );
      for (let d = 0; d <= endFromConfirmIdx && d <= horizonDays; d++) {
        const dayUtc = addCalendarDays(confirmUtc, d);
        const iso = toIsoDate(dayUtc);
        const gross = grossMap.get(iso) ?? new Decimal(0);
        const comm = commMap.get(iso) ?? new Decimal(0);
        netAvailFromConfirm = netAvailFromConfirm.plus(
          Decimal.max(new Decimal(0), gross.minus(comm))
        );
      }
    }

    // If requestedProdCutoffUtc < earliestPossibleStartUtc (e.g. material arrived after requested prod cutoff),
    // available production hours BEFORE the deadline inside the material-ready window are 0!
    if (requestedProdCutoffUtc.getTime() >= earliestPossibleStartUtc.getTime()) {
      const startIdx = Math.max(0, diffCalendarDays(earliestPossibleStartUtc, confirmUtc));
      const endIdx = Math.max(startIdx, diffCalendarDays(windowEndUtc, confirmUtc));

      for (let d = startIdx; d <= endIdx && d <= horizonDays; d++) {
        const dayUtc = addCalendarDays(confirmUtc, d);
        const iso = toIsoDate(dayUtc);
        const gross = grossMap.get(iso) ?? new Decimal(0);
        const comm = commMap.get(iso) ?? new Decimal(0);
        commInWindow = commInWindow.plus(comm);
        netAvailInWindow = netAvailInWindow.plus(
          Decimal.max(new Decimal(0), gross.minus(comm))
        );
      }
    }

    totalAvailableInWindow = totalAvailableInWindow.plus(netAvailInWindow);
    const shortage = Decimal.max(new Decimal(0), reqHrs.minus(netAvailInWindow));
    const intrinsicShortage = Decimal.max(
      new Decimal(0),
      reqHrs.minus(netAvailFromConfirm)
    );
    totalShortageHours = totalShortageHours.plus(shortage);
    totalIntrinsicShortageHours = totalIntrinsicShortageHours.plus(intrinsicShortage);

    const utilPct = netAvailInWindow.gt(0)
      ? reqHrs.div(netAvailInWindow).mul(100)
      : new Decimal(reqHrs.gt(0) ? 100 : 0);

    const resEnd = endByResource.get(resId);
    const score = shortage.gt(0)
      ? shortage.plus(10000)
      : utilPct.plus(resEnd ? diffCalendarDays(resEnd, confirmUtc) : 0);

    if (score.gt(maxDelayOrUtilScore)) {
      maxDelayOrUtilScore = score;
      bottleneckResourceId = resId;
      bottleneckResourceName = res.name;
    }

    resourceBreakdown.push({
      resourceId: resId,
      resourceName: res.name,
      resourceType: res.resourceType,
      requiredHours: reqHrs.toFixed(2),
      availableHoursInWindow: netAvailInWindow.toFixed(2),
      committedHoursInWindow: commInWindow.toFixed(2),
      utilizationPct: utilPct.toFixed(1),
      startDate: startByResource.get(resId)
        ? toIsoDate(startByResource.get(resId)!)
        : null,
      completionDate: resEnd ? toIsoDate(resEnd) : null,
      shortageHours: shortage.toFixed(2),
      isBottleneck: false,
    });
  }

  for (const row of resourceBreakdown) {
    if (row.resourceId === bottleneckResourceId) {
      row.isBottleneck = true;
    }
  }

  const deadlinePasses = delayDays <= 0;
  const productionPasses = totalShortageHours.lte(new Decimal("0.01")) && deadlinePasses;

  const overallUtil = totalAvailableInWindow.gt(0)
    ? totalRequiredHours.div(totalAvailableInWindow).mul(100)
    : new Decimal(100);

  const timeline: TimelineSegment[] = [];
  if (
    materialReadyDate &&
    latestMaterialReadyUtc.getTime() > confirmUtc.getTime()
  ) {
    timeline.push({
      phase: "PROCUREMENT",
      label: "Material Procurement",
      startDate: orderConfirmDate,
      endDate: materialReadyDate,
      durationDays: Math.max(1, diffCalendarDays(latestMaterialReadyUtc, confirmUtc)),
    });
  }
  timeline.push({
    phase: "PRODUCTION",
    label: "Manufacturing Operations",
    startDate: toIsoDate(overallStartUtc),
    endDate: toIsoDate(overallProdEndUtc),
    durationDays: Math.max(1, diffCalendarDays(overallProdEndUtc, overallStartUtc) + 1),
  });
  if (qaDays > 0) {
    timeline.push({
      phase: "QA",
      label: `Quality Assurance (${qaDays}d)`,
      startDate: toIsoDate(overallProdEndUtc),
      endDate: toIsoDate(qaEndUtc),
      durationDays: Math.max(1, diffCalendarDays(qaEndUtc, overallProdEndUtc)),
    });
  }
  if (packagingDays > 0) {
    timeline.push({
      phase: "PACKAGING",
      label: `Export Packaging (${packagingDays}d)`,
      startDate: toIsoDate(qaEndUtc),
      endDate: toIsoDate(packEndUtc),
      durationDays: Math.max(1, diffCalendarDays(packEndUtc, qaEndUtc)),
    });
  }
  if (bufferDays > 0) {
    timeline.push({
      phase: "BUFFER",
      label: `Dispatch Buffer (${bufferDays}d)`,
      startDate: toIsoDate(packEndUtc),
      endDate: toIsoDate(feasibleCargoUtc),
      durationDays: Math.max(1, diffCalendarDays(feasibleCargoUtc, packEndUtc)),
    });
  }

  return {
    productionStatus: productionPasses ? "PASS" : "FAIL",
    materialStatus,
    deadlineStatus: deadlinePasses ? "PASS" : "FAIL",
    materialCoverageMode,
    orderConfirmDate,
    materialReadyDate,
    materialDelayDays,
    earliestProductionStartDate: toIsoDate(overallStartUtc),
    productionCompletionDate: toIsoDate(overallProdEndUtc),
    qaCompletionDate: toIsoDate(qaEndUtc),
    packagingCompletionDate: toIsoDate(packEndUtc),
    feasibleCargoReadyDate: toIsoDate(feasibleCargoUtc),
    requestedCargoReadyDate: input.requestedCargoReadyDate,
    delayDays,
    totalRequiredHours: totalRequiredHours.toFixed(2),
    totalAvailableHoursInWindow: totalAvailableInWindow.toFixed(2),
    overallUtilizationPct: overallUtil.toFixed(1),
    bottleneckResourceId,
    bottleneckResourceName,
    bindingMaterialName,
    capacityShortageHours: totalShortageHours.toFixed(2),
    intrinsicCapacityShortageHours: totalIntrinsicShortageHours.toFixed(2),
    resourceBreakdown,
    materialAssessments,
    timeline,
    missingItems,
    warnings,
  };
}
