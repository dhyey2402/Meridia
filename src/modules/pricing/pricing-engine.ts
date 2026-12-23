import Decimal from "decimal.js";
import {
  ceilToCurrencyPrecision,
  type CurrencyCode,
  roundMoney,
} from "@/lib/currency/decimal";
import type {
  AppliedRateSnapshot,
  EvaluationPipelineInput,
  LineCostResolution,
  LinePricingResult,
  MarginOutcome,
  PricingEngineOutput,
  PricingPolicySnapshot,
} from "@/modules/decisions/types";
import { resolveLineManufacturingCost } from "@/modules/historical-costs/cost-engine";
import { evaluateFreightExpenses } from "@/modules/freight/freight-engine";
import {
  resolveExchangeRate,
  toAppliedRateSnapshot,
} from "@/modules/pricing/currency-engine";

/**
 * Pure Function 1: Validates target margin and computes minimum safe selling price:
 *   Minimum Safe Selling Price = Total Exporter-Borne Cost / (1 - Target Margin)
 */
export function calculateMinimumSafeQuote(
  exporterCost: Decimal,
  targetMargin: Decimal,
  currency: CurrencyCode
): { exact: Decimal; rounded: Decimal } {
  if (exporterCost.lt(0) || !exporterCost.isFinite()) {
    throw new Error("Exporter cost must be non-negative and finite");
  }
  if (targetMargin.lt(0) || targetMargin.gte(1) || !targetMargin.isFinite()) {
    throw new Error("Target margin must be >= 0 and < 1 (100%)");
  }
  const exact = exporterCost.div(new Decimal(1).minus(targetMargin));
  const rounded = ceilToCurrencyPrecision(exact, currency);
  return { exact, rounded };
}

/**
 * Pure Function 2: Calculates profitability at buyer's offered price:
 *   Margin = (Selling Price - Cost) / Selling Price
 */
export function calculateOfferProfitability(
  offeredSellingPrice: Decimal,
  exporterCost: Decimal
): { profit: Decimal; actualMargin: Decimal } {
  if (offeredSellingPrice.lte(0) || !offeredSellingPrice.isFinite()) {
    throw new Error("Buyer offered selling price must be positive and finite");
  }
  if (exporterCost.lt(0) || !exporterCost.isFinite()) {
    throw new Error("Exporter cost must be non-negative and finite");
  }
  const profit = offeredSellingPrice.minus(exporterCost);
  const actualMargin = profit.div(offeredSellingPrice);
  return { profit, actualMargin };
}

/**
 * Pure Function 3: Determines required price adjustment vs minimum safe quote.
 */
export function calculateRequiredPriceAdjustment(
  minimumSafePrice: Decimal,
  offeredPrice: Decimal
): {
  increaseAmount: Decimal;
  increasePct: Decimal;
  isBelowMinimum: boolean;
} {
  const increaseAmount = minimumSafePrice.minus(offeredPrice);
  const increasePct = offeredPrice.gt(0)
    ? increaseAmount.div(offeredPrice)
    : new Decimal(0);
  return {
    increaseAmount,
    increasePct,
    isBelowMinimum: increaseAmount.gt(0),
  };
}

/**
 * Pure Function 4: Allocates shared order-level costs across lines proportionally by base cost share
 * (or quantity if costs are zero), preserving the exact total allocated amount.
 */
export function allocateSharedOrderCost(
  totalSharedCost: Decimal,
  weights: Decimal[],
  currency: CurrencyCode
): Decimal[] {
  if (weights.length === 0) return [];
  if (totalSharedCost.eq(0)) return weights.map(() => new Decimal(0));

  const sumWeights = weights.reduce((acc, w) => acc.plus(w), new Decimal(0));
  const allocations: Decimal[] = [];
  let runningAllocated = new Decimal(0);

  for (let i = 0; i < weights.length; i++) {
    if (i === weights.length - 1) {
      allocations.push(totalSharedCost.minus(runningAllocated));
    } else {
      const ratio = sumWeights.gt(0)
        ? weights[i]!.div(sumWeights)
        : new Decimal(1).div(weights.length);
      const part = roundMoney(totalSharedCost.mul(ratio), currency);
      allocations.push(part);
      runningAllocated = runningAllocated.plus(part);
    }
  }
  return allocations;
}

