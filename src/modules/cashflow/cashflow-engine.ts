import Decimal from "decimal.js";
import { type CurrencyCode, roundMoney } from "@/lib/currency/decimal";
import { addCalendarDays, toIsoDate, toUtcDate } from "@/lib/dates/calendar";
import type {
  AppliedRateSnapshot,
  AssessmentStatus,
  CashFlowEventOutput,
  CashFlowOutput,
  EvaluationPipelineInput,
  PricingEngineOutput,
  ProductionScheduleOutput,
} from "@/modules/decisions/types";
import type { FreightCalculationOutput } from "@/modules/freight/freight-engine";
import {
  convertMoney,
  toAppliedRateSnapshot,
} from "@/modules/pricing/currency-engine";
import { resolvePaymentMilestones } from "@/modules/payment-terms/payment-engine";

export interface RawCashEvent {
  eventDate: string; // YYYY-MM-DD
  direction: "INFLOW" | "OUTFLOW";
  category: string;
  description: string;
  amountOrderCurrency: Decimal;
  currency: CurrencyCode;
  amountBaseCurrency: Decimal;
  isConfirmed: boolean;
}

export const SAME_DAY_ORDERING_ASSUMPTION =
  "Conservative same-day ordering applied: all cash outflows on a given date are processed before same-day inflows when determining intraday peak cash deficit.";

/**
 * Pure chronological simulator.
 * Processes OUTFLOWS before INFLOWS on the same date (conservative liquidity modeling).
 */
export function simulateChronologicalCashFlow(args: {
  events: RawCashEvent[];
  availableWorkingCapitalBase: Decimal;
  committedWorkingCapitalBase: Decimal;
  baseCurrency: CurrencyCode;
}): {
  totalInflowsBase: Decimal;
  totalOutflowsBase: Decimal;
  netCashFlowBase: Decimal;
  peakCashRequirementBase: Decimal;
  peakCashDate: string | null;
  availableUncommittedWcBase: Decimal;
  fundingGapBase: Decimal;
  cashRecoveryDate: string | null;
  deficitPeriods: Array<{
    startDate: string;
    endDate: string;
    maxDeficitBase: string;
  }>;
  timelineEvents: CashFlowEventOutput[];
} {
  const {
    events,
    availableWorkingCapitalBase,
    committedWorkingCapitalBase,
    baseCurrency,
  } = args;

  const sorted = [...events].sort((a, b) => {
    const cmp = a.eventDate.localeCompare(b.eventDate);
    if (cmp !== 0) return cmp;
    const dirA = a.direction === "OUTFLOW" ? 0 : 1;
    const dirB = b.direction === "OUTFLOW" ? 0 : 1;
    return dirA - dirB;
  });

  let runningBalance = new Decimal(0);
  let totalInflows = new Decimal(0);
  let totalOutflows = new Decimal(0);
  let minBalance = new Decimal(0);
  let peakCashDate: string | null = null;

  const timelineEvents: CashFlowEventOutput[] = [];
  const deficitPeriods: Array<{
    startDate: string;
    endDate: string;
    maxDeficitBase: string;
  }> = [];

  let currentDeficitStart: string | null = null;
  let currentMaxDeficit = new Decimal(0);
  let cashRecoveryDate: string | null = null;

  for (const ev of sorted) {
    if (ev.direction === "INFLOW") {
      totalInflows = totalInflows.plus(ev.amountBaseCurrency);
      runningBalance = runningBalance.plus(ev.amountBaseCurrency);
    } else {
      totalOutflows = totalOutflows.plus(ev.amountBaseCurrency);
      runningBalance = runningBalance.minus(ev.amountBaseCurrency);
    }

    if (runningBalance.lt(minBalance)) {
      minBalance = runningBalance;
      peakCashDate = ev.eventDate;
    }

    if (runningBalance.lt(0)) {
      if (!currentDeficitStart) {
        currentDeficitStart = ev.eventDate;
        currentMaxDeficit = runningBalance.abs();
      } else if (runningBalance.abs().gt(currentMaxDeficit)) {
        currentMaxDeficit = runningBalance.abs();
      }
      cashRecoveryDate = null;
    } else if (currentDeficitStart) {
      deficitPeriods.push({
        startDate: currentDeficitStart,
        endDate: ev.eventDate,
        maxDeficitBase: roundMoney(currentMaxDeficit, baseCurrency).toFixed(2),
      });
      currentDeficitStart = null;
      currentMaxDeficit = new Decimal(0);
      cashRecoveryDate = ev.eventDate;
    }

    timelineEvents.push({
      eventDate: ev.eventDate,
      direction: ev.direction,
      category: ev.category,
      description: ev.description,
      amountOrderCurrency: roundMoney(ev.amountOrderCurrency, ev.currency).toFixed(2),
      currency: ev.currency,
      amountBaseCurrency: roundMoney(ev.amountBaseCurrency, baseCurrency).toFixed(2),
      runningBalanceBase: roundMoney(runningBalance, baseCurrency).toFixed(2),
      isConfirmed: ev.isConfirmed,
    });
  }

  if (currentDeficitStart && sorted.length > 0) {
    deficitPeriods.push({
      startDate: currentDeficitStart,
      endDate: sorted[sorted.length - 1]!.eventDate,
      maxDeficitBase: roundMoney(currentMaxDeficit, baseCurrency).toFixed(2),
    });
  }

  const peakCashRequirement = minBalance.abs();
  const availableUncommittedWc = Decimal.max(
    new Decimal(0),
    availableWorkingCapitalBase.minus(committedWorkingCapitalBase)
  );
  const fundingGap = Decimal.max(
    new Decimal(0),
    peakCashRequirement.minus(availableUncommittedWc)
  );

  return {
    totalInflowsBase: roundMoney(totalInflows, baseCurrency),
    totalOutflowsBase: roundMoney(totalOutflows, baseCurrency),
    netCashFlowBase: roundMoney(totalInflows.minus(totalOutflows), baseCurrency),
    peakCashRequirementBase: roundMoney(peakCashRequirement, baseCurrency),
    peakCashDate,
    availableUncommittedWcBase: roundMoney(availableUncommittedWc, baseCurrency),
    fundingGapBase: roundMoney(fundingGap, baseCurrency),
    cashRecoveryDate,
    deficitPeriods,
    timelineEvents,
  };
}

