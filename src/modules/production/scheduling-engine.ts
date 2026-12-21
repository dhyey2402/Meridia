import Decimal from "decimal.js";
import {
  addCalendarDays,
  addWorkingDays,
  diffCalendarDays,
  isWorkingDay,
  nextWorkingDay,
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

function computeDailyGrossEffectiveHours(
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

  const machineCount = new Decimal(Math.max(1, resource.machineCount));
  const hoursPerShift = new Decimal(resource.workingHoursPerDay);
  const shifts = new Decimal(Math.max(1, resource.shifts));
  const downtimePerMachine = new Decimal(resource.plannedDowntimeHoursPerDay || 0);
  const eff = new Decimal(resource.efficiencyPct || 85).div(100);

  const gross = machineCount
    .mul(hoursPerShift)
    .mul(shifts)
    .minus(downtimePerMachine.mul(machineCount));

  if (gross.lte(0)) return new Decimal(0);
  return gross.mul(eff);
}

/**
 * Deterministic date-based production, material, QA, and packaging scheduling engine.
 * Evaluates hypothetical RFQ load on top of existing confirmed commitments without mutating DB state.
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
  const materialAssessments: ProductionScheduleOutput["materialAssessments"] = [];

  if (input.materials.length === 0) {
    warnings.push(
      "No explicit raw material requirement rows entered; assuming standard material availability on order confirmation."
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
          note: "Sufficient stock available in inventory.",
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
            `Material "${mat.materialName}" has a shortfall of ${shortfall.toString()} ${mat.unit} without an arrival date or procurement lead time.`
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

  // 2. Build Resource Capacity Map over Planning Horizon [confirmUtc, confirmUtc + horizonDays]
  const resourceMap = new Map<string, ProductionResourceInput>();
  for (const r of input.resources) {
    resourceMap.set(r.id, r);
  }

  // Remaining available hours per resource per ISO date
  const dailyAvailable = new Map<string, Map<string, Decimal>>();
  const dailyCommitted = new Map<string, Map<string, Decimal>>();

  for (const r of input.resources) {
    const availMap = new Map<string, Decimal>();
    const commMap = new Map<string, Decimal>();
    for (let d = 0; d <= horizonDays; d++) {
      const dayUtc = addCalendarDays(confirmUtc, d);
      const iso = toIsoDate(dayUtc);
      const cap = computeDailyGrossEffectiveHours(r, dayUtc, companyHolidays);
      availMap.set(iso, cap);
      commMap.set(iso, new Decimal(0));
    }
    dailyAvailable.set(r.id, availMap);
    dailyCommitted.set(r.id, commMap);
  }

  // Deduct existing confirmed commitments
  for (const comm of input.commitments) {
    if (comm.status !== "CONFIRMED") continue;
    const availMap = dailyAvailable.get(comm.resourceId);
    const commMap = dailyCommitted.get(comm.resourceId);
    if (!availMap || !commMap) continue;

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
      const avail = availMap.get(iso) ?? new Decimal(0);
      if (avail.lte(0)) continue;

      const deduct = Decimal.min(avail, perDayCap, remainingTotal);
      availMap.set(iso, avail.minus(deduct));
      commMap.set(iso, (commMap.get(iso) ?? new Decimal(0)).plus(deduct));
      remainingTotal = remainingTotal.minus(deduct);
    }
  }

  // 3. Validate operations across all line items
  let hasMissingRouting = false;
  for (const line of input.lineItems) {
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
      orderConfirmDate,
      materialReadyDate,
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
      capacityShortageHours: "0.00",
      resourceBreakdown: [],
      materialAssessments,
      timeline: [],
      missingItems,
      warnings,
    };
  }

  // 4. Deterministic Sequential Operation Scheduling
  const earliestPossibleStartUtc = nextWorkingDay(
    latestMaterialReadyUtc,
    companyWorkingDays,
    companyHolidays
  );

  // Track metrics per resource used by this RFQ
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
    const adjustedQty = baseQty.div(new Decimal(1).minus(scrapPct.div(100)));
    const ops = [...line.operations].sort((a, b) => a.sequence - b.sequence);

    let lineCursorUtc = earliestPossibleStartUtc;

    for (const op of ops) {
      const procHours = adjustedQty.mul(new Decimal(op.cycleTimeMinutes)).div(60);
      const setupHours = new Decimal(op.setupTimeMinutes).div(60);
      const opRequiredHours = procHours.plus(setupHours);
      totalRequiredHours = totalRequiredHours.plus(opRequiredHours);

      rfqHoursByResource.set(
        op.resourceId,
        (rfqHoursByResource.get(op.resourceId) ?? new Decimal(0)).plus(opRequiredHours)
      );

      const availMap = dailyAvailable.get(op.resourceId);
      if (!availMap) {
        horizonExceeded = true;
        continue;
      }

      let remainingOpHours = opRequiredHours;
      let opStartUtc: Date | null = null;
      let opEndUtc: Date | null = null;

      let dayOffset = diffCalendarDays(lineCursorUtc, confirmUtc);
      if (dayOffset < 0) dayOffset = 0;

      for (let d = dayOffset; d <= horizonDays && remainingOpHours.gt(0); d++) {
        const dayUtc = addCalendarDays(confirmUtc, d);
        const iso = toIsoDate(dayUtc);
        const avail = availMap.get(iso) ?? new Decimal(0);
        if (avail.lte(0)) continue;

        if (!opStartUtc) opStartUtc = dayUtc;
        const used = Decimal.min(avail, remainingOpHours);
        availMap.set(iso, avail.minus(used));
        remainingOpHours = remainingOpHours.minus(used);
        opEndUtc = dayUtc;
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
        // Next operation in sequence starts on same day if capacity remains, or next working day
        lineCursorUtc = opEndUtc;
      }
    }
  }

  if (horizonExceeded || !overallProdEndUtc || !overallStartUtc) {
    return {
      productionStatus: "FAIL",
      materialStatus,
      deadlineStatus: "FAIL",
      orderConfirmDate,
      materialReadyDate,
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

  // 6. Resource Utilization & Bottleneck Breakdown inside Requested Window [earliestStart, requestedProdDeadline]
  const requestedProdCutoffUtc = addWorkingDays(
    requestedUtc,
    -(qaDays + packagingDays + bufferDays),
    companyWorkingDays,
    companyHolidays
  );
  const windowEndUtc =
    requestedProdCutoffUtc.getTime() >= earliestPossibleStartUtc.getTime()
      ? requestedProdCutoffUtc
      : earliestPossibleStartUtc;

  let bottleneckResourceId: string | null = null;
  let bottleneckResourceName: string | null = null;
  let maxDelayOrUtilScore = new Decimal(-1);
  let totalAvailableInWindow = new Decimal(0);
  let totalShortageHours = new Decimal(0);

  const resourceBreakdown: ResourceScheduleBreakdown[] = [];

  for (const [resId, reqHrs] of rfqHoursByResource.entries()) {
    const res = resourceMap.get(resId)!;
    const commMap = dailyCommitted.get(resId)!;

    let netAvailInWindow = new Decimal(0);
    let commInWindow = new Decimal(0);
    const startIdx = Math.max(0, diffCalendarDays(earliestPossibleStartUtc, confirmUtc));
    const endIdx = Math.max(startIdx, diffCalendarDays(windowEndUtc, confirmUtc));

    for (let d = startIdx; d <= endIdx && d <= horizonDays; d++) {
      const dayUtc = addCalendarDays(confirmUtc, d);
      const iso = toIsoDate(dayUtc);
      const gross = computeDailyGrossEffectiveHours(res, dayUtc, companyHolidays);
      const comm = commMap.get(iso) ?? new Decimal(0);
      commInWindow = commInWindow.plus(comm);
      netAvailInWindow = netAvailInWindow.plus(Decimal.max(new Decimal(0), gross.minus(comm)));
    }

    totalAvailableInWindow = totalAvailableInWindow.plus(netAvailInWindow);
    const shortage = Decimal.max(new Decimal(0), reqHrs.minus(netAvailInWindow));
    totalShortageHours = totalShortageHours.plus(shortage);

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

  // Build visual timeline segments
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
    orderConfirmDate,
    materialReadyDate,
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
    capacityShortageHours: totalShortageHours.toFixed(2),
    resourceBreakdown,
    materialAssessments,
    timeline,
    missingItems,
    warnings,
  };
}