export function validatePricingPolicy(input: EvaluationPipelineInput): PricingPolicySnapshot {
  const floor = new Decimal(input.rules.minAcceptableMargin ?? "0");
  const effectiveTarget = new Decimal(
    input.targetMarginOverride ?? input.rules.defaultTargetMargin
  );
  const tolerance = new Decimal(input.rules.marginTolerance ?? "0");
  const capStr = input.rules.maxOrderConcessionBase;
  const maxCap =
    capStr !== null && capStr !== undefined && capStr !== ""
      ? new Decimal(capStr)
      : null;

  let policyError: string | undefined;

  if (!floor.isFinite() || floor.lt(0) || floor.gte(1)) {
    policyError = "Company floor margin must be between 0% inclusive and 100% exclusive.";
  } else if (!effectiveTarget.isFinite() || effectiveTarget.lt(0) || effectiveTarget.gte(1)) {
    policyError = "Effective target margin must be between 0% inclusive and 100% exclusive.";
  } else if (effectiveTarget.lt(floor)) {
    policyError = `Effective target margin (${effectiveTarget.mul(100).toFixed(2)}%) cannot be lower than the company floor margin (${floor.mul(100).toFixed(2)}%).`;
  } else if (!tolerance.isFinite() || tolerance.lt(0) || tolerance.gt(1)) {
    policyError = "Margin tolerance must be between 0 and 100 percentage points.";
  } else if (maxCap !== null && (!maxCap.isFinite() || maxCap.lt(0))) {
    policyError = "Maximum order concession cap must be non-negative.";
  }

  const effectiveThreshold = Decimal.max(
    floor,
    effectiveTarget.minus(tolerance)
  );

  return {
    effectiveTargetMargin: effectiveTarget.toFixed(4),
    companyFloorMargin: floor.toFixed(4),
    marginTolerance: tolerance.toFixed(4),
    effectiveThresholdMargin: effectiveThreshold.toFixed(4),
    maxOrderConcessionBase: maxCap !== null ? maxCap.toFixed(2) : null,
    policyValid: !policyError,
    policyError,
  };
}

/**
 * Complete Pricing Engine orchestration for single-line and multi-line RFQs.
 */
