import Decimal from "decimal.js";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type {
  DecisionReasonOutput,
  DecisionType,
  FullEvaluationResult,
} from "@/modules/decisions/types";

export interface PresentedEvaluationSummary {
  headline: string;
  primaryActionLabel: string;
  primaryActionTarget: "SCENARIOS" | "EDIT_RFQ" | "TERMS" | "PRODUCTION" | "SUMMARY";
  whyText: string;
  blockingReasons: DecisionReasonOutput[];
  impactNote: string;
  profitCard: {
    offeredValueText: string;
    offeredPerUnitText: string | null;
    exporterCostText: string;
    exporterCostPerUnitText: string | null;
    estimatedProfitText: string;
    actualMarginText: string;
    targetMarginText: string;
    thresholdMarginText: string;
    marginGapPpText: string;
    targetQuoteText: string;
    targetQuotePerUnitText: string | null;
    increaseToTargetText: string | null;
    increaseToTargetPerUnitText: string | null;
    increaseForApprovalText: string | null;
    withinTolerance: boolean;
    concessionBaseText: string | null;
    concessionCapText: string | null;
    arithmeticFormula: string | null;
    marginPasses: boolean;
    showOrderAndBaseBoth: boolean;
    baseCurrency: CurrencyCode;
    orderCurrency: CurrencyCode;
  };
  deliveryCard: {
    requestedDateText: string;
    feasibleDateText: string;
    varianceText: string;
    bottleneckText: string;
    isLate: boolean;
    isMissing: boolean;
  };
  cashCard: {
    peakCashText: string;
    peakDateText: string;
    uncommittedFundsText: string;
    fundingGapText: string;
    advanceSummaryText: string;
    hasGap: boolean;
    isMissing: boolean;
  };
}

/**
 * Single typed presentation mapper from authoritative server calculation output
 * into owner-readable decision copy used across both real evaluations and sample mode.
 */
