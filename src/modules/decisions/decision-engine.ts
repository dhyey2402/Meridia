import Decimal from "decimal.js";
import { formatMoney, formatPct } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type {
  AssessmentStatus,
  DecisionReasonOutput,
  DecisionType,
  EvaluationPipelineInput,
  FullEvaluationResult,
} from "@/modules/decisions/types";
import { runPricingEngine } from "@/modules/pricing/pricing-engine";
import { runProductionAndMaterialSchedule } from "@/modules/production/scheduling-engine";
import { runCashFlowEngine } from "@/modules/cashflow/cashflow-engine";

/**
 * Deterministic Central Evaluation & Decision Engine.
 * Runs the complete pipeline:
 *   Pricing + FX + Freight -> Production + Material + QA + Packaging -> Cash Flow -> Decision & Bottleneck.
 */
export function evaluateRfqPipeline(input: EvaluationPipelineInput): FullEvaluationResult {
  const { pricing, appliedRates, freightResult } = runPricingEngine(input);
  const schedule = runProductionAndMaterialSchedule(input);
  const cashFlow = runCashFlowEngine({
    input,
    pricing,
    schedule,
    freightResult,
  });

  const baseCurrency = input.rules.baseCurrency;
  const orderCurrency = input.orderCurrency;

  // Deduplicate applied FX rates
  const uniqueRatesMap = new Map<
    string,
    { pair: string; rate: string; effectiveDate: string; isInverse: boolean }
  >();
  for (const r of appliedRates) {
    uniqueRatesMap.set(`${r.pair}-${r.effectiveDate}`, r);
  }
  const appliedRatesSnapshot = Array.from(uniqueRatesMap.values());

  // 7 Independent Assessment Statuses
  const commercialStatus: AssessmentStatus = pricing.status;
  const productionStatus: AssessmentStatus = schedule.productionStatus;
  const materialStatus: AssessmentStatus = schedule.materialStatus;
  const deadlineStatus: AssessmentStatus = schedule.deadlineStatus;
  const workingCapitalStatus: AssessmentStatus = cashFlow.workingCapitalStatus;
  const paymentTermsStatus: AssessmentStatus = cashFlow.paymentTermsStatus;

  const anyMissing =
    commercialStatus === "MISSING" ||
    productionStatus === "MISSING" ||
    materialStatus === "MISSING" ||
    deadlineStatus === "MISSING" ||
    workingCapitalStatus === "MISSING" ||
    paymentTermsStatus === "MISSING";

  const dataCompletenessStatus: AssessmentStatus = anyMissing ? "MISSING" : "PASS";

  // Collect structured reasons across ALL domains (never hide secondary failures!)
  const reasons: DecisionReasonOutput[] = [];

  // Data missing reasons
  const allMissing = [
    ...pricing.missingItems.map((m) => ({ domain: "COMMERCIAL" as const, msg: m })),
    ...schedule.missingItems.map((m) => ({ domain: "PRODUCTION" as const, msg: m })),
    ...cashFlow.missingItems.map((m) => ({ domain: "WORKING_CAPITAL" as const, msg: m })),
  ];
  for (const item of allMissing) {
    reasons.push({
      domain: "DATA",
      severity: "BLOCKING",
      reasonCode: "MISSING_INPUT",
      title: `Missing Required Input (${item.domain})`,
      explanation: item.msg,
      correctiveAction: "Provide the missing value and re-evaluate the RFQ.",
    });
  }

  // Commercial / Pricing reason
  if (commercialStatus === "FAIL" && pricing.actualMarginPct) {
    const actualPctStr = formatPct(pricing.actualMarginPct);
    const targetPctStr = formatPct(pricing.targetMarginPct);
    reasons.push({
      domain: "COMMERCIAL",
      severity: "BLOCKING",
      reasonCode: "MARGIN_BELOW_TARGET",
      title: "Offered Price Below Minimum Safe Margin",
      explanation: `Buyer offered ${formatMoney(pricing.offeredOrderValueOrder, orderCurrency)} (${actualPctStr} margin), which is below the ${targetPctStr} target margin. Minimum safe order quote is ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)} (+${formatMoney(pricing.requiredIncreaseOrder, orderCurrency)}).`,
      actualValue: actualPctStr,
      thresholdValue: targetPctStr,
      correctiveAction: `Reprice order to at least ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)}.`,
    });
  } else if (commercialStatus === "PASS" && pricing.actualMarginPct) {
    reasons.push({
      domain: "COMMERCIAL",
      severity: "PASS",
      reasonCode: "MARGIN_SATISFIED",
      title: "Commercial Margin Target Met",
      explanation: `Offered order value of ${formatMoney(pricing.offeredOrderValueOrder, orderCurrency)} yields ${formatPct(pricing.actualMarginPct)} margin (target: ${formatPct(pricing.targetMarginPct)}), generating ${formatMoney(pricing.estimatedProfitBase, baseCurrency)} estimated profit.`,
      actualValue: formatPct(pricing.actualMarginPct),
      thresholdValue: formatPct(pricing.targetMarginPct),
    });
  }

  // Material reason
  if (materialStatus === "PASS" && schedule.materialReadyDate) {
    reasons.push({
      domain: "MATERIAL",
      severity: "PASS",
      reasonCode: "MATERIAL_AVAILABLE",
      title: "Raw Material Timeline Resolved",
      explanation: `Required raw materials will be ready by ${formatDisplayDate(schedule.materialReadyDate)}.`,
      actualValue: formatDisplayDate(schedule.materialReadyDate),
    });
  }

  // Production & Deadline reason
  if (
    (deadlineStatus === "FAIL" || productionStatus === "FAIL") &&
    schedule.feasibleCargoReadyDate
  ) {
    const delay = schedule.delayDays ?? 0;
    const shortage = new Decimal(schedule.capacityShortageHours || 0);
    reasons.push({
      domain: "DEADLINE",
      severity: "BLOCKING",
      reasonCode: "CARGO_READY_DELAY",
      title: "Requested Cargo-Ready Date Infeasible",
      explanation: `${schedule.bottleneckResourceName ?? "Production & material lead time"} pushes the earliest feasible cargo-ready date to ${formatDisplayDate(schedule.feasibleCargoReadyDate)}, which is ${Math.max(1, delay)} calendar days after the requested ${formatDisplayDate(schedule.requestedCargoReadyDate)}${shortage.gt(0) ? ` (capacity shortage: ${shortage.toFixed(1)} hrs)` : ""}.`,
      actualValue: formatDisplayDate(schedule.feasibleCargoReadyDate),
      thresholdValue: formatDisplayDate(schedule.requestedCargoReadyDate),
      correctiveAction: `Negotiate cargo-ready date to ${formatDisplayDate(schedule.feasibleCargoReadyDate)} or later.`,
    });
  } else if (deadlineStatus === "FAIL" && !schedule.feasibleCargoReadyDate) {
    reasons.push({
      domain: "PRODUCTION",
      severity: "BLOCKING",
      reasonCode: "HORIZON_EXCEEDED",
      title: "Production Capacity Exhausted in Planning Horizon",
      explanation: `Required ${schedule.totalRequiredHours} production hours could not be accommodated within the ${input.rules.planningHorizonDays}-day planning horizon.`,
      actualValue: `${schedule.totalRequiredHours} hrs required`,
      correctiveAction: "Subcontract operations, add shift capacity, or extend delivery horizon.",
    });
  } else if (deadlineStatus === "PASS" && schedule.feasibleCargoReadyDate) {
    reasons.push({
      domain: "PRODUCTION",
      severity: "PASS",
      reasonCode: "DEADLINE_ACHIEVABLE",
      title: "Production & Cargo-Ready Date Achievable",
      explanation: `Order requires ${schedule.totalRequiredHours} production hours (${schedule.overallUtilizationPct}% window utilization) and can be cargo-ready by ${formatDisplayDate(schedule.feasibleCargoReadyDate)} ahead of the ${formatDisplayDate(schedule.requestedCargoReadyDate)} deadline.`,
      actualValue: formatDisplayDate(schedule.feasibleCargoReadyDate),
      thresholdValue: formatDisplayDate(schedule.requestedCargoReadyDate),
    });
  }

  // Working Capital & Payment Terms reason
  if (workingCapitalStatus === "FAIL") {
    reasons.push({
      domain: "WORKING_CAPITAL",
      severity: "BLOCKING",
      reasonCode: "WORKING_CAPITAL_GAP",
      title: "Working Capital Funding Gap Identified",
      explanation: `Peak cash deficit reaches ${formatMoney(cashFlow.peakCashRequirementBase, baseCurrency)} on ${formatDisplayDate(cashFlow.peakCashDate)}, exceeding uncommitted working capital of ${formatMoney(cashFlow.availableUncommittedWcBase, baseCurrency)} by ${formatMoney(cashFlow.fundingGapBase, baseCurrency)}.`,
      actualValue: formatMoney(cashFlow.peakCashRequirementBase, baseCurrency),
      thresholdValue: formatMoney(cashFlow.availableUncommittedWcBase, baseCurrency),
      correctiveAction:
        "Increase buyer advance payment prior to material/production outflows or arrange short-term working capital.",
    });
  } else if (workingCapitalStatus === "PASS") {
    reasons.push({
      domain: "WORKING_CAPITAL",
      severity: "PASS",
      reasonCode: "LIQUIDITY_SUFFICIENT",
      title: "Working Capital Sufficient",
      explanation: `Peak cash requirement of ${formatMoney(cashFlow.peakCashRequirementBase, baseCurrency)} fits within available uncommitted working capital of ${formatMoney(cashFlow.availableUncommittedWcBase, baseCurrency)}.`,
      actualValue: formatMoney(cashFlow.peakCashRequirementBase, baseCurrency),
      thresholdValue: formatMoney(cashFlow.availableUncommittedWcBase, baseCurrency),
    });
  }

  // Warnings (stale cost/FX, extended credit)
  for (const w of [...pricing.warnings, ...schedule.warnings, ...cashFlow.warnings]) {
    reasons.push({
      domain: "DATA",
      severity: "WARNING",
      reasonCode: "ASSUMPTION_WARNING",
      title: "Planning Assumption Notice",
      explanation: w,
    });
  }

  // Select Primary Decision using configurable priority policy
  const priority =
    input.rules.decisionPriority.length > 0
      ? input.rules.decisionPriority
      : (["NEED_INPUT", "CHANGE_DATE", "CHANGE_TERMS", "REPRICE", "ACCEPT"] as DecisionType[]);

  const failedConditions = new Set<DecisionType>();
  if (anyMissing) failedConditions.add("NEED_INPUT");
  if (deadlineStatus === "FAIL" || productionStatus === "FAIL") {
    failedConditions.add("CHANGE_DATE");
  }
  if (workingCapitalStatus === "FAIL" || paymentTermsStatus === "FAIL") {
    failedConditions.add("CHANGE_TERMS");
  }
  if (commercialStatus === "FAIL") {
    failedConditions.add("REPRICE");
  }

  let primaryDecision: DecisionType = "ACCEPT";
  for (const candidate of priority) {
    if (candidate === "ACCEPT") continue;
    if (failedConditions.has(candidate)) {
      primaryDecision = candidate;
      break;
    }
  }

  // Main Bottleneck Identification with measurable evidence
  let mainBottleneck = "No blocking constraints; order passes all commercial, operational, and liquidity checks.";
  let bottleneckCategory = "NONE";

  if (primaryDecision === "NEED_INPUT") {
    bottleneckCategory = "MISSING_INFORMATION";
    mainBottleneck =
      allMissing[0]?.msg ??
      "Critical pricing, material, production, or payment timing inputs are missing.";
  } else if (primaryDecision === "CHANGE_DATE") {
    bottleneckCategory =
      schedule.materialReadyDate &&
      schedule.orderConfirmDate &&
      schedule.materialReadyDate > schedule.orderConfirmDate &&
      new Decimal(schedule.capacityShortageHours).eq(0)
        ? "MATERIAL_ARRIVAL"
        : "PRODUCTION_CAPACITY";
    if (schedule.feasibleCargoReadyDate) {
      mainBottleneck = `${schedule.bottleneckResourceName ?? "Production capacity"} delays the feasible cargo-ready date to ${formatDisplayDate(schedule.feasibleCargoReadyDate)} (${Math.max(1, schedule.delayDays ?? 1)} days past requested ${formatDisplayDate(schedule.requestedCargoReadyDate)}).`;
    } else {
      mainBottleneck = `Production capacity cannot fulfill ${schedule.totalRequiredHours} hrs within the ${input.rules.planningHorizonDays}-day planning horizon.`;
    }
  } else if (primaryDecision === "CHANGE_TERMS") {
    bottleneckCategory = "WORKING_CAPITAL_SHORTAGE";
    mainBottleneck = `Available uncommitted working capital (${formatMoney(cashFlow.availableUncommittedWcBase, baseCurrency)}) is ${formatMoney(cashFlow.fundingGapBase, baseCurrency)} below the peak cash requirement of ${formatMoney(cashFlow.peakCashRequirementBase, baseCurrency)} on ${formatDisplayDate(cashFlow.peakCashDate)}.`;
  } else if (primaryDecision === "REPRICE") {
    bottleneckCategory = "INSUFFICIENT_MARGIN";
    mainBottleneck = `Buyer's offered order value (${formatMoney(pricing.offeredOrderValueOrder, orderCurrency)}) produces a ${formatPct(pricing.actualMarginPct)} margin against the required ${formatPct(pricing.targetMarginPct)}.`;
  }

  // Executive recommendation text
  let executiveRecommendation = "";
  const secondaryFlags: string[] = [];
  if (primaryDecision !== "REPRICE" && commercialStatus === "FAIL") {
    secondaryFlags.push(
      `price is ${formatMoney(pricing.requiredIncreaseOrder, orderCurrency)} below minimum safe quote`
    );
  }
  if (primaryDecision !== "CHANGE_DATE" && deadlineStatus === "FAIL") {
    secondaryFlags.push(
      `cargo-ready date slips to ${formatDisplayDate(schedule.feasibleCargoReadyDate)}`
    );
  }
  if (primaryDecision !== "CHANGE_TERMS" && workingCapitalStatus === "FAIL") {
    secondaryFlags.push(
      `working capital funding gap of ${formatMoney(cashFlow.fundingGapBase, baseCurrency)}`
    );
  }
  const secondaryNote =
    secondaryFlags.length > 0
      ? ` Additional constraints detected: ${secondaryFlags.join("; ")}.`
      : "";

  switch (primaryDecision) {
    case "ACCEPT":
      executiveRecommendation = `Accept the order. Commercial margin (${formatPct(pricing.actualMarginPct)}), production capacity (${formatDisplayDate(schedule.feasibleCargoReadyDate)}), and working capital (peak ${formatMoney(cashFlow.peakCashRequirementBase, baseCurrency)}) all meet company thresholds.`;
      break;
    case "REPRICE":
      executiveRecommendation = `Do not accept at current offer. Reprice to at least ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)} (+${formatMoney(pricing.requiredIncreaseOrder, orderCurrency)}) to achieve the ${formatPct(pricing.targetMarginPct)} target margin.${secondaryNote}`;
      break;
    case "CHANGE_DATE":
      executiveRecommendation = `Request a revised cargo-ready date of ${formatDisplayDate(schedule.feasibleCargoReadyDate)} or later (${Math.max(1, schedule.delayDays ?? 0)} days beyond requested date) due to ${schedule.bottleneckResourceName ?? "capacity & material lead time"}.${secondaryNote}`;
      break;
    case "CHANGE_TERMS":
      executiveRecommendation = `Renegotiate payment terms before accepting. Peak cash deficit of ${formatMoney(cashFlow.peakCashRequirementBase, baseCurrency)} creates a ${formatMoney(cashFlow.fundingGapBase, baseCurrency)} funding gap against uncommitted working capital.${secondaryNote}`;
      break;
    case "NEED_INPUT":
      executiveRecommendation = `Cannot finalize decision until missing data is supplied (${allMissing.length} missing item${allMissing.length === 1 ? "" : "s"}).${
        pricing.minimumSafeOrderValueOrder
          ? ` Preliminary minimum safe quote: ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)}.`
          : ""
      }`;
      break;
  }

  const keyAssumptions: string[] = [
    `Base currency: ${baseCurrency}; Order currency: ${orderCurrency}${pricing.fxRateOrderToBase ? ` (1 ${orderCurrency} = ${pricing.fxRateOrderToBase} ${baseCurrency})` : ""}.`,
    `Target selling margin: ${formatPct(pricing.targetMarginPct)} (Margin = (Price - Cost) / Price).`,
    `Freight responsibility: ${input.freight.responsibility} (exporter-borne freight: ${formatMoney(pricing.totalExporterFreightBase, baseCurrency)}).`,
    `Working week: ${input.rules.workingDays.join(", ")}; QA: ${input.qaDurationDaysOverride ?? input.rules.defaultQaDurationDays}d, Packaging: ${input.packagingDurationDaysOverride ?? input.rules.defaultPackagingDurationDays}d, Buffer: ${input.productionBufferDaysOverride ?? input.rules.defaultProductionBufferDays}d.`,
    cashFlow.sameDayOrderingAssumption,
  ];

  return {
    primaryDecision,
    dataCompletenessStatus,
    commercialStatus,
    productionStatus,
    materialStatus,
    deadlineStatus,
    workingCapitalStatus,
    paymentTermsStatus,
    mainBottleneck,
    bottleneckCategory,
    executiveRecommendation,
    keyAssumptions,
    reasons,
    pricing,
    schedule,
    cashFlow,
    appliedRatesSnapshot,
    appliedRulesSnapshot: input.rules,
  };
}
