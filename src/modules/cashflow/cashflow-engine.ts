import Decimal from "decimal.js";
import { type CurrencyCode, roundMoney } from "@/lib/currency/decimal";
import { addCalendarDays, toIsoDate, toUtcDate } from "@/lib/dates/calendar";
import type {
  AssessmentStatus,
  CashFlowEventOutput,
  CashFlowOutput,
  EvaluationPipelineInput,
  PricingEngineOutput,
  ProductionScheduleOutput,
} from "@/modules/decisions/types";
import type { FreightCalculationOutput } from "@/modules/freight/freight-engine";
import { convertMoney } from "@/modules/pricing/currency-engine";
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

  // Sort chronologically; on same date, OUTFLOW (0) before INFLOW (1)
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
}): CashFlowOutput {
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

  if (pricing.totalExporterCostBase === null || !pricing.fxRateOrderToBase) {
    missingItems.push(
      "Cash-flow simulation requires complete cost and exchange-rate data."
    );
    return {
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

  if (paymentRes.status === "MISSING") {
    return {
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

  // 2. Material Purchase Outflows (explicit material costs)
  let hasExplicitMaterialCashOutflow = false;
  let explicitMaterialCostBase = new Decimal(0);

  for (const mat of input.materials) {
    if (mat.totalCost && new Decimal(mat.totalCost).gt(0)) {
      hasExplicitMaterialCashOutflow = true;
      const matAmt = new Decimal(mat.totalCost);
      const { converted } = convertMoney(
        matAmt,
        mat.currency,
        baseCurrency,
        input.exchangeRates,
        input.evaluationReferenceDate,
        input.rules.fxStalenessDays
      );
      if (!converted) {
        missingItems.push(
          `Missing FX rate (${mat.currency} -> ${baseCurrency}) for material "${mat.materialName}".`
        );
        continue;
      }
      explicitMaterialCostBase = explicitMaterialCostBase.plus(converted);

      const arrivalDate =
        mat.expectedArrivalDate ||
        schedule.materialReadyDate ||
        orderConfirmDate;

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
          eventDate: arrivalDate,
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
          eventDate: toIsoDate(addCalendarDays(toUtcDate(arrivalDate), 30)),
          direction: "OUTFLOW",
          category: "RAW_MATERIAL",
          description: `Material Net 30: ${mat.materialName}`,
          amountOrderCurrency: converted.div(fxOrderToBase),
          currency: orderCurrency,
          amountBaseCurrency: converted,
          isConfirmed: false,
        });
      } else {
        // SPLIT_50_50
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
            eventDate: arrivalDate,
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
  }

  // 3. Manufacturing & Conversion Cash Outflows (avoiding double-counting material & non-cash overhead)
  const prodStartDate =
    schedule.earliestProductionStartDate || schedule.materialReadyDate || orderConfirmDate;
  const prodEndDate = schedule.productionCompletionDate || prodStartDate;
  const qaDate = schedule.qaCompletionDate || prodEndDate;
  const packDate = schedule.packagingCompletionDate || qaDate;

  let mfgCashBase = new Decimal(0);
  let qaPackCashBase = new Decimal(0);
  let rawMatFromComponentsBase = new Decimal(0);
  let nonCashExcludedBase = new Decimal(0);

  for (const lineRes of pricing.costResolutions) {
    if (lineRes.componentBreakdownBase.length === 0) {
      if (lineRes.unitCashManufacturingCostBase) {
        const lineInput = input.lineItems.find((l) => l.id === lineRes.lineItemId);
        const qty = new Decimal(lineInput?.quantity || 0);
        mfgCashBase = mfgCashBase.plus(
          new Decimal(lineRes.unitCashManufacturingCostBase).mul(qty)
        );
      }
    } else {
      for (const comp of lineRes.componentBreakdownBase) {
        const amt = new Decimal(comp.amountBase);
        if (!comp.isCashOutflow) {
          nonCashExcludedBase = nonCashExcludedBase.plus(amt);
          continue;
        }
        if (comp.category === "RAW_MATERIAL") {
          if (!hasExplicitMaterialCashOutflow) {
            rawMatFromComponentsBase = rawMatFromComponentsBase.plus(amt);
          }
        } else if (
          comp.category === "QUALITY_ASSURANCE" ||
          comp.category === "PACKAGING"
        ) {
          qaPackCashBase = qaPackCashBase.plus(amt);
        } else {
          mfgCashBase = mfgCashBase.plus(amt);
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

  if (rawMatFromComponentsBase.gt(0)) {
    rawEvents.push({
      eventDate: orderConfirmDate,
      direction: "OUTFLOW",
      category: "RAW_MATERIAL",
      description: "Raw material procurement (from product cost structure)",
      amountOrderCurrency: rawMatFromComponentsBase.div(fxOrderToBase),
      currency: orderCurrency,
      amountBaseCurrency: rawMatFromComponentsBase,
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
    };
  }

  // 5. Simulate chronological cash flow
  const sim = simulateChronologicalCashFlow({
    events: rawEvents,
    availableWorkingCapitalBase: availableWc,
    committedWorkingCapitalBase: committedWc,
    baseCurrency,
  });

  const wcStatus: AssessmentStatus = sim.fundingGapBase.lte(new Decimal("0.01"))
    ? "PASS"
    : "FAIL";
  const ptStatus: AssessmentStatus = wcStatus === "PASS" ? "PASS" : "FAIL";

  return {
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
    warnings,
  };
}