export function buildEvaluationPresentation(args: {
  result: FullEvaluationResult;
  lineCount?: number;
}): PresentedEvaluationSummary {
  const { result } = args;
  const p = result.pricing;
  const s = result.schedule;
  const cf = result.cashFlow;
  const ordCur = p.orderCurrency;
  const baseCur = p.baseCurrency;
  const showBothCurrencies = ordCur !== baseCur;
  const singleLine = p.lineResults.length === 1 ? p.lineResults[0] : null;
  const unitLabel = singleLine ? singleLine.unit.toLowerCase().replace(/s$/, "") : "unit";

  // 1. Decision + concrete headline
  let headline = result.primaryDecision as string;
  let primaryActionLabel = "View calculations";
  let primaryActionTarget: PresentedEvaluationSummary["primaryActionTarget"] = "SUMMARY";

  switch (result.primaryDecision as DecisionType) {
    case "ACCEPT": {
      headline = p.withinApprovedTolerance
        ? "ACCEPT · Within approved margin tolerance"
        : "ACCEPT · Ready to quote on buyer terms";
      primaryActionLabel = "Review terms";
      primaryActionTarget = "TERMS";
      break;
    }
    case "REPRICE": {
      if (singleLine?.minimumSafeUnitPriceOrder) {
        headline = `REPRICE · Ask for ${formatMoney(singleLine.minimumSafeUnitPriceOrder, ordCur)} per ${unitLabel}`;
      } else if (p.minimumSafeOrderValueOrder) {
        headline = `REPRICE · Quote ${formatMoney(p.minimumSafeOrderValueOrder, ordCur)} for the order`;
      } else {
        headline = "REPRICE · Increase order price";
      }
      primaryActionLabel = "Compare counteroffer";
      primaryActionTarget = "SCENARIOS";
      break;
    }
    case "CHANGE_DATE": {
      headline = s.feasibleCargoReadyDate
        ? `CHANGE DATE · Request ${formatDisplayDate(s.feasibleCargoReadyDate)} cargo-ready`
        : "CHANGE DATE · Capacity unavailable in horizon";
      primaryActionLabel = s.feasibleCargoReadyDate
        ? "Compare revised date"
        : "Review production capacity";
      primaryActionTarget = s.feasibleCargoReadyDate ? "SCENARIOS" : "PRODUCTION";
      break;
    }
    case "CHANGE_TERMS": {
      headline = `CHANGE TERMS · Cover ${formatMoney(cf.fundingGapBase, baseCur)} funding gap`;
      primaryActionLabel = "Review payment options";
      primaryActionTarget = "SCENARIOS";
      break;
    }
    case "NEED_INPUT": {
      headline = "NEED INPUT · Complete missing information";
      primaryActionLabel = "Complete missing information";
      primaryActionTarget = "EDIT_RFQ";
      break;
    }
  }

  // 2. Why (1-2 plain sentences) + effect of proposed change
  const blockingReasons = result.reasons.filter((r) => r.severity === "BLOCKING");
  let whyText = result.executiveRecommendation;
  let impactNote = result.mainBottleneck;

  if (result.primaryDecision === "REPRICE" && p.offeredOrderValueOrder && p.estimatedProfitBase) {
    const offeredOrd = formatMoney(p.offeredOrderValueOrder, ordCur);
    const targetOrd = formatMoney(p.minimumSafeOrderValueOrder, ordCur);
    if (singleLine?.buyerOfferedUnitPriceOrder && singleLine.requiredPriceIncreaseOrder) {
      whyText = `The buyer offered ${formatMoney(singleLine.buyerOfferedUnitPriceOrder, ordCur)} per ${unitLabel} (${offeredOrd} total). At that price you earn ${formatMoney(p.estimatedProfitBase, baseCur)}, a ${formatPct(p.actualMarginPct, 2)} margin against your ${formatPct(p.targetMarginPct, 2)} target.`;
      impactNote =
        p.increaseRequiredForApprovalOrder &&
        new Decimal(p.increaseRequiredForApprovalOrder).lt(
          new Decimal(p.increaseToReachTargetOrder ?? p.increaseRequiredForApprovalOrder)
        )
          ? `Raising the order by ${formatMoney(p.increaseToReachTargetOrder, ordCur)} (+${formatMoney(singleLine.requiredPriceIncreaseOrder, ordCur)}/${unitLabel}) reaches ${targetOrd} and meets your ${formatPct(p.targetMarginPct, 2)} target (minimum +${formatMoney(p.increaseRequiredForApprovalOrder, ordCur)} needed for policy approval).`
          : `Raising the price by ${formatMoney(singleLine.requiredPriceIncreaseOrder, ordCur)} per ${unitLabel} brings the order to ${targetOrd} and meets your target.`;
    }
  } else if (result.primaryDecision === "ACCEPT") {
    whyText = p.withinApprovedTolerance
      ? `Actual margin of ${formatPct(p.actualMarginPct, 4)} is below your ${formatPct(p.targetMarginPct, 2)} target, but passes within your approved tolerance threshold (${formatPct(p.effectiveThresholdPct, 2)}). Schedule and cash flow pass.`
      : `Commercial margin (${formatPct(p.actualMarginPct, 2)}), factory schedule (${formatDisplayDate(s.feasibleCargoReadyDate)}), and working capital all meet your configured rules.`;
    impactNote = p.withinApprovedTolerance
      ? `Order concession against target quote is ${formatMoney(p.orderConcessionBase, baseCur)}${p.policySnapshot.maxOrderConcessionBase ? ` against a ${formatMoney(p.policySnapshot.maxOrderConcessionBase, baseCur)} cap` : ""}.`
      : "No commercial or schedule concessions are required to accept as offered.";
  } else if (result.primaryDecision === "CHANGE_DATE") {
    whyText = s.feasibleCargoReadyDate
      ? `Requested cargo-ready date ${formatDisplayDate(s.requestedCargoReadyDate)} cannot be met; earliest achievable dispatch date is ${formatDisplayDate(s.feasibleCargoReadyDate)} (${Math.max(1, s.delayDays ?? 1)} days late).`
      : `Required production hours (${s.totalRequiredHours} hrs) cannot fit inside your configured planning horizon.`;
    impactNote = result.mainBottleneck;
  } else if (result.primaryDecision === "CHANGE_TERMS") {
    whyText = `Peak cash deficit reaches ${formatMoney(cf.peakCashRequirementBase, baseCur)} on ${formatDisplayDate(cf.peakCashDate)}, leaving a ${formatMoney(cf.fundingGapBase, baseCur)} funding gap against your uncommitted working capital.`;
    impactNote =
      "Securing a larger advance before supplier payments or reducing credit exposure lowers peak cash requirement.";
  } else {
    whyText = `${blockingReasons.length || 1} required detail(s) must be supplied before Meridia can issue a final Accept or Reject decision.`;
    impactNote = blockingReasons[0]?.explanation ?? result.mainBottleneck;
  }

  // 3. Profit group
  const actualDec = p.actualMarginPct !== null ? new Decimal(p.actualMarginPct) : null;
  const targetDec = new Decimal(p.targetMarginPct);
  const gapPpText =
    actualDec !== null
      ? actualDec.gte(targetDec)
        ? `+${actualDec.minus(targetDec).toFixed(2)} pp above target`
        : `${targetDec.minus(actualDec).toFixed(2)} pp below target`
      : "Awaiting input";

  const highPrecisionMargin =
    actualDec !== null && p.withinApprovedTolerance
      ? formatPct(p.actualMarginPct, 4)
      : actualDec !== null
      ? formatPct(p.actualMarginPct, 2)
      : "Awaiting input";

  // Arithmetic explanation when offer & exporter cost exist
  let arithmeticFormula: string | null = null;
  if (p.offeredOrderValueBase && p.totalExporterCostBase && p.actualMarginPct !== null) {
    arithmeticFormula = `(${formatMoney(p.offeredOrderValueBase, baseCur)} − ${formatMoney(p.totalExporterCostBase, baseCur)}) ÷ ${formatMoney(p.offeredOrderValueBase, baseCur)} = ${formatPct(p.actualMarginPct, 2)}`;
  }

  const singleLineCostPerUnitBase = singleLine
    ? formatMoney(singleLine.unitExporterCostBase, baseCur)
    : null;
  const singleLineTargetIncPerUnit = singleLine?.requiredPriceIncreaseOrder
    ? formatMoney(singleLine.requiredPriceIncreaseOrder, ordCur)
    : null;

  const delayDays = s.delayDays ?? 0;
  const isDeliveryMissing = s.deadlineStatus === "MISSING";
  const varianceText = isDeliveryMissing
    ? "Awaiting input"
    : delayDays > 0
    ? `${delayDays} calendar day${delayDays === 1 ? "" : "s"} late`
    : delayDays === 0
    ? "Exact requested date"
    : `${Math.abs(delayDays)} calendar day${Math.abs(delayDays) === 1 ? "" : "s"} early`;

  const isCashMissing = cf.workingCapitalStatus === "MISSING" || cf.paymentTermsStatus === "MISSING";
  const hasGap = !isCashMissing && new Decimal(cf.fundingGapBase || 0).gt(0);

  return {
    headline,
    primaryActionLabel,
    primaryActionTarget,
    whyText,
    blockingReasons,
    impactNote,
    profitCard: {
      offeredValueText: p.offeredOrderValueOrder
        ? formatMoney(p.offeredOrderValueOrder, ordCur)
        : "Awaiting input",
      offeredPerUnitText: singleLine?.buyerOfferedUnitPriceOrder
        ? `${formatMoney(singleLine.buyerOfferedUnitPriceOrder, ordCur)} / ${unitLabel}`
        : null,
      exporterCostText: p.totalExporterCostBase
        ? formatMoney(p.totalExporterCostBase, baseCur)
        : "Awaiting input",
      exporterCostPerUnitText: singleLineCostPerUnitBase
        ? `${singleLineCostPerUnitBase} / ${unitLabel}`
        : null,
      estimatedProfitText: p.estimatedProfitBase
        ? formatMoney(p.estimatedProfitBase, baseCur)
        : "Awaiting input",
      actualMarginText: highPrecisionMargin,
      targetMarginText: formatPct(p.targetMarginPct, 2),
      thresholdMarginText: formatPct(p.effectiveThresholdPct, 2),
      marginGapPpText: gapPpText,
      targetQuoteText: p.minimumSafeOrderValueOrder
        ? formatMoney(p.minimumSafeOrderValueOrder, ordCur)
        : "Unavailable",
      targetQuotePerUnitText: singleLine?.minimumSafeUnitPriceOrder
        ? `${formatMoney(singleLine.minimumSafeUnitPriceOrder, ordCur)} / ${unitLabel}`
        : null,
      increaseToTargetText: p.increaseToReachTargetOrder
        ? formatMoney(p.increaseToReachTargetOrder, ordCur)
        : null,
      increaseToTargetPerUnitText: singleLineTargetIncPerUnit,
      increaseForApprovalText: p.increaseRequiredForApprovalOrder
        ? formatMoney(p.increaseRequiredForApprovalOrder, ordCur)
        : null,
      withinTolerance: p.withinApprovedTolerance,
      concessionBaseText:
        p.orderConcessionBase !== null ? formatMoney(p.orderConcessionBase, baseCur) : null,
      concessionCapText: p.policySnapshot.maxOrderConcessionBase
        ? formatMoney(p.policySnapshot.maxOrderConcessionBase, baseCur)
        : "Unset",
      arithmeticFormula,
      marginPasses: result.commercialStatus === "PASS",
      showOrderAndBaseBoth: showBothCurrencies,
      baseCurrency: baseCur,
      orderCurrency: ordCur,
    },
    deliveryCard: {
      requestedDateText: formatDisplayDate(s.requestedCargoReadyDate),
      feasibleDateText: s.feasibleCargoReadyDate
        ? formatDisplayDate(s.feasibleCargoReadyDate)
        : "Unavailable",
      varianceText,
      bottleneckText:
        s.delayDays !== null && s.delayDays > 0
          ? result.mainBottleneck
          : s.bottleneckResourceName
          ? `Lead resource: ${s.bottleneckResourceName} (${s.overallUtilizationPct}% window load)`
          : "All operations feasible",
      isLate: delayDays > 0,
      isMissing: isDeliveryMissing,
    },
    cashCard: {
      peakCashText: isCashMissing
        ? "Awaiting input"
        : formatMoney(cf.peakCashRequirementBase, baseCur),
      peakDateText: isCashMissing
        ? "Awaiting input"
        : cf.peakCashDate
        ? formatDisplayDate(cf.peakCashDate)
        : "No deficit expected",
      uncommittedFundsText: formatMoney(cf.availableUncommittedWcBase, baseCur),
      fundingGapText: isCashMissing
        ? "Awaiting input"
        : formatMoney(cf.fundingGapBase, baseCur),
      advanceSummaryText: isCashMissing
        ? "Awaiting payment schedule"
        : `${cf.advancePct}% advance (${formatMoney(cf.advanceAmountBase, baseCur)})`,
      hasGap,
      isMissing: isCashMissing,
    },
  };
}