export function runPricingEngine(input: EvaluationPipelineInput): {
  pricing: PricingEngineOutput;
  appliedRates: AppliedRateSnapshot[];
  freightResult: ReturnType<typeof evaluateFreightExpenses>;
} {
  const baseCurrency = input.rules.baseCurrency;
  const orderCurrency = input.orderCurrency;
  const policySnapshot = validatePricingPolicy(input);
  const effectiveTarget = new Decimal(policySnapshot.effectiveTargetMargin);
  const floor = new Decimal(policySnapshot.companyFloorMargin);
  const effectiveThreshold = new Decimal(policySnapshot.effectiveThresholdMargin);
  const maxCapBase =
    policySnapshot.maxOrderConcessionBase !== null
      ? new Decimal(policySnapshot.maxOrderConcessionBase)
      : null;

  const missingItems: string[] = [];
  const warnings: string[] = [];
  const appliedRates: AppliedRateSnapshot[] = [];

  if (!policySnapshot.policyValid && policySnapshot.policyError) {
    missingItems.push(policySnapshot.policyError);
  }

  if (input.lineItems.length === 0) {
    missingItems.push("At least one product line item is required for pricing.");
  }

  if (!policySnapshot.policyValid || input.lineItems.length === 0) {
    return {
      pricing: {
        status: "MISSING",
        marginOutcome: policySnapshot.policyValid ? "MISSING" : "INVALID_POLICY",
        policySnapshot,
        targetMarginPct: effectiveTarget.toFixed(4),
        effectiveThresholdPct: effectiveThreshold.toFixed(4),
        orderCurrency,
        baseCurrency,
        fxRateOrderToBase: null,
        totalManufacturingCostBase: null,
        totalFixedOrderExpensesBase: "0.00",
        totalExporterFreightBase: "0.00",
        totalBuyerPaidFreightBase: "0.00",
        totalExporterCostBase: null,
        minimumSafeOrderValueBase: null,
        minimumSafeOrderValueOrder: null,
        offeredOrderValueBase: null,
        offeredOrderValueOrder: null,
        estimatedProfitBase: null,
        actualMarginPct: null,
        orderConcessionOrder: null,
        orderConcessionBase: null,
        increaseRequiredForApprovalOrder: null,
        increaseRequiredForApprovalBase: null,
        increaseToReachTargetOrder: null,
        increaseToReachTargetBase: null,
        requiredIncreaseBase: null,
        requiredIncreaseOrder: null,
        requiredIncreasePct: null,
        withinApprovedTolerance: false,
        lineResults: [],
        costResolutions: [],
        missingItems,
        warnings,
      },
      appliedRates,
      freightResult: {
        status: "PASS",
        exporterTotalFreightBase: new Decimal(0),
        buyerPaidTotalFreightBase: new Decimal(0),
        expenses: [],
        missingItems: [],
        warnings: [],
        appliedRates: [],
      },
    };
  }

  // FX rate between Order Currency and Base Currency effective as of evaluationReferenceDate
  const fxOrderToBase = resolveExchangeRate(
    orderCurrency,
    baseCurrency,
    input.exchangeRates,
    input.evaluationReferenceDate,
    input.rules.fxStalenessDays
  );

  if (!fxOrderToBase.found || !fxOrderToBase.rate) {
    missingItems.push(
      `Missing exchange rate for ${orderCurrency} -> ${baseCurrency} effective on or before ${input.evaluationReferenceDate}. Configure rate in Company Settings.`
    );
  } else {
    if (orderCurrency !== baseCurrency) {
      const snap = toAppliedRateSnapshot(fxOrderToBase);
      if (snap) appliedRates.push(snap);
    }
    if (fxOrderToBase.isStale) {
      warnings.push(
        `Exchange rate ${fxOrderToBase.pair} (${fxOrderToBase.effectiveDate}) is ${fxOrderToBase.ageDays} days old (threshold: ${input.rules.fxStalenessDays} days).`
      );
    }
    if (fxOrderToBase.skippedFutureCount > 0) {
      warnings.push(
        `Ignored ${fxOrderToBase.skippedFutureCount} future exchange rate record(s) dated after ${input.evaluationReferenceDate}.`
      );
    }
  }

  const totalOrderQty = input.lineItems.reduce(
    (acc, l) => acc.plus(new Decimal(l.quantity)),
    new Decimal(0)
  );
  if (totalOrderQty.lte(0)) {
    throw new Error("Order quantity must be positive.");
  }

  // Resolve freight expenses
  const freightResult = evaluateFreightExpenses(
    input.freight,
    totalOrderQty,
    baseCurrency,
    input.exchangeRates,
    input.evaluationReferenceDate,
    input.rules.fxStalenessDays
  );
  appliedRates.push(...freightResult.appliedRates);
  warnings.push(...freightResult.warnings);
  if (freightResult.status === "MISSING") {
    missingItems.push(...freightResult.missingItems);
  }

  // Resolve line-level manufacturing costs
  const resolvedLines = input.lineItems.map((line) => {
    const res = resolveLineManufacturingCost(
      line,
      baseCurrency,
      input.exchangeRates,
      input.evaluationReferenceDate,
      input.rules.costStalenessDays,
      input.rules.fxStalenessDays
    );
    appliedRates.push(...res.appliedRates);
    warnings.push(...res.warnings);
    if (res.status === "MISSING" && res.missingReason) {
      missingItems.push(res.missingReason);
    }
    if (res.isStale && res.stalenessNote) {
      warnings.push(`${line.productName}: ${res.stalenessNote}`);
    }
    return { line, res };
  });

  const anyMissingCost = resolvedLines.some((r) => r.res.status === "MISSING");
  const totalFixedOrderExpensesBase = input.lineItems.reduce((acc, l) => {
    const val = new Decimal(l.fixedOrderExpense || 0);
    if (val.lt(0)) throw new Error("Fixed order expense cannot be negative");
    return acc.plus(val);
  }, new Decimal(0));

  const exporterFreightBase = freightResult.exporterTotalFreightBase ?? new Decimal(0);
  const buyerFreightBase = freightResult.buyerPaidTotalFreightBase ?? new Decimal(0);

  if (anyMissingCost || freightResult.status === "MISSING" || !fxOrderToBase.rate) {
    const costResolutions: LineCostResolution[] = resolvedLines.map(({ line, res }) => {
      const qty = new Decimal(line.quantity);
      const lineMfgTotal = res.unitManufacturingCostBase
        ? res.unitManufacturingCostBase.mul(qty).plus(res.perOrderBatchCostBase)
        : null;
      return {
        lineItemId: line.id,
        lineNumber: line.lineNumber,
        productSku: line.productSku,
        productName: line.productName,
        status: res.status,
        methodUsed: res.methodUsed,
        sourceRecordIds: res.sourceRecordIds,
        unitManufacturingCostBase: res.unitManufacturingCostBase?.toFixed(4) ?? null,
        unitCashManufacturingCostBase:
          res.unitCashManufacturingCostBase?.toFixed(4) ?? null,
        perOrderFixedCostBase: new Decimal(line.fixedOrderExpense || 0).toFixed(2),
        allocatedSharedExpenseBase: "0.00",
        exporterFreightAllocatedBase: "0.00",
        totalExporterCostBase: lineMfgTotal?.toFixed(2) ?? null,
        unitExporterCostBase:
          lineMfgTotal !== null ? lineMfgTotal.div(qty).toFixed(4) : null,
        isStale: res.isStale,
        stalenessNote: res.stalenessNote,
        missingReason: res.missingReason,
        componentBreakdownBase: res.componentBreakdownBase.map((c) => ({
          category: c.category,
          amountBase: c.amountBase.toFixed(2),
          isCashOutflow: c.isCashOutflow,
        })),
      };
    });

    return {
      pricing: {
        status: "MISSING",
        marginOutcome: "MISSING",
        policySnapshot,
        targetMarginPct: effectiveTarget.toFixed(4),
        effectiveThresholdPct: effectiveThreshold.toFixed(4),
        orderCurrency,
        baseCurrency,
        fxRateOrderToBase: fxOrderToBase.rate?.toFixed(6) ?? null,
        totalManufacturingCostBase: null,
        totalFixedOrderExpensesBase: totalFixedOrderExpensesBase.toFixed(2),
        totalExporterFreightBase: exporterFreightBase.toFixed(2),
        totalBuyerPaidFreightBase: buyerFreightBase.toFixed(2),
        totalExporterCostBase: null,
        minimumSafeOrderValueBase: null,
        minimumSafeOrderValueOrder: null,
        offeredOrderValueBase: null,
        offeredOrderValueOrder: null,
        estimatedProfitBase: null,
        actualMarginPct: null,
        orderConcessionOrder: null,
        orderConcessionBase: null,
        increaseRequiredForApprovalOrder: null,
        increaseRequiredForApprovalBase: null,
        increaseToReachTargetOrder: null,
        increaseToReachTargetBase: null,
        requiredIncreaseBase: null,
        requiredIncreaseOrder: null,
        requiredIncreasePct: null,
        withinApprovedTolerance: false,
        lineResults: [],
        costResolutions,
        missingItems,
        warnings,
      },
      appliedRates,
      freightResult,
    };
  }

  // Allocate exporter-borne freight proportionally across lines by manufacturing cost weight
  const mfgCostsPerLine = resolvedLines.map(({ line, res }) =>
    res.unitManufacturingCostBase!
      .mul(new Decimal(line.quantity))
      .plus(res.perOrderBatchCostBase)
      .plus(new Decimal(line.fixedOrderExpense || 0))
  );
  const freightAllocations = allocateSharedOrderCost(
    exporterFreightBase,
    mfgCostsPerLine,
    baseCurrency
  );

  let totalMfgCostBase = new Decimal(0);
  let totalExporterCostBase = new Decimal(0);
  let strictTargetSumOrder = new Decimal(0);

  let allOffersProvided = true;
  let totalOfferedOrderBase = new Decimal(0);
  let totalOfferedOrderCurrency = new Decimal(0);

  const costResolutions: LineCostResolution[] = [];
  const lineResults: LinePricingResult[] = [];

  for (let i = 0; i < resolvedLines.length; i++) {
    const { line, res } = resolvedLines[i]!;
    const qty = new Decimal(line.quantity);
    const lineMfg = res.unitManufacturingCostBase!
      .mul(qty)
      .plus(res.perOrderBatchCostBase);
    const lineFixed = new Decimal(line.fixedOrderExpense || 0);
    const lineFreight = freightAllocations[i] ?? new Decimal(0);
    const lineTotalCostBase = lineMfg.plus(lineFixed).plus(lineFreight);
    const lineUnitCostBase = lineTotalCostBase.div(qty);

    totalMfgCostBase = totalMfgCostBase.plus(lineMfg);
    totalExporterCostBase = totalExporterCostBase.plus(lineTotalCostBase);

    const unitCostOrder = lineUnitCostBase.div(fxOrderToBase.rate!);
    const unitQuoteOrder = calculateMinimumSafeQuote(
      unitCostOrder,
      effectiveTarget,
      orderCurrency
    );
    const unitQuoteBase = calculateMinimumSafeQuote(
      lineUnitCostBase,
      effectiveTarget,
      baseCurrency
    );

    const lineStrictTargetTotalOrder = unitQuoteOrder.rounded.mul(qty);
    strictTargetSumOrder = strictTargetSumOrder.plus(lineStrictTargetTotalOrder);

    let offeredUnitOrder: Decimal | null = null;
    let offeredTotalOrder: Decimal | null = null;
    let offeredTotalBase: Decimal | null = null;
    let lineProfitBase: Decimal | null = null;
    let lineMargin: Decimal | null = null;
    let lineIncreaseOrder: Decimal | null = null;
    let lineIncreasePct: Decimal | null = null;

    if (
      line.buyerOfferedPrice !== null &&
      line.buyerOfferedPrice !== undefined &&
      line.buyerOfferedPrice !== ""
    ) {
      offeredUnitOrder = new Decimal(line.buyerOfferedPrice);
      if (offeredUnitOrder.lte(0) || !offeredUnitOrder.isFinite()) {
        throw new Error(`Invalid offered price for ${line.productName}`);
      }
      offeredTotalOrder = offeredUnitOrder.mul(qty);
      offeredTotalBase = offeredTotalOrder.mul(fxOrderToBase.rate!);

      totalOfferedOrderCurrency = totalOfferedOrderCurrency.plus(offeredTotalOrder);
      totalOfferedOrderBase = totalOfferedOrderBase.plus(offeredTotalBase);

      const prof = calculateOfferProfitability(offeredTotalBase, lineTotalCostBase);
      lineProfitBase = prof.profit;
      lineMargin = prof.actualMargin;

      const adj = calculateRequiredPriceAdjustment(
        unitQuoteOrder.rounded,
        offeredUnitOrder
      );
      lineIncreaseOrder = Decimal.max(new Decimal(0), adj.increaseAmount);
      lineIncreasePct = offeredUnitOrder.gt(0)
        ? lineIncreaseOrder.div(offeredUnitOrder)
        : new Decimal(0);
    } else {
      allOffersProvided = false;
    }

    costResolutions.push({
      lineItemId: line.id,
      lineNumber: line.lineNumber,
      productSku: line.productSku,
      productName: line.productName,
      status: res.status,
      methodUsed: res.methodUsed,
      sourceRecordIds: res.sourceRecordIds,
      unitManufacturingCostBase: res.unitManufacturingCostBase!.toFixed(4),
      unitCashManufacturingCostBase: res.unitCashManufacturingCostBase!.toFixed(4),
      perOrderFixedCostBase: lineFixed.toFixed(2),
      allocatedSharedExpenseBase: "0.00",
      exporterFreightAllocatedBase: lineFreight.toFixed(2),
      totalExporterCostBase: lineTotalCostBase.toFixed(2),
      unitExporterCostBase: lineUnitCostBase.toFixed(4),
      isStale: res.isStale,
      stalenessNote: res.stalenessNote,
      componentBreakdownBase: res.componentBreakdownBase.map((c) => ({
        category: c.category,
        amountBase: c.amountBase.toFixed(2),
        isCashOutflow: c.isCashOutflow,
      })),
    });

    lineResults.push({
      lineItemId: line.id,
      lineNumber: line.lineNumber,
      productName: line.productName,
      quantity: qty.toString(),
      unit: line.unit,
      unitExporterCostBase: lineUnitCostBase.toFixed(4),
      totalExporterCostBase: lineTotalCostBase.toFixed(2),
      minimumSafeUnitPriceBase: unitQuoteBase.rounded.toFixed(2),
      minimumSafeUnitPriceOrder: unitQuoteOrder.rounded.toFixed(2),
      minimumSafeTotalOrder: roundMoney(lineStrictTargetTotalOrder, orderCurrency).toFixed(2),
      buyerOfferedUnitPriceOrder: offeredUnitOrder?.toString() ?? null,
      buyerOfferedTotalOrder: offeredTotalOrder
        ? roundMoney(offeredTotalOrder, orderCurrency).toFixed(2)
        : null,
      buyerOfferedTotalBase: offeredTotalBase
        ? roundMoney(offeredTotalBase, baseCurrency).toFixed(2)
        : null,
      estimatedProfitBase: lineProfitBase?.toFixed(2) ?? null,
      actualMarginPct: lineMargin?.toFixed(6) ?? null,
      requiredPriceIncreaseOrder: lineIncreaseOrder?.toFixed(2) ?? null,
      requiredPriceIncreasePct: lineIncreasePct?.toFixed(6) ?? null,
    });
  }

  // Strict target quote in order and base currency
  const strictTargetTotalOrderRounded = ceilToCurrencyPrecision(
    strictTargetSumOrder,
    orderCurrency
  );
  const strictTargetTotalBaseRounded = ceilToCurrencyPrecision(
    strictTargetSumOrder.mul(fxOrderToBase.rate!),
    baseCurrency
  );

  // Aggregate profitability MUST use revenue & cost totals, never average line percentages
  if (!allOffersProvided) {
    missingItems.push(
      "Buyer offered price is missing for one or more line items. Minimum price for target margin has been calculated."
    );
    return {
      pricing: {
        status: "MISSING",
        marginOutcome: "MISSING",
        policySnapshot,
        targetMarginPct: effectiveTarget.toFixed(4),
        effectiveThresholdPct: effectiveThreshold.toFixed(4),
        orderCurrency,
        baseCurrency,
        fxRateOrderToBase: fxOrderToBase.rate.toFixed(6),
        totalManufacturingCostBase: totalMfgCostBase.toFixed(2),
        totalFixedOrderExpensesBase: totalFixedOrderExpensesBase.toFixed(2),
        totalExporterFreightBase: exporterFreightBase.toFixed(2),
        totalBuyerPaidFreightBase: buyerFreightBase.toFixed(2),
        totalExporterCostBase: totalExporterCostBase.toFixed(2),
        minimumSafeOrderValueBase: strictTargetTotalBaseRounded.toFixed(2),
        minimumSafeOrderValueOrder: strictTargetTotalOrderRounded.toFixed(2),
        offeredOrderValueBase: null,
        offeredOrderValueOrder: null,
        estimatedProfitBase: null,
        actualMarginPct: null,
        orderConcessionOrder: null,
        orderConcessionBase: null,
        increaseRequiredForApprovalOrder: null,
        increaseRequiredForApprovalBase: null,
        increaseToReachTargetOrder: null,
        increaseToReachTargetBase: null,
        requiredIncreaseBase: null,
        requiredIncreaseOrder: null,
        requiredIncreasePct: null,
        withinApprovedTolerance: false,
        lineResults,
        costResolutions,
        missingItems,
        warnings,
      },
      appliedRates,
      freightResult,
    };
  }

  const aggProfit = calculateOfferProfitability(
    totalOfferedOrderBase,
    totalExporterCostBase
  );

  // Full-precision threshold checks: compare (revenue - cost) vs revenue * threshold (NO epsilon!)
  const atOrAboveTarget = aggProfit.profit.gte(
    totalOfferedOrderBase.mul(effectiveTarget)
  );
  const atOrAboveThreshold = aggProfit.profit.gte(
    totalOfferedOrderBase.mul(effectiveThreshold)
  );
  const atOrAboveFloor = aggProfit.profit.gte(
    totalOfferedOrderBase.mul(floor)
  );

  // Order concession against target quote: max(0, sum(strict target unit quotes * qty) - unrounded offered revenue)
  const orderConcessionOrder = Decimal.max(
    new Decimal(0),
    strictTargetSumOrder.minus(totalOfferedOrderCurrency)
  );
  // Convert total concession once to base currency using snapshot FX rate
  const orderConcessionBase = orderConcessionOrder.mul(fxOrderToBase.rate!);

  // Cap check: null = no cap, 0 = disables below-target exceptions, >0 = concessionBase <= maxCapBase
  const capPasses =
    maxCapBase === null
      ? true
      : maxCapBase.eq(0)
      ? false
      : orderConcessionBase.lte(maxCapBase);

  const increaseToTargetOrder = Decimal.max(
    new Decimal(0),
    strictTargetSumOrder.minus(totalOfferedOrderCurrency)
  );
  const increaseToTargetBase = increaseToTargetOrder.mul(fxOrderToBase.rate!);

  let marginOutcome: MarginOutcome;
  let status: "PASS" | "FAIL";
  let withinApprovedTolerance = false;
  let increaseForApprovalOrder = new Decimal(0);

  if (atOrAboveTarget) {
    marginOutcome = "PASS_AT_TARGET";
    status = "PASS";
  } else if (atOrAboveThreshold && capPasses) {
    marginOutcome = "PASS_WITH_TOLERANCE";
    status = "PASS";
    withinApprovedTolerance = true;
  } else {
    status = "FAIL";
    if (!atOrAboveFloor) {
      marginOutcome = "FAIL_HARD_FLOOR";
    } else if (!atOrAboveThreshold) {
      marginOutcome = "FAIL_MARGIN_SHORTFALL";
    } else {
      marginOutcome = "FAIL_CONCESSION_CAP";
    }

    // Minimum total order revenue needed for approval (satisfies BOTH threshold and cap)
    const totalCostOrder = totalExporterCostBase.div(fxOrderToBase.rate!);
    const minRevForThresholdOrder = calculateMinimumSafeQuote(
      totalCostOrder,
      effectiveThreshold,
      orderCurrency
    ).rounded;

    let minRevForCapOrder = new Decimal(0);
    if (maxCapBase !== null) {
      if (maxCapBase.eq(0)) {
        minRevForCapOrder = strictTargetSumOrder;
      } else {
        const maxCapOrder = maxCapBase.div(fxOrderToBase.rate!);
        minRevForCapOrder = ceilToCurrencyPrecision(
          Decimal.max(new Decimal(0), strictTargetSumOrder.minus(maxCapOrder)),
          orderCurrency
        );
      }
    }

    const requiredRevenueForApprovalOrder = Decimal.max(
      minRevForThresholdOrder,
      minRevForCapOrder
    );
    increaseForApprovalOrder = Decimal.max(
      new Decimal(0),
      requiredRevenueForApprovalOrder.minus(totalOfferedOrderCurrency)
    );
  }

  const increaseForApprovalBase = increaseForApprovalOrder.mul(fxOrderToBase.rate!);

  const requiredIncreasePct = totalOfferedOrderCurrency.gt(0)
    ? increaseToTargetOrder.div(totalOfferedOrderCurrency)
    : new Decimal(0);

  return {
    pricing: {
      status,
      marginOutcome,
      policySnapshot,
      targetMarginPct: effectiveTarget.toFixed(4),
      effectiveThresholdPct: effectiveThreshold.toFixed(4),
      orderCurrency,
      baseCurrency,
      fxRateOrderToBase: fxOrderToBase.rate.toFixed(6),
      totalManufacturingCostBase: totalMfgCostBase.toFixed(2),
      totalFixedOrderExpensesBase: totalFixedOrderExpensesBase.toFixed(2),
      totalExporterFreightBase: exporterFreightBase.toFixed(2),
      totalBuyerPaidFreightBase: buyerFreightBase.toFixed(2),
      totalExporterCostBase: totalExporterCostBase.toFixed(2),
      minimumSafeOrderValueBase: strictTargetTotalBaseRounded.toFixed(2),
      minimumSafeOrderValueOrder: strictTargetTotalOrderRounded.toFixed(2),
      offeredOrderValueBase: roundMoney(totalOfferedOrderBase, baseCurrency).toFixed(2),
      offeredOrderValueOrder: roundMoney(
        totalOfferedOrderCurrency,
        orderCurrency
      ).toFixed(2),
      estimatedProfitBase: roundMoney(aggProfit.profit, baseCurrency).toFixed(2),
      actualMarginPct: aggProfit.actualMargin.toFixed(6),
      orderConcessionOrder: roundMoney(orderConcessionOrder, orderCurrency).toFixed(2),
      orderConcessionBase: roundMoney(orderConcessionBase, baseCurrency).toFixed(2),
      increaseRequiredForApprovalOrder: ceilToCurrencyPrecision(
        increaseForApprovalOrder,
        orderCurrency
      ).toFixed(2),
      increaseRequiredForApprovalBase: ceilToCurrencyPrecision(
        increaseForApprovalBase,
        baseCurrency
      ).toFixed(2),
      increaseToReachTargetOrder: ceilToCurrencyPrecision(
        increaseToTargetOrder,
        orderCurrency
      ).toFixed(2),
      increaseToReachTargetBase: ceilToCurrencyPrecision(
        increaseToTargetBase,
        baseCurrency
      ).toFixed(2),
      // Keep backward-compatible fields representing gap to target quote
      requiredIncreaseBase:
        status === "PASS"
          ? "0.00"
          : ceilToCurrencyPrecision(increaseToTargetBase, baseCurrency).toFixed(2),
      requiredIncreaseOrder:
        status === "PASS"
          ? "0.00"
          : ceilToCurrencyPrecision(increaseToTargetOrder, orderCurrency).toFixed(2),
      requiredIncreasePct: status === "PASS" ? "0.000000" : requiredIncreasePct.toFixed(6),
      withinApprovedTolerance,
      lineResults,
      costResolutions,
      missingItems,
      warnings,
    },
    appliedRates,
    freightResult,
  };
}
