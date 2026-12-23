import { formatMoney } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type {
  EvaluationPipelineInput,
  FullEvaluationResult,
} from "@/modules/decisions/types";
import { evaluateRfqPipeline } from "@/modules/decisions/decision-engine";

export interface GeneratedScenario {
  name: string;
  scenarioType:
    | "PRICE_ADJUSTMENT"
    | "DATE_ADJUSTMENT"
    | "TERMS_ADJUSTMENT"
    | "COMBINED_ADJUSTMENT"
    | "CUSTOM";
  isRecommended: boolean;
  isFeasible: boolean;
  parameters: {
    priceAdjustmentNote?: string;
    revisedCargoReadyDate?: string;
    revisedAdvancePct?: number;
    revisedLinePrices?: Array<{ lineItemId: string; unitPriceOrder: string }>;
  };
  result: FullEvaluationResult;
}

function cloneInput(input: EvaluationPipelineInput): EvaluationPipelineInput {
  return JSON.parse(JSON.stringify(input)) as EvaluationPipelineInput;
}

function applyMinimumSafePrices(
  input: EvaluationPipelineInput,
  baseline: FullEvaluationResult
): EvaluationPipelineInput {
  const next = cloneInput(input);
  for (const line of next.lineItems) {
    const priced = baseline.pricing.lineResults.find((l) => l.lineItemId === line.id);
    if (priced) {
      line.buyerOfferedPrice = priced.minimumSafeUnitPriceOrder;
    }
  }
  return next;
}

function applyFeasibleDate(
  input: EvaluationPipelineInput,
  feasibleDate: string
): EvaluationPipelineInput {
  const next = cloneInput(input);
  next.requestedCargoReadyDate = feasibleDate;
  return next;
}

function applyAdvanceTerms(
  input: EvaluationPipelineInput,
  advancePct: number
): EvaluationPipelineInput {
  const next = cloneInput(input);
  const balancePct = Math.max(0, 100 - advancePct);
  const origBal =
    next.paymentTerms.milestones.find((m) => m.sequence > 1) ??
    next.paymentTerms.milestones.find((m) => m.triggerEvent !== "ORDER_CONFIRMATION");
  const defaultBalTrigger =
    next.paymentTerms.triggerEvent === "ORDER_CONFIRMATION"
      ? "CARGO_READY"
      : next.paymentTerms.triggerEvent;
  const resolvedBalTrigger =
    origBal && (origBal.expectedDate || (origBal.triggerEvent !== "SHIPMENT_DATE" && origBal.triggerEvent !== "BILL_OF_LADING"))
      ? origBal.triggerEvent
      : defaultBalTrigger === "SHIPMENT_DATE" || defaultBalTrigger === "BILL_OF_LADING"
      ? origBal?.expectedDate
        ? defaultBalTrigger
        : "CARGO_READY"
      : defaultBalTrigger;
  const resolvedBalDate = origBal?.expectedDate ?? null;

  next.paymentTerms = {
    structureType: advancePct >= 100 ? "FULL_ADVANCE" : "PARTIAL_ADVANCE",
    creditDays: balancePct === 0 ? 0 : input.paymentTerms.creditDays,
    triggerEvent: input.paymentTerms.triggerEvent,
    milestones:
      advancePct >= 100
        ? [
            {
              id: "sim-adv",
              sequence: 1,
              description: "100% Advance on Order Confirmation",
              percentage: "100",
              fixedAmount: null,
              expectedDate: null,
              daysAfterTrigger: 0,
              triggerEvent: "ORDER_CONFIRMATION",
              currency: input.orderCurrency,
            },
          ]
        : [
            {
              id: "sim-adv",
              sequence: 1,
              description: `${advancePct}% Advance on Order Confirmation`,
              percentage: String(advancePct),
              fixedAmount: null,
              expectedDate: null,
              daysAfterTrigger: 0,
              triggerEvent: "ORDER_CONFIRMATION",
              currency: input.orderCurrency,
            },
            {
              id: "sim-bal",
              sequence: 2,
              description: `${balancePct}% Balance (${input.paymentTerms.creditDays > 0 ? `Net ${input.paymentTerms.creditDays}d` : "on Dispatch"})`,
              percentage: String(balancePct),
              fixedAmount: null,
              expectedDate: resolvedBalDate,
              daysAfterTrigger: input.paymentTerms.creditDays,
              triggerEvent: resolvedBalTrigger,
              currency: input.orderCurrency,
            },
          ],
  };
  return next;
}

/**
 * Deterministic search for minimum feasible advance % (from current up to 100%)
 * by re-running the full cash-flow & evaluation pipeline at every integer step (including 99% and 100%).
 * Never treats an advance arriving after an earlier deficit as resolving that deficit.
 */
function findMinimumFeasibleAdvance(
  baseInput: EvaluationPipelineInput,
  startPct: number
): { feasiblePct: number | null; result: FullEvaluationResult } {
  const start = Math.max(0, Math.min(100, Math.ceil(startPct)));
  let lastResult: FullEvaluationResult | null = null;

  for (let pct = start; pct <= 100; pct += 1) {
    const candidateInput = applyAdvanceTerms(baseInput, pct);
    const res = evaluateRfqPipeline(candidateInput);
    lastResult = res;
    if (res.workingCapitalStatus === "PASS" && res.paymentTermsStatus === "PASS") {
      return { feasiblePct: pct, result: res };
    }
  }

  return {
    feasiblePct: null,
    result: lastResult ?? evaluateRfqPipeline(applyAdvanceTerms(baseInput, 100)),
  };
}

