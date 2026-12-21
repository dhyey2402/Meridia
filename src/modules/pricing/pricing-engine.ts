import Decimal from "decimal.js";
import {
  ceilToCurrencyPrecision,
  type CurrencyCode,
  roundMoney,
} from "@/lib/currency/decimal";
import type {
  EvaluationPipelineInput,
  LineCostResolution,
  LinePricingResult,
  PricingEngineOutput,
} from "@/modules/decisions/types";
import { resolveLineManufacturingCost } from "@/modules/historical-costs/cost-engine";
import { evaluateFreightExpenses } from "@/modules/freight/freight-engine";
import { resolveExchangeRate } from "@/modules/pricing/currency-engine";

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
    isBelowMinimum: increaseAmount.gt(new Decimal("0.000001")),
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
      // Preserve exact sum on last line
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

/**
 * Complete Pricing Engine orchestration for single-line and multi-line RFQs.
 */
export function runPricingEngine(input: EvaluationPipelineInput): {
  pricing: PricingEngineOutput;
  appliedRates: Array<{
    pair: string;
    rate: string;
    effectiveDate: string;
    isInverse: boolean;
  }>;
  freightResult: ReturnType<typeof evaluateFreightExpenses>;
} {
  const baseCurrency = input.rules.baseCurrency;
  const orderCurrency = input.orderCurrency;
  const targetMargin = new Decimal(
    input.targetMarginOverride ?? input.rules.defaultTargetMargin
  );
  if (targetMargin.lt(0) || targetMargin.gte(1)) {
    throw new Error("Target margin must be between 0% inclusive and 100% exclusive.");
  }

  const missingItems: string[] = [];
  const warnings: string[] = [];
  const appliedRates: Array<{
    pair: string;
    rate: string;
    effectiveDate: string;
    isInverse: boolean;
  }> = [];

  if (input.lineItems.length === 0) {
    return {
      pricing: {
        status: "MISSING",
        targetMarginPct: targetMargin.toFixed(4),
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
        requiredIncreaseBase: null,
        requiredIncreaseOrder: null,
        requiredIncreasePct: null,
        lineResults: [],
        costResolutions: [],
        missingItems: ["At least one product line item is required for pricing."],
        warnings,
      },
      appliedRates,
      freightResult: {
        status: "PASS",
        exporterTotalFreightBase: new Decimal(0),
        buyerPaidTotalFreightBase: new Decimal(0),
        expenses: [],
        missingItems: [],
        appliedRates: [],
      },
    };
  }

  // FX rate between Order Currency and Base Currency
  const fxOrderToBase = resolveExchangeRate(
    orderCurrency,
    baseCurrency,
    input.exchangeRates,
    input.evaluationReferenceDate,
    input.rules.fxStalenessDays
  );

  if (!fxOrderToBase.found || !fxOrderToBase.rate) {
    missingItems.push(
      `Missing exchange rate for ${orderCurrency} -> ${baseCurrency}. Configure rate in Company Settings.`
    );
  } else {
    if (orderCurrency !== baseCurrency && fxOrderToBase.effectiveDate) {
      appliedRates.push({
        pair: fxOrderToBase.pair,
        rate: fxOrderToBase.rate.toFixed(6),
        effectiveDate: fxOrderToBase.effectiveDate,
        isInverse: fxOrderToBase.isInverse,
      });
    }
    if (fxOrderToBase.isStale) {
      warnings.push(
        `Exchange rate ${fxOrderToBase.pair} is ${fxOrderToBase.ageDays} days old (threshold: ${input.rules.fxStalenessDays} days).`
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
        targetMarginPct: targetMargin.toFixed(4),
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
        requiredIncreaseBase: null,
        requiredIncreaseOrder: null,
        requiredIncreasePct: null,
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
  let totalMinSafeOrderBase = new Decimal(0);
  let totalMinSafeOrderCurrency = new Decimal(0);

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

    // Minimum safe unit quote in Order Currency (and Base Currency)
    const unitCostOrder = lineUnitCostBase.div(fxOrderToBase.rate!);
    const unitQuoteOrder = calculateMinimumSafeQuote(
      unitCostOrder,
      targetMargin,
      orderCurrency
    );
    const unitQuoteBase = calculateMinimumSafeQuote(
      lineUnitCostBase,
      targetMargin,
      baseCurrency
    );

    const minTotalOrder = roundMoney(unitQuoteOrder.rounded.mul(qty), orderCurrency);
    const minTotalBase = roundMoney(
      minTotalOrder.mul(fxOrderToBase.rate!),
      baseCurrency
    );

    totalMinSafeOrderCurrency = totalMinSafeOrderCurrency.plus(minTotalOrder);
    totalMinSafeOrderBase = totalMinSafeOrderBase.plus(minTotalBase);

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
      lineIncreaseOrder = adj.increaseAmount;
      lineIncreasePct = adj.increasePct;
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
      minimumSafeTotalOrder: minTotalOrder.toFixed(2),
      buyerOfferedUnitPriceOrder: offeredUnitOrder?.toFixed(2) ?? null,
      buyerOfferedTotalOrder: offeredTotalOrder?.toFixed(2) ?? null,
      buyerOfferedTotalBase: offeredTotalBase?.toFixed(2) ?? null,
      estimatedProfitBase: lineProfitBase?.toFixed(2) ?? null,
      actualMarginPct: lineMargin?.toFixed(6) ?? null,
      requiredPriceIncreaseOrder: lineIncreaseOrder?.toFixed(2) ?? null,
      requiredPriceIncreasePct: lineIncreasePct?.toFixed(6) ?? null,
    });
  }

  // Aggregate profitability MUST use revenue & cost totals, never average line percentages
  if (!allOffersProvided) {
    missingItems.push(
      "Buyer offered price is missing for one or more line items. Minimum safe quote has been calculated."
    );
    return {
      pricing: {
        status: "MISSING",
        targetMarginPct: targetMargin.toFixed(4),
        orderCurrency,
        baseCurrency,
        fxRateOrderToBase: fxOrderToBase.rate.toFixed(6),
        totalManufacturingCostBase: totalMfgCostBase.toFixed(2),
        totalFixedOrderExpensesBase: totalFixedOrderExpensesBase.toFixed(2),
        totalExporterFreightBase: exporterFreightBase.toFixed(2),
        totalBuyerPaidFreightBase: buyerFreightBase.toFixed(2),
        totalExporterCostBase: totalExporterCostBase.toFixed(2),
        minimumSafeOrderValueBase: totalMinSafeOrderBase.toFixed(2),
        minimumSafeOrderValueOrder: totalMinSafeOrderCurrency.toFixed(2),
        offeredOrderValueBase: null,
        offeredOrderValueOrder: null,
        estimatedProfitBase: null,
        actualMarginPct: null,
        requiredIncreaseBase: null,
        requiredIncreaseOrder: null,
        requiredIncreasePct: null,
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

  // Use exact unrounded minimum safe order value check against target margin:
  // If actualMargin < targetMargin (within 1e-7 tolerance), pricing FAILS -> REPRICE
  const minAggregateOrderBase = calculateMinimumSafeQuote(
    totalExporterCostBase,
    targetMargin,
    baseCurrency
  );
  const minAggregateOrderCurrency = calculateMinimumSafeQuote(
    totalExporterCostBase.div(fxOrderToBase.rate!),
    targetMargin,
    orderCurrency
  );

  const adjBase = calculateRequiredPriceAdjustment(
    minAggregateOrderBase.rounded,
    totalOfferedOrderBase
  );
  const adjOrder = calculateRequiredPriceAdjustment(
    minAggregateOrderCurrency.rounded,
    totalOfferedOrderCurrency
  );

  const marginPasses = aggProfit.actualMargin.gte(
    targetMargin.minus(new Decimal("0.00001"))
  );

  return {
    pricing: {
      status: marginPasses ? "PASS" : "FAIL",
      targetMarginPct: targetMargin.toFixed(4),
      orderCurrency,
      baseCurrency,
      fxRateOrderToBase: fxOrderToBase.rate.toFixed(6),
      totalManufacturingCostBase: totalMfgCostBase.toFixed(2),
      totalFixedOrderExpensesBase: totalFixedOrderExpensesBase.toFixed(2),
      totalExporterFreightBase: exporterFreightBase.toFixed(2),
      totalBuyerPaidFreightBase: buyerFreightBase.toFixed(2),
      totalExporterCostBase: totalExporterCostBase.toFixed(2),
      minimumSafeOrderValueBase: minAggregateOrderBase.rounded.toFixed(2),
      minimumSafeOrderValueOrder: minAggregateOrderCurrency.rounded.toFixed(2),
      offeredOrderValueBase: roundMoney(totalOfferedOrderBase, baseCurrency).toFixed(2),
      offeredOrderValueOrder: roundMoney(
        totalOfferedOrderCurrency,
        orderCurrency
      ).toFixed(2),
      estimatedProfitBase: roundMoney(aggProfit.profit, baseCurrency).toFixed(2),
      actualMarginPct: aggProfit.actualMargin.toFixed(6),
      requiredIncreaseBase: marginPasses
        ? "0.00"
        : roundMoney(adjBase.increaseAmount, baseCurrency).toFixed(2),
      requiredIncreaseOrder: marginPasses
        ? "0.00"
        : roundMoney(adjOrder.increaseAmount, orderCurrency).toFixed(2),
      requiredIncreasePct: marginPasses ? "0.000000" : adjOrder.increasePct.toFixed(6),
      lineResults,
      costResolutions,
      missingItems,
      warnings,
    },
    appliedRates,
    freightResult,
  };
}