export function runCashFlowEngine(args: {
  input: EvaluationPipelineInput;
  pricing: PricingEngineOutput;
  schedule: ProductionScheduleOutput;
  freightResult: FreightCalculationOutput;
}): { cashFlow: CashFlowOutput; appliedRates: AppliedRateSnapshot[] } {
  const { input, pricing, schedule, freightResult } = args;
  const baseCurrency = input.rules.baseCurrency;
  const orderCurrency = input.orderCurrency;
  const availableWc = new Decimal(
    input.availableWorkingCapitalOverride ?? input.rules.availableWorkingCapital
  );
  const committedWc = new Decimal(
    input.committedWorkingCapitalOverride ?? input.rules.committedWorkingCapital ?? 0
  );
  const availableUncommittedWc = Decimal.max(
    new Decimal(0),
    availableWc.minus(committedWc)
  );

  const missingItems: string[] = [];
  const warnings: string[] = [];
  const appliedRates: AppliedRateSnapshot[] = [];

  if (pricing.totalExporterCostBase === null || !pricing.fxRateOrderToBase) {
    missingItems.push(
      "Cash-flow simulation requires complete cost and exchange-rate data."
    );
    return {
      cashFlow: {
        workingCapitalStatus: "MISSING",
        paymentTermsStatus: "MISSING",
        totalInflowsBase: "0.00",
        totalOutflowsBase: "0.00",
        netCashFlowBase: "0.00",
        peakCashRequirementBase: "0.00",
        peakCashDate: null,
        availableWorkingCapitalBase: availableWc.toFixed(2),
        committedWorkingCapitalBase: committedWc.toFixed(2),
        availableUncommittedWcBase: availableUncommittedWc.toFixed(2),
        fundingGapBase: "0.00",
        cashRecoveryDate: null,
        advancePct: "0.00",
        advanceAmountBase: "0.00",
        creditDays: input.paymentTerms.creditDays,
        deficitPeriods: [],
        events: [],
        sameDayOrderingAssumption: SAME_DAY_ORDERING_ASSUMPTION,
        missingItems,
        warnings,
      },
      appliedRates,
    };
  }

  const fxOrderToBase = new Decimal(pricing.fxRateOrderToBase);
  const orderValueOrder = pricing.offeredOrderValueOrder
    ? new Decimal(pricing.offeredOrderValueOrder)
    : pricing.minimumSafeOrderValueOrder
    ? new Decimal(pricing.minimumSafeOrderValueOrder)
    : new Decimal(0);

  if (!pricing.offeredOrderValueOrder) {
    warnings.push(
      "Buyer offered price is missing; cash inflows are modeled conservatively at minimum safe quote for planning visibility."
    );
  }

  const orderConfirmDate = schedule.orderConfirmDate;
  const effectiveCargoReadyDate =
    schedule.feasibleCargoReadyDate || input.requestedCargoReadyDate;

  // 1. Resolve buyer payment inflows
  const paymentRes = resolvePaymentMilestones({
    paymentTerms: input.paymentTerms,
    orderCurrency,
    baseCurrency,
    totalOrderValueOrder: orderValueOrder,
    orderConfirmDate,
    materialReadyDate: schedule.materialReadyDate,
    cargoReadyDate: effectiveCargoReadyDate,
    rates: input.exchangeRates,
    refDate: input.evaluationReferenceDate,
    fxStalenessDays: input.rules.fxStalenessDays,
  });

  missingItems.push(...paymentRes.missingItems);
  warnings.push(...paymentRes.warnings);
  appliedRates.push(...paymentRes.appliedRates);

  if (paymentRes.status === "MISSING") {
    return {
      cashFlow: {
        workingCapitalStatus: "MISSING",
        paymentTermsStatus: "MISSING",
        totalInflowsBase: "0.00",
        totalOutflowsBase: "0.00",
        netCashFlowBase: "0.00",
        peakCashRequirementBase: "0.00",
        peakCashDate: null,
        availableWorkingCapitalBase: availableWc.toFixed(2),
        committedWorkingCapitalBase: committedWc.toFixed(2),
        availableUncommittedWcBase: availableUncommittedWc.toFixed(2),
        fundingGapBase: "0.00",
        cashRecoveryDate: null,
        advancePct: paymentRes.advancePct.toFixed(2),
        advanceAmountBase: paymentRes.advanceAmountBase.toFixed(2),
        creditDays: paymentRes.totalCreditDays,
        deficitPeriods: [],
        events: [],
        sameDayOrderingAssumption: SAME_DAY_ORDERING_ASSUMPTION,
        missingItems,
        warnings,
      },
      appliedRates,
    };
  }

  const rawEvents: RawCashEvent[] = [];

  for (const m of paymentRes.milestones) {
    if (!m.expectedDate) continue;
    rawEvents.push({
      eventDate: m.expectedDate,
      direction: "INFLOW",
      category: "BUYER_PAYMENT",
      description: `${m.description} (${m.percentage.toFixed(1)}%)`,
      amountOrderCurrency: m.amountOrderCurrency,
      currency: m.currency,
      amountBaseCurrency: m.amountBaseCurrency,
      isConfirmed: false,
    });
  }

  // 2. Material Purchase Outflows with explicit per-line & component matching
  // Map: `${lineItemId}:${category}` -> total explicit supplier cash covered in Base currency
  const coveredLineComponentBase = new Map<string, Decimal>();
  let unlinkedMaterialCostBase = new Decimal(0);
  const unlinkedMaterialRows: string[] = [];

  for (const mat of input.materials) {
    if (!mat.totalCost || new Decimal(mat.totalCost).lte(0)) continue;

    const matAmt = new Decimal(mat.totalCost);
    const { converted, lookup } = convertMoney(
      matAmt,
      mat.currency,
      baseCurrency,
      input.exchangeRates,
      input.evaluationReferenceDate,
      input.rules.fxStalenessDays
    );
    if (!converted) {
      missingItems.push(
        `Missing FX rate (${lookup.pair}, effective <= ${input.evaluationReferenceDate}) for material "${mat.materialName}".`
      );
      continue;
    }
    if (mat.currency !== baseCurrency) {
      const snap = toAppliedRateSnapshot(lookup);
      if (snap) appliedRates.push(snap);
    }

    // Track explicit per-line coverage
    if (mat.rfqLineItemId) {
      const targetCategory = mat.coversCostComponentCategory ?? "RAW_MATERIAL";
      const key = `${mat.rfqLineItemId}:${targetCategory}`;
      coveredLineComponentBase.set(
        key,
        (coveredLineComponentBase.get(key) ?? new Decimal(0)).plus(converted)
      );
    } else if (input.lineItems.length === 1 && input.lineItems[0]) {
      // Unambiguous single-line order: safely attribute to that single line's RAW_MATERIAL (or explicit category)
      const targetCategory = mat.coversCostComponentCategory ?? "RAW_MATERIAL";
      const key = `${input.lineItems[0].id}:${targetCategory}`;
      coveredLineComponentBase.set(
        key,
        (coveredLineComponentBase.get(key) ?? new Decimal(0)).plus(converted)
      );
    } else {
      // Multi-line order without rfqLineItemId linkage -> check if ambiguous
      unlinkedMaterialCostBase = unlinkedMaterialCostBase.plus(converted);
      unlinkedMaterialRows.push(mat.materialName);
    }

    // Determine supplier payment date
    const matReadyFallback =
      mat.expectedArrivalDate ||
      (mat.procurementLeadDays > 0
        ? toIsoDate(addCalendarDays(toUtcDate(orderConfirmDate), mat.procurementLeadDays))
        : schedule.materialReadyDate || orderConfirmDate);

    if (mat.supplierPaymentDate) {
      rawEvents.push({
        eventDate: toIsoDate(mat.supplierPaymentDate),
        direction: "OUTFLOW",
        category: "RAW_MATERIAL",
        description: `Material procurement: ${mat.materialName}`,
        amountOrderCurrency: converted.div(fxOrderToBase),
        currency: orderCurrency,
        amountBaseCurrency: converted,
        isConfirmed: false,
      });
    } else if (mat.supplierPaymentTerm === "ADVANCE_ON_ORDER") {
      rawEvents.push({
        eventDate: orderConfirmDate,
        direction: "OUTFLOW",
        category: "RAW_MATERIAL",
        description: `Material advance: ${mat.materialName}`,
        amountOrderCurrency: converted.div(fxOrderToBase),
        currency: orderCurrency,
        amountBaseCurrency: converted,
        isConfirmed: false,
      });
    } else if (mat.supplierPaymentTerm === "ON_ARRIVAL") {
      rawEvents.push({
        eventDate: matReadyFallback,
        direction: "OUTFLOW",
        category: "RAW_MATERIAL",
        description: `Material on arrival: ${mat.materialName}`,
        amountOrderCurrency: converted.div(fxOrderToBase),
        currency: orderCurrency,
        amountBaseCurrency: converted,
        isConfirmed: false,
      });
    } else if (mat.supplierPaymentTerm === "NET_30") {
      rawEvents.push({
        eventDate: toIsoDate(addCalendarDays(toUtcDate(matReadyFallback), 30)),
        direction: "OUTFLOW",
        category: "RAW_MATERIAL",
        description: `Material Net 30: ${mat.materialName}`,
        amountOrderCurrency: converted.div(fxOrderToBase),
        currency: orderCurrency,
        amountBaseCurrency: converted,
        isConfirmed: false,
      });
    } else {
      const halfBase = converted.div(2);
      const halfOrder = halfBase.div(fxOrderToBase);
      rawEvents.push(
        {
          eventDate: orderConfirmDate,
          direction: "OUTFLOW",
          category: "RAW_MATERIAL",
          description: `Material 50% advance: ${mat.materialName}`,
          amountOrderCurrency: halfOrder,
          currency: orderCurrency,
          amountBaseCurrency: halfBase,
          isConfirmed: false,
        },
        {
          eventDate: matReadyFallback,
          direction: "OUTFLOW",
          category: "RAW_MATERIAL",
          description: `Material 50% on arrival: ${mat.materialName}`,
          amountOrderCurrency: halfOrder,
          currency: orderCurrency,
          amountBaseCurrency: halfBase,
          isConfirmed: false,
        }
      );
    }
  }

  // Flag ambiguity if a multi-line order has unlinked priced material rows overlapping line RAW_MATERIAL components
  if (unlinkedMaterialCostBase.gt(0) && input.lineItems.length > 1) {
    const linesWithRawMat = pricing.costResolutions.filter((lr) =>
      lr.componentBreakdownBase.some(
        (c) => c.category === "RAW_MATERIAL" && c.isCashOutflow && new Decimal(c.amountBase).gt(0)
      )
    );
    if (linesWithRawMat.length > 0) {
      missingItems.push(
        `Multi-line order has unlinked material purchase cost(s) (${unlinkedMaterialRows.join(", ")}) without specifying which RFQ line item they cover, creating ambiguous cash-flow deduplication.`
      );
    }
  }

  // 3. Per-Line Manufacturing, Conversion, QA & Packaging Cash Outflows (with exact partial coverage!)
  const prodStartDate =
    schedule.earliestProductionStartDate || schedule.materialReadyDate || orderConfirmDate;
  const prodEndDate = schedule.productionCompletionDate || prodStartDate;
  const qaDate = schedule.qaCompletionDate || prodEndDate;
  const packDate = schedule.packagingCompletionDate || qaDate;

  let mfgCashBase = new Decimal(0);
  let qaPackCashBase = new Decimal(0);
  let uncoveredRawMatBase = new Decimal(0);
  let nonCashExcludedBase = new Decimal(0);

  for (const lineRes of pricing.costResolutions) {
    if (lineRes.componentBreakdownBase.length === 0) {
      if (lineRes.unitCashManufacturingCostBase) {
        const lineInput = input.lineItems.find((l) => l.id === lineRes.lineItemId);
        const qty = new Decimal(lineInput?.quantity || 0);
        const lineCash = new Decimal(lineRes.unitCashManufacturingCostBase).mul(qty);
        const covered = coveredLineComponentBase.get(`${lineRes.lineItemId}:RAW_MATERIAL`) ?? new Decimal(0);
        mfgCashBase = mfgCashBase.plus(Decimal.max(new Decimal(0), lineCash.minus(covered)));
      }
    } else {
      for (const comp of lineRes.componentBreakdownBase) {
        const amt = new Decimal(comp.amountBase);
        if (!comp.isCashOutflow) {
          nonCashExcludedBase = nonCashExcludedBase.plus(amt);
          continue;
        }
        const key = `${lineRes.lineItemId}:${comp.category}`;
        const covered = coveredLineComponentBase.get(key) ?? new Decimal(0);
        const remainingCash = Decimal.max(new Decimal(0), amt.minus(covered));
        if (covered.gt(0)) {
          // Consume matched coverage so multiple identical components aren't double-credited
          coveredLineComponentBase.set(
            key,
            Decimal.max(new Decimal(0), covered.minus(amt))
          );
        }

        if (remainingCash.lte(0)) continue;

        if (comp.category === "RAW_MATERIAL") {
          uncoveredRawMatBase = uncoveredRawMatBase.plus(remainingCash);
        } else if (
          comp.category === "QUALITY_ASSURANCE" ||
          comp.category === "PACKAGING"
        ) {
          qaPackCashBase = qaPackCashBase.plus(remainingCash);
        } else {
          mfgCashBase = mfgCashBase.plus(remainingCash);
        }
      }
    }

    const fixedExp = new Decimal(lineRes.perOrderFixedCostBase || 0);
    if (fixedExp.gt(0)) {
      rawEvents.push({
        eventDate: orderConfirmDate,
        direction: "OUTFLOW",
        category: "FIXED_ORDER_EXPENSE",
        description: `Fixed order expense (${lineRes.productName})`,
        amountOrderCurrency: fixedExp.div(fxOrderToBase),
        currency: orderCurrency,
        amountBaseCurrency: fixedExp,
        isConfirmed: false,
      });
    }
  }

  if (nonCashExcludedBase.gt(0)) {
    warnings.push(
      `Excluded ${nonCashExcludedBase.toFixed(2)} ${baseCurrency} of non-cash allocated overhead from cash-flow outflows.`
    );
  }

  if (uncoveredRawMatBase.gt(0)) {
    rawEvents.push({
      eventDate: orderConfirmDate,
      direction: "OUTFLOW",
      category: "RAW_MATERIAL",
      description: "Uncovered raw material cash outlay (from product cost structure)",
      amountOrderCurrency: uncoveredRawMatBase.div(fxOrderToBase),
      currency: orderCurrency,
      amountBaseCurrency: uncoveredRawMatBase,
      isConfirmed: false,
    });
  }

  if (mfgCashBase.gt(0)) {
    if (prodStartDate === prodEndDate) {
      rawEvents.push({
        eventDate: prodStartDate,
        direction: "OUTFLOW",
        category: "MANUFACTURING",
        description: "Manufacturing conversion cash expenses (labour, machine, utilities)",
        amountOrderCurrency: mfgCashBase.div(fxOrderToBase),
        currency: orderCurrency,
        amountBaseCurrency: mfgCashBase,
        isConfirmed: false,
      });
    } else {
      const half = mfgCashBase.div(2);
      rawEvents.push(
        {
          eventDate: prodStartDate,
          direction: "OUTFLOW",
          category: "MANUFACTURING",
          description: "Manufacturing cash outlay (50% at production start)",
          amountOrderCurrency: half.div(fxOrderToBase),
          currency: orderCurrency,
          amountBaseCurrency: half,
          isConfirmed: false,
        },
        {
          eventDate: prodEndDate,
          direction: "OUTFLOW",
          category: "MANUFACTURING",
          description: "Manufacturing cash outlay (50% at production completion)",
          amountOrderCurrency: half.div(fxOrderToBase),
          currency: orderCurrency,
          amountBaseCurrency: half,
          isConfirmed: false,
        }
      );
    }
  }

  if (qaPackCashBase.gt(0)) {
    rawEvents.push({
      eventDate: packDate,
      direction: "OUTFLOW",
      category: "QA_PACKAGING",
      description: "Quality inspection and export packaging expenses",
      amountOrderCurrency: qaPackCashBase.div(fxOrderToBase),
      currency: orderCurrency,
      amountBaseCurrency: qaPackCashBase,
      isConfirmed: false,
    });
  }

  // 4. Exporter-Paid Freight & Insurance Outflows (counted once)
  for (const fExp of freightResult.expenses) {
    if (fExp.responsibleParty !== "EXPORTER" || !fExp.totalOrderAmountBase) continue;
    if (fExp.totalOrderAmountBase.lte(0)) continue;

    const payDate = fExp.paymentDate
      ? toIsoDate(fExp.paymentDate)
      : effectiveCargoReadyDate;

    rawEvents.push({
      eventDate: payDate,
      direction: "OUTFLOW",
      category: "FREIGHT_LOGISTICS",
      description: `Exporter-paid ${fExp.expenseType.toLowerCase().replace(/_/g, " ")}`,
      amountOrderCurrency: fExp.totalOrderAmountBase.div(fxOrderToBase),
      currency: orderCurrency,
      amountBaseCurrency: fExp.totalOrderAmountBase,
      isConfirmed: false,
    });
  }

  if (missingItems.length > 0) {
    return {
      cashFlow: {
        workingCapitalStatus: "MISSING",
        paymentTermsStatus: paymentRes.status,
        totalInflowsBase: "0.00",
        totalOutflowsBase: "0.00",
        netCashFlowBase: "0.00",
        peakCashRequirementBase: "0.00",
        peakCashDate: null,
        availableWorkingCapitalBase: availableWc.toFixed(2),
        committedWorkingCapitalBase: committedWc.toFixed(2),
        availableUncommittedWcBase: availableUncommittedWc.toFixed(2),
        fundingGapBase: "0.00",
        cashRecoveryDate: null,
        advancePct: paymentRes.advancePct.toFixed(2),
        advanceAmountBase: paymentRes.advanceAmountBase.toFixed(2),
        creditDays: paymentRes.totalCreditDays,
        deficitPeriods: [],
        events: [],
        sameDayOrderingAssumption: SAME_DAY_ORDERING_ASSUMPTION,
        missingItems,
        warnings,
      },
      appliedRates,
    };
  }

  const sim = simulateChronologicalCashFlow({
    events: rawEvents,
    availableWorkingCapitalBase: availableWc,
    committedWorkingCapitalBase: committedWc,
    baseCurrency,
  });

  const wcStatus: AssessmentStatus = sim.fundingGapBase.lte(new Decimal("0.01"))
    ? "PASS"
    : "FAIL";
  const ptStatus: AssessmentStatus =
    paymentRes.status === "FAIL" || wcStatus === "FAIL" ? "FAIL" : "PASS";

  return {
    cashFlow: {
      workingCapitalStatus: wcStatus,
      paymentTermsStatus: ptStatus,
      totalInflowsBase: sim.totalInflowsBase.toFixed(2),
      totalOutflowsBase: sim.totalOutflowsBase.toFixed(2),
      netCashFlowBase: sim.netCashFlowBase.toFixed(2),
      peakCashRequirementBase: sim.peakCashRequirementBase.toFixed(2),
      peakCashDate: sim.peakCashDate,
      availableWorkingCapitalBase: availableWc.toFixed(2),
      committedWorkingCapitalBase: committedWc.toFixed(2),
      availableUncommittedWcBase: sim.availableUncommittedWcBase.toFixed(2),
      fundingGapBase: sim.fundingGapBase.toFixed(2),
      cashRecoveryDate: sim.cashRecoveryDate,
      advancePct: paymentRes.advancePct.toFixed(2),
      advanceAmountBase: paymentRes.advanceAmountBase.toFixed(2),
      creditDays: paymentRes.totalCreditDays,
      deficitPeriods: sim.deficitPeriods,
      events: sim.timelineEvents,
      sameDayOrderingAssumption: SAME_DAY_ORDERING_ASSUMPTION,
      missingItems,
      paymentFailureItems: paymentRes.failureItems,
      warnings,
    },
    appliedRates,
  };
}
