import Decimal from "decimal.js";
import { formatMoney, formatPct } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type {
  AppliedRateSnapshot,
  AssessmentStatus,
  DecisionReasonOutput,
  DecisionType,
  EvaluationPipelineInput,
  FullEvaluationResult,
} from "@/modules/decisions/types";
import { runPricingEngine } from "@/modules/pricing/pricing-engine";
import { runProductionAndMaterialSchedule } from "@/modules/production/scheduling-engine";
import { runCashFlowEngine } from "@/modules/cashflow/cashflow-engine";

const CANONICAL_BLOCKER_ORDER: DecisionType[] = [
  "CHANGE_DATE",
  "CHANGE_TERMS",
  "REPRICE",
];

function normalizePriorityOrder(configured: DecisionType[]): DecisionType[] {
  const validSet = new Set<DecisionType>(CANONICAL_BLOCKER_ORDER);
  const ordered: DecisionType[] = [];
  for (const item of configured) {
    if (validSet.has(item) && !ordered.includes(item)) {
      ordered.push(item);
    }
  }
  for (const fallback of CANONICAL_BLOCKER_ORDER) {
    if (!ordered.includes(fallback)) {
      ordered.push(fallback);
    }
  }
  return ordered;
}

/**
 * Deterministic Central Evaluation & Decision Engine.
 * Eligibility rule is strictly independent of decisionPriority:
 *   - Any MISSING gate -> NEED_INPUT
 *   - ACCEPT is ONLY allowed when ALL 7 gates are PASS
 *   - Configured priority ranks blocking decisions; never skips a blocker to return ACCEPT.
 */