/**
 * Generates actionable alternative scenarios (A: Price, B: Date, C: Terms, D: Combined)
 * and re-runs the full evaluation pipeline for every single scenario.
 */
export function generateAlternativeScenarios(
  input: EvaluationPipelineInput,
  baseline: FullEvaluationResult
): GeneratedScenario[] {
  const scenarios: GeneratedScenario[] = [];

  if (baseline.primaryDecision === "ACCEPT") {
    return scenarios;
  }

  const canPrice = baseline.pricing.lineResults.length > 0;
  const priceFails =
    baseline.commercialStatus === "FAIL" || baseline.commercialStatus === "MISSING";
  const dateFails =
    baseline.deadlineStatus === "FAIL" && Boolean(baseline.schedule.feasibleCargoReadyDate);
  const termsFail = baseline.workingCapitalStatus === "FAIL";

  // SCENARIO A — PRICE ADJUSTMENT
  if (priceFails && canPrice) {
    const priceInput = applyMinimumSafePrices(input, baseline);
    const priceRes = evaluateRfqPipeline(priceInput);
    scenarios.push({
      name: `Scenario A: Reprice to ${formatMoney(priceRes.pricing.offeredOrderValueOrder, input.orderCurrency)}`,
      scenarioType: "PRICE_ADJUSTMENT",
      isRecommended: priceRes.primaryDecision === "ACCEPT",
      isFeasible: priceRes.primaryDecision === "ACCEPT",
      parameters: {
        priceAdjustmentNote: "Adjusted unit prices to minimum safe target-margin quotes",
        revisedLinePrices: priceRes.pricing.lineResults.map((l) => ({
          lineItemId: l.lineItemId,
          unitPriceOrder: l.buyerOfferedUnitPriceOrder ?? l.minimumSafeUnitPriceOrder,
        })),
      },
      result: priceRes,
    });
  }

  // SCENARIO B — DATE ADJUSTMENT
  if (dateFails && baseline.schedule.feasibleCargoReadyDate) {
    const feasibleDate = baseline.schedule.feasibleCargoReadyDate;
    const dateInput = applyFeasibleDate(input, feasibleDate);
    const dateRes = evaluateRfqPipeline(dateInput);
    scenarios.push({
      name: `Scenario B: Cargo-Ready ${formatDisplayDate(feasibleDate)}`,
      scenarioType: "DATE_ADJUSTMENT",
      isRecommended: dateRes.primaryDecision === "ACCEPT",
      isFeasible: dateRes.primaryDecision === "ACCEPT",
      parameters: {
        revisedCargoReadyDate: feasibleDate,
      },
      result: dateRes,
    });
  }

  // SCENARIO C — PAYMENT TERMS ADJUSTMENT
  if (termsFail) {
    const currentAdv = Number(baseline.cashFlow.advancePct || 0);
    const search = findMinimumFeasibleAdvance(input, currentAdv);
    const pctLabel =
      search.feasiblePct !== null ? `${search.feasiblePct}% Advance` : "100% Advance (Still Deficit)";
    scenarios.push({
      name: `Scenario C: Revise Terms (${pctLabel})`,
      scenarioType: "TERMS_ADJUSTMENT",
      isRecommended: search.result.primaryDecision === "ACCEPT",
      isFeasible: search.result.primaryDecision === "ACCEPT",
      parameters: {
        revisedAdvancePct: search.feasiblePct ?? 100,
      },
      result: search.result,
    });
  }

  // SCENARIO D — COMBINED ADJUSTMENT (when multiple constraints fail or single didn't reach ACCEPT)
  const failedCount = [priceFails && canPrice, dateFails, termsFail].filter(Boolean).length;
  if (failedCount >= 2 || (scenarios.length > 0 && !scenarios.some((s) => s.isFeasible))) {
    let combinedInput = cloneInput(input);
    const params: GeneratedScenario["parameters"] = {};

    if (priceFails && canPrice) {
      combinedInput = applyMinimumSafePrices(combinedInput, baseline);
      params.priceAdjustmentNote = "Minimum safe target-margin prices";
      params.revisedLinePrices = baseline.pricing.lineResults.map((l) => ({
        lineItemId: l.lineItemId,
        unitPriceOrder: l.minimumSafeUnitPriceOrder,
      }));
    }
    if (dateFails && baseline.schedule.feasibleCargoReadyDate) {
      combinedInput = applyFeasibleDate(
        combinedInput,
        baseline.schedule.feasibleCargoReadyDate
      );
      params.revisedCargoReadyDate = baseline.schedule.feasibleCargoReadyDate;
    }

    // Re-evaluate intermediate combined price+date to see if funding gap still exists
    const intermediate = evaluateRfqPipeline(combinedInput);
    if (intermediate.workingCapitalStatus === "FAIL") {
      const advSearch = findMinimumFeasibleAdvance(
        combinedInput,
        Number(intermediate.cashFlow.advancePct || 0)
      );
      combinedInput = applyAdvanceTerms(combinedInput, advSearch.feasiblePct ?? 100);
      params.revisedAdvancePct = advSearch.feasiblePct ?? 100;
    }

    const combinedRes = evaluateRfqPipeline(combinedInput);
    const isCombinedAccept = combinedRes.primaryDecision === "ACCEPT";
    scenarios.push({
      name: isCombinedAccept
        ? "Scenario D: Combined Adjustment Package (Feasible)"
        : "Scenario D: Combined Adjustment Package (Still Blocked)",
      scenarioType: "COMBINED_ADJUSTMENT",
      isRecommended: isCombinedAccept,
      isFeasible: isCombinedAccept,
      parameters: params,
      result: combinedRes,
    });
  }

  return scenarios;
}