export function evaluateRfqPipeline(input: EvaluationPipelineInput): FullEvaluationResult {
  const { pricing, appliedRates: pricingRates, freightResult } = runPricingEngine(input);
  const schedule = runProductionAndMaterialSchedule(input);
  const { cashFlow, appliedRates: cashFlowRates } = runCashFlowEngine({
    input,
    pricing,
    schedule,
    freightResult,
  });

  const baseCurrency = input.rules.baseCurrency;
  const orderCurrency = input.orderCurrency;

  // Deduplicate applied FX rates (capturing rateId, pair, rate, effectiveDate, isInverse)
  const uniqueRatesMap = new Map<string, AppliedRateSnapshot>();
  for (const r of [...pricingRates, ...cashFlowRates]) {
    uniqueRatesMap.set(`${r.rateId ?? "none"}-${r.pair}-${r.effectiveDate}-${r.isInverse}`, r);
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
      correctiveAction: "Provide the missing value or fix policy conflict and re-evaluate.",
    });
  }

  // Commercial / Pricing reason (distinguishing floor breach, margin shortfall, cap exceeded, and tolerance pass)
  if (commercialStatus === "FAIL" && pricing.actualMarginPct) {
    const actualPctStr = formatPct(pricing.actualMarginPct, 4);
    const targetPctStr = formatPct(pricing.targetMarginPct, 2);
    const thresholdPctStr = formatPct(pricing.effectiveThresholdPct, 2);

    if (pricing.marginOutcome === "FAIL_HARD_FLOOR") {
      reasons.push({
        domain: "COMMERCIAL",
        severity: "BLOCKING",
        reasonCode: "HARD_FLOOR_BREACH",
        title: "Offered Price Breaches Company Floor Margin",
        explanation: `Buyer offered ${formatMoney(pricing.offeredOrderValueOrder, orderCurrency)} (${actualPctStr} margin), which is below the hard company floor of ${formatPct(pricing.policySnapshot.companyFloorMargin, 2)} and target of ${targetPctStr}. Minimum price for target margin is ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)} (+${formatMoney(pricing.increaseToReachTargetOrder, orderCurrency)}).`,
        actualValue: actualPctStr,
        thresholdValue: formatPct(pricing.policySnapshot.companyFloorMargin, 2),
        correctiveAction: `Reprice to target quote ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)} (or increase by at least ${formatMoney(pricing.increaseRequiredForApprovalOrder, orderCurrency)} to meet approval threshold).`,
      });
    } else if (pricing.marginOutcome === "FAIL_CONCESSION_CAP") {
      reasons.push({
        domain: "COMMERCIAL",
        severity: "BLOCKING",
        reasonCode: "CONCESSION_CAP_EXCEEDED",
        title: "Order Concession Exceeds Maximum Cap",
        explanation: `Although margin (${actualPctStr}) meets the tolerance threshold (${thresholdPctStr}), the order concession against target quote is ${formatMoney(pricing.orderConcessionBase, baseCurrency)} (${formatMoney(pricing.orderConcessionOrder, orderCurrency)}), which exceeds the configured concession cap of ${formatMoney(pricing.policySnapshot.maxOrderConcessionBase, baseCurrency)}.`,
        actualValue: formatMoney(pricing.orderConcessionBase, baseCurrency),
        thresholdValue: formatMoney(pricing.policySnapshot.maxOrderConcessionBase, baseCurrency),
        correctiveAction: `Increase quote by at least ${formatMoney(pricing.increaseRequiredForApprovalOrder, orderCurrency)} for cap approval, or ${formatMoney(pricing.increaseToReachTargetOrder, orderCurrency)} to reach full target quote ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)}.`,
      });
    } else {
      reasons.push({
        domain: "COMMERCIAL",
        severity: "BLOCKING",
        reasonCode: "EXCESS_MARGIN_SHORTFALL",
        title: "Offered Price Below Margin Approval Threshold",
        explanation: `Buyer offered ${formatMoney(pricing.offeredOrderValueOrder, orderCurrency)} (${actualPctStr} margin), below the effective approval threshold of ${thresholdPctStr} (target: ${targetPctStr}). Preferred counteroffer is ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)} (+${formatMoney(pricing.increaseToReachTargetOrder, orderCurrency)}).`,
        actualValue: actualPctStr,
        thresholdValue: thresholdPctStr,
        correctiveAction: `Reprice order to ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)} (minimum increase for approval: ${formatMoney(pricing.increaseRequiredForApprovalOrder, orderCurrency)}).`,
      });
    }
  } else if (commercialStatus === "PASS" && pricing.actualMarginPct) {
    if (pricing.withinApprovedTolerance) {
      reasons.push({
        domain: "COMMERCIAL",
        severity: "PASS",
        reasonCode: "WITHIN_APPROVED_TOLERANCE",
        title: "Commercial Margin Passed — Within approved tolerance",
        explanation: `Within approved tolerance: offered value ${formatMoney(pricing.offeredOrderValueOrder, orderCurrency)} yields ${formatPct(pricing.actualMarginPct, 4)} margin, meeting the ${formatPct(pricing.effectiveThresholdPct, 2)} tolerance threshold (target: ${formatPct(pricing.targetMarginPct, 2)}). Order concession against target quote: ${formatMoney(pricing.orderConcessionBase, baseCurrency)} (${formatMoney(pricing.orderConcessionOrder, orderCurrency)}). Increase required for approval: ${formatMoney("0", orderCurrency)}; increase to reach target: ${formatMoney(pricing.increaseToReachTargetOrder, orderCurrency)}.`,
        actualValue: formatPct(pricing.actualMarginPct, 4),
        thresholdValue: formatPct(pricing.effectiveThresholdPct, 2),
      });
    } else {
      reasons.push({
        domain: "COMMERCIAL",
        severity: "PASS",
        reasonCode: "MARGIN_SATISFIED",
        title: "Commercial Margin Target Met",
        explanation: `Offered order value of ${formatMoney(pricing.offeredOrderValueOrder, orderCurrency)} yields ${formatPct(pricing.actualMarginPct, 4)} margin (target: ${formatPct(pricing.targetMarginPct, 2)}), generating ${formatMoney(pricing.estimatedProfitBase, baseCurrency)} estimated profit.`,
        actualValue: formatPct(pricing.actualMarginPct, 4),
        thresholdValue: formatPct(pricing.targetMarginPct, 2),
      });
    }
  }

  // Material reason
  if (materialStatus === "PASS" && schedule.materialReadyDate) {
    reasons.push({
      domain: "MATERIAL",
      severity: schedule.materialCoverageMode === "EXPLICIT_CONFIRMED" ? "PASS" : "INFO",
      reasonCode:
        schedule.materialCoverageMode === "EXPLICIT_CONFIRMED"
          ? "MATERIAL_AVAILABLE"
          : "MATERIAL_UNREVIEWED",
      title:
        schedule.materialCoverageMode === "EXPLICIT_CONFIRMED"
          ? "Raw Material Timeline Resolved"
          : "Material Requirements Unreviewed",
      explanation:
        schedule.materialCoverageMode === "EXPLICIT_CONFIRMED"
          ? `Required raw materials will be ready by ${formatDisplayDate(schedule.materialReadyDate)}.`
          : "No explicit material requirements were added; assuming stock availability on order confirmation.",
      actualValue: formatDisplayDate(schedule.materialReadyDate),
    });
  }

  // Determine whether delay is driven by material procurement vs production capacity
  const intrinsicShortage = new Decimal(
    schedule.intrinsicCapacityShortageHours ?? schedule.capacityShortageHours ?? 0
  );
  const isMaterialBindingDelay =
    schedule.materialDelayDays > 0 &&
    intrinsicShortage.lte(new Decimal("0.01")) &&
    (deadlineStatus === "FAIL" || productionStatus === "FAIL");

  // Production & Deadline reason
  if (
    (deadlineStatus === "FAIL" || productionStatus === "FAIL") &&
    schedule.feasibleCargoReadyDate
  ) {
    const delay = schedule.delayDays ?? 0;
    const shortage = new Decimal(schedule.capacityShortageHours || 0);

    if (isMaterialBindingDelay) {
      reasons.push({
        domain: "MATERIAL",
        severity: "BLOCKING",
        reasonCode: "MATERIAL_PROCUREMENT_DELAY",
        title: "Raw Material Lead Time Delays Cargo-Ready Date",
        explanation: `Material procurement for ${schedule.bindingMaterialName ?? "required raw materials"} (${schedule.materialDelayDays}-day lead time, ready ${formatDisplayDate(schedule.materialReadyDate)}) pushes feasible cargo-ready date to ${formatDisplayDate(schedule.feasibleCargoReadyDate)}, ${Math.max(1, delay)} calendar days past requested ${formatDisplayDate(schedule.requestedCargoReadyDate)}.`,
        actualValue: formatDisplayDate(schedule.feasibleCargoReadyDate),
        thresholdValue: formatDisplayDate(schedule.requestedCargoReadyDate),
        correctiveAction: `Accelerate material delivery or move cargo-ready date to ${formatDisplayDate(schedule.feasibleCargoReadyDate)} or later.`,
      });
    } else {
      reasons.push({
        domain: "DEADLINE",
        severity: "BLOCKING",
        reasonCode: "CARGO_READY_DELAY",
        title: "Requested Cargo-Ready Date Infeasible",
        explanation: `${schedule.bottleneckResourceName ?? "Production capacity"} pushes the earliest feasible cargo-ready date to ${formatDisplayDate(schedule.feasibleCargoReadyDate)}, which is ${Math.max(1, delay)} calendar days after the requested ${formatDisplayDate(schedule.requestedCargoReadyDate)}${shortage.gt(0) ? ` (capacity shortage: ${shortage.toFixed(1)} hrs)` : ""}.`,
        actualValue: formatDisplayDate(schedule.feasibleCargoReadyDate),
        thresholdValue: formatDisplayDate(schedule.requestedCargoReadyDate),
        correctiveAction: `Negotiate cargo-ready date to ${formatDisplayDate(schedule.feasibleCargoReadyDate)} or later.`,
      });
    }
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

  for (const ptErr of cashFlow.paymentFailureItems ?? []) {
    reasons.push({
      domain: "WORKING_CAPITAL",
      severity: "BLOCKING",
      reasonCode: "PAYMENT_SCHEDULE_MISMATCH",
      title: "Payment Schedule Reconciliation Error",
      explanation: ptErr,
      correctiveAction:
        "Adjust payment milestones so they reconcile cleanly to 100% or the total order value using one consistent structure.",
    });
  }

  // Warnings
  for (const w of [...pricing.warnings, ...schedule.warnings, ...cashFlow.warnings]) {
    reasons.push({
      domain: "DATA",
      severity: "WARNING",
      reasonCode: "ASSUMPTION_WARNING",
      title: "Planning Assumption Notice",
      explanation: w,
    });
  }

  // Eligibility is strictly independent of decisionPriority:
  //   1. Any MISSING -> NEED_INPUT
  //   2. Any FAIL -> highest-priority failed blocker (with canonical fallback so a blocker is NEVER dropped)
  //   3. All PASS -> ACCEPT
  const normalizedBlockerPriority = normalizePriorityOrder(input.rules.decisionPriority);

  const failedConditions = new Set<DecisionType>();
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
  if (anyMissing) {
    primaryDecision = "NEED_INPUT";
  } else if (failedConditions.size > 0) {
    for (const candidate of normalizedBlockerPriority) {
      if (failedConditions.has(candidate)) {
        primaryDecision = candidate;
        break;
      }
    }
  }

  // Main Bottleneck Identification with measurable evidence
  let mainBottleneck =
    "No blocking constraints; order passes all commercial, operational, and liquidity checks.";
  let bottleneckCategory = "NONE";

  if (primaryDecision === "NEED_INPUT") {
    bottleneckCategory = "MISSING_INFORMATION";
    mainBottleneck =
      allMissing[0]?.msg ??
      "Critical pricing, material, production, or payment timing inputs are missing.";
  } else if (primaryDecision === "CHANGE_DATE") {
    if (isMaterialBindingDelay) {
      bottleneckCategory = "MATERIAL_ARRIVAL";
      mainBottleneck = `Raw material procurement (${schedule.bindingMaterialName ?? "material"} ready ${formatDisplayDate(schedule.materialReadyDate)}, ${schedule.materialDelayDays}-day lead time) delays feasible cargo-ready date to ${formatDisplayDate(schedule.feasibleCargoReadyDate)} (${Math.max(1, schedule.delayDays ?? 1)} days past requested ${formatDisplayDate(schedule.requestedCargoReadyDate)}).`;
    } else if (schedule.feasibleCargoReadyDate) {
      bottleneckCategory = "PRODUCTION_CAPACITY";
      mainBottleneck = `${schedule.bottleneckResourceName ?? "Production capacity"} delays the feasible cargo-ready date to ${formatDisplayDate(schedule.feasibleCargoReadyDate)} (${Math.max(1, schedule.delayDays ?? 1)} days past requested ${formatDisplayDate(schedule.requestedCargoReadyDate)}).`;
    } else {
      bottleneckCategory = "PRODUCTION_CAPACITY";
      mainBottleneck = `Production capacity cannot fulfill ${schedule.totalRequiredHours} hrs within the ${input.rules.planningHorizonDays}-day planning horizon.`;
    }
  } else if (primaryDecision === "CHANGE_TERMS") {
    bottleneckCategory = "WORKING_CAPITAL_SHORTAGE";
    mainBottleneck = `Available uncommitted working capital (${formatMoney(cashFlow.availableUncommittedWcBase, baseCurrency)}) is ${formatMoney(cashFlow.fundingGapBase, baseCurrency)} below the peak cash requirement of ${formatMoney(cashFlow.peakCashRequirementBase, baseCurrency)} on ${formatDisplayDate(cashFlow.peakCashDate)}.`;
  } else if (primaryDecision === "REPRICE") {
    bottleneckCategory =
      pricing.marginOutcome === "FAIL_CONCESSION_CAP"
        ? "CONCESSION_CAP_EXCEEDED"
        : "INSUFFICIENT_MARGIN";
    if (pricing.marginOutcome === "FAIL_CONCESSION_CAP") {
      mainBottleneck = `Order concession against target quote (${formatMoney(pricing.orderConcessionBase, baseCurrency)}) exceeds the maximum allowed cap (${formatMoney(pricing.policySnapshot.maxOrderConcessionBase, baseCurrency)}).`;
    } else {
      mainBottleneck = `Buyer's offered order value (${formatMoney(pricing.offeredOrderValueOrder, orderCurrency)}) produces a ${formatPct(pricing.actualMarginPct, 4)} margin against the ${formatPct(pricing.effectiveThresholdPct, 2)} approval threshold (target: ${formatPct(pricing.targetMarginPct, 2)}).`;
    }
  }

  // Executive recommendation text
  let executiveRecommendation = "";
  const secondaryFlags: string[] = [];
  if (primaryDecision !== "REPRICE" && commercialStatus === "FAIL") {
    secondaryFlags.push(
      `price is ${formatMoney(pricing.increaseToReachTargetOrder, orderCurrency)} below target quote`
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
  if (pricing.withinApprovedTolerance) {
    secondaryFlags.push("commercial pricing passes within approved tolerance");
  }
  const secondaryNote =
    secondaryFlags.length > 0 ? ` Notes: ${secondaryFlags.join("; ")}.` : "";

  switch (primaryDecision) {
    case "ACCEPT":
      executiveRecommendation = pricing.withinApprovedTolerance
        ? `Accept within approved tolerance. Actual margin (${formatPct(pricing.actualMarginPct, 4)}) meets the ${formatPct(pricing.effectiveThresholdPct, 2)} threshold (target ${formatPct(pricing.targetMarginPct, 2)}; concession ${formatMoney(pricing.orderConcessionBase, baseCurrency)}). Production (${formatDisplayDate(schedule.feasibleCargoReadyDate)}) and working capital pass.`
        : `Accept the order. Commercial margin (${formatPct(pricing.actualMarginPct, 4)}), production capacity (${formatDisplayDate(schedule.feasibleCargoReadyDate)}), and working capital (peak ${formatMoney(cashFlow.peakCashRequirementBase, baseCurrency)}) all meet company thresholds.`;
      break;
    case "REPRICE":
      executiveRecommendation = `Do not accept at current offer. Preferred counteroffer is ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)} (+${formatMoney(pricing.increaseToReachTargetOrder, orderCurrency)} to reach ${formatPct(pricing.targetMarginPct, 2)} target; minimum +${formatMoney(pricing.increaseRequiredForApprovalOrder, orderCurrency)} required for approval).${secondaryNote}`;
      break;
    case "CHANGE_DATE":
      executiveRecommendation = `Request a revised cargo-ready date of ${formatDisplayDate(schedule.feasibleCargoReadyDate)} or later (${Math.max(1, schedule.delayDays ?? 0)} days beyond requested date) due to ${isMaterialBindingDelay ? `material procurement (${schedule.bindingMaterialName})` : schedule.bottleneckResourceName ?? "capacity constraints"}.${secondaryNote}`;
      break;
    case "CHANGE_TERMS":
      executiveRecommendation = `Renegotiate payment terms before accepting. Peak cash deficit of ${formatMoney(cashFlow.peakCashRequirementBase, baseCurrency)} creates a ${formatMoney(cashFlow.fundingGapBase, baseCurrency)} funding gap against uncommitted working capital.${secondaryNote}`;
      break;
    case "NEED_INPUT":
      executiveRecommendation = `Cannot finalize decision until missing data is resolved (${allMissing.length} issue${allMissing.length === 1 ? "" : "s"}).${
        pricing.minimumSafeOrderValueOrder
          ? ` Preliminary minimum price for target margin: ${formatMoney(pricing.minimumSafeOrderValueOrder, orderCurrency)}.`
          : ""
      }`;
      break;
  }

  const keyAssumptions: string[] = [
    `Base currency: ${baseCurrency}; Order currency: ${orderCurrency}${pricing.fxRateOrderToBase ? ` (1 ${orderCurrency} = ${pricing.fxRateOrderToBase} ${baseCurrency})` : ""}.`,
    `Margin policy: target ${formatPct(pricing.targetMarginPct, 2)}, tolerance ${formatPct(pricing.policySnapshot.marginTolerance, 2)} (effective threshold ${formatPct(pricing.effectiveThresholdPct, 2)}), floor ${formatPct(pricing.policySnapshot.companyFloorMargin, 2)}, max order concession ${pricing.policySnapshot.maxOrderConcessionBase ? formatMoney(pricing.policySnapshot.maxOrderConcessionBase, baseCurrency) : "Uncapped"}.`,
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
