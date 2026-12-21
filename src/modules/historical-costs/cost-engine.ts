import Decimal from "decimal.js";
import type { CurrencyCode } from "@/lib/currency/decimal";
import { diffCalendarDays, toUtcDate } from "@/lib/dates/calendar";
import type {
  CostComponentInput,
  CostSelectionMethod,
  ExchangeRateRecord,
  HistoricalCostRecordInput,
  RfqLineItemInput,
} from "@/modules/decisions/types";
import { convertMoney } from "@/modules/pricing/currency-engine";

export interface ResolvedManufacturingCost {
  status: "PASS" | "MISSING";
  methodUsed: CostSelectionMethod;
  sourceRecordIds: string[];
  unitManufacturingCostBase: Decimal | null;
  unitCashManufacturingCostBase: Decimal | null;
  perOrderBatchCostBase: Decimal;
  perOrderCashBatchCostBase: Decimal;
  isStale: boolean;
  stalenessNote?: string;
  missingReason?: string;
  componentBreakdownBase: Array<{
    category: string;
    amountBase: Decimal;
    isCashOutflow: boolean;
  }>;
  appliedRates: Array<{
    pair: string;
    rate: string;
    effectiveDate: string;
    isInverse: boolean;
  }>;
}

function convertComponents(
  components: CostComponentInput[],
  orderQty: Decimal,
  typicalBatchSize: number,
  baseCurrency: CurrencyCode,
  rates: ExchangeRateRecord[],
  refDate: string,
  fxStalenessDays: number
): {
  perUnitTotal: Decimal | null;
  perUnitCashTotal: Decimal | null;
  perOrderBatchTotal: Decimal;
  perOrderCashBatchTotal: Decimal;
  breakdown: Array<{ category: string; amountBase: Decimal; isCashOutflow: boolean }>;
  appliedRates: Array<{ pair: string; rate: string; effectiveDate: string; isInverse: boolean }>;
  missingFx?: string;
} {
  let perUnitTotal = new Decimal(0);
  let perUnitCashTotal = new Decimal(0);
  let perOrderBatchTotal = new Decimal(0);
  let perOrderCashBatchTotal = new Decimal(0);
  const breakdownMap = new Map<string, { amount: Decimal; isCashOutflow: boolean }>();
  const appliedRates: Array<{
    pair: string;
    rate: string;
    effectiveDate: string;
    isInverse: boolean;
  }> = [];

  const batchCount = typicalBatchSize > 0
    ? orderQty.div(typicalBatchSize).ceil()
    : new Decimal(1);

  for (const comp of components) {
    const raw = new Decimal(comp.amount);
    if (raw.lt(0) || !raw.isFinite()) {
      throw new Error(`Negative or invalid cost component (${comp.category})`);
    }
    const { converted, lookup } = convertMoney(
      raw,
      comp.currency,
      baseCurrency,
      rates,
      refDate,
      fxStalenessDays
    );
    if (!converted) {
      return {
        perUnitTotal: null,
        perUnitCashTotal: null,
        perOrderBatchTotal: new Decimal(0),
        perOrderCashBatchTotal: new Decimal(0),
        breakdown: [],
        appliedRates,
        missingFx: `Missing exchange rate for ${lookup.pair}`,
      };
    }
    if (comp.currency !== baseCurrency && lookup.rate && lookup.effectiveDate) {
      appliedRates.push({
        pair: lookup.pair,
        rate: lookup.rate.toFixed(6),
        effectiveDate: lookup.effectiveDate,
        isInverse: lookup.isInverse,
      });
    }

    let orderLineContribution = new Decimal(0);
    if (comp.costBasis === "PER_UNIT") {
      perUnitTotal = perUnitTotal.plus(converted);
      if (comp.isCashOutflow) perUnitCashTotal = perUnitCashTotal.plus(converted);
      orderLineContribution = converted.mul(orderQty);
    } else if (comp.costBasis === "PER_BATCH") {
      const batchContribution = converted.mul(batchCount);
      perOrderBatchTotal = perOrderBatchTotal.plus(batchContribution);
      if (comp.isCashOutflow) {
        perOrderCashBatchTotal = perOrderCashBatchTotal.plus(batchContribution);
      }
      orderLineContribution = batchContribution;
    } else {
      perOrderBatchTotal = perOrderBatchTotal.plus(converted);
      if (comp.isCashOutflow) {
        perOrderCashBatchTotal = perOrderCashBatchTotal.plus(converted);
      }
      orderLineContribution = converted;
    }

    const prev = breakdownMap.get(comp.category);
    if (prev) {
      prev.amount = prev.amount.plus(orderLineContribution);
    } else {
      breakdownMap.set(comp.category, {
        amount: orderLineContribution,
        isCashOutflow: comp.isCashOutflow,
      });
    }
  }

  return {
    perUnitTotal,
    perUnitCashTotal,
    perOrderBatchTotal,
    perOrderCashBatchTotal,
    breakdown: Array.from(breakdownMap.entries()).map(([category, v]) => ({
      category,
      amountBase: v.amount,
      isCashOutflow: v.isCashOutflow,
    })),
    appliedRates,
  };
}

/**
 * Resolves unit manufacturing cost from historical records, product defaults, or manual override.
 * Never silently assumes missing costs are zero.
 */
export function resolveLineManufacturingCost(
  line: RfqLineItemInput,
  baseCurrency: CurrencyCode,
  rates: ExchangeRateRecord[],
  refDate: string,
  costStalenessDays: number,
  fxStalenessDays: number
): ResolvedManufacturingCost {
  const orderQty = new Decimal(line.quantity);
  if (orderQty.lte(0) || !orderQty.isFinite()) {
    throw new Error(`Invalid order quantity for ${line.productName}`);
  }

  const appliedRates: Array<{
    pair: string;
    rate: string;
    effectiveDate: string;
    isInverse: boolean;
  }> = [];

  // 1. Manual override
  if (line.costSelectionMethod === "MANUAL") {
    if (
      line.manualUnitCostOverride === null ||
      line.manualUnitCostOverride === undefined ||
      line.manualUnitCostOverride === ""
    ) {
      return {
        status: "MISSING",
        methodUsed: "MANUAL",
        sourceRecordIds: [],
        unitManufacturingCostBase: null,
        unitCashManufacturingCostBase: null,
        perOrderBatchCostBase: new Decimal(0),
        perOrderCashBatchCostBase: new Decimal(0),
        isStale: false,
        missingReason: `Manual cost method selected for ${line.productName}, but no manual unit cost was entered.`,
        componentBreakdownBase: [],
        appliedRates,
      };
    }
    const manualUnit = new Decimal(line.manualUnitCostOverride);
    if (manualUnit.lt(0) || !manualUnit.isFinite()) {
      throw new Error(`Manual unit cost cannot be negative for ${line.productName}`);
    }
    return {
      status: "PASS",
      methodUsed: "MANUAL",
      sourceRecordIds: [],
      unitManufacturingCostBase: manualUnit,
      unitCashManufacturingCostBase: manualUnit,
      perOrderBatchCostBase: new Decimal(0),
      perOrderCashBatchCostBase: new Decimal(0),
      isStale: false,
      componentBreakdownBase: [
        {
          category: "MANUAL_OVERRIDE",
          amountBase: manualUnit.mul(orderQty),
          isCashOutflow: true,
        },
      ],
      appliedRates,
    };
  }

  const sortedRecords = [...line.historicalRecords].sort((a, b) =>
    b.effectiveDate.localeCompare(a.effectiveDate)
  );

  // 2. If no historical records exist, fall back ONLY if explicit default components > 0 exist; otherwise MISSING
  if (sortedRecords.length === 0) {
    if (line.defaultComponents.length > 0) {
      const res = convertComponents(
        line.defaultComponents,
        orderQty,
        line.typicalBatchSize,
        baseCurrency,
        rates,
        refDate,
        fxStalenessDays
      );
      if (res.missingFx || res.perUnitTotal === null) {
        return {
          status: "MISSING",
          methodUsed: line.costSelectionMethod,
          sourceRecordIds: [],
          unitManufacturingCostBase: null,
          unitCashManufacturingCostBase: null,
          perOrderBatchCostBase: new Decimal(0),
          perOrderCashBatchCostBase: new Decimal(0),
          isStale: false,
          missingReason: res.missingFx ?? `Missing FX rate for ${line.productName}`,
          componentBreakdownBase: [],
          appliedRates: res.appliedRates,
        };
      }
      return {
        status: "PASS",
        methodUsed: line.costSelectionMethod,
        sourceRecordIds: ["DEFAULT_PRODUCT_COST"],
        unitManufacturingCostBase: res.perUnitTotal,
        unitCashManufacturingCostBase: res.perUnitCashTotal,
        perOrderBatchCostBase: res.perOrderBatchTotal,
        perOrderCashBatchCostBase: res.perOrderCashBatchTotal,
        isStale: false,
        stalenessNote: "Using product default cost components (no batch history recorded yet).",
        componentBreakdownBase: res.breakdown,
        appliedRates: res.appliedRates,
      };
    }

    return {
      status: "MISSING",
      methodUsed: line.costSelectionMethod,
      sourceRecordIds: [],
      unitManufacturingCostBase: null,
      unitCashManufacturingCostBase: null,
      perOrderBatchCostBase: new Decimal(0),
      perOrderCashBatchCostBase: new Decimal(0),
      isStale: false,
      missingReason: `No historical cost records or default cost breakdown found for ${line.productName} (${line.productSku}).`,
      componentBreakdownBase: [],
      appliedRates,
    };
  }

  let selectedRecords: HistoricalCostRecordInput[] = [];
  if (line.costSelectionMethod === "SELECTED_RECORD") {
    const match = sortedRecords.find((r) => r.id === line.selectedCostHistoryId);
    if (!match) {
      return {
        status: "MISSING",
        methodUsed: "SELECTED_RECORD",
        sourceRecordIds: [],
        unitManufacturingCostBase: null,
        unitCashManufacturingCostBase: null,
        perOrderBatchCostBase: new Decimal(0),
        perOrderCashBatchCostBase: new Decimal(0),
        isStale: false,
        missingReason: `Selected historical cost record was not found for ${line.productName}.`,
        componentBreakdownBase: [],
        appliedRates,
      };
    }
    selectedRecords = [match];
  } else if (line.costSelectionMethod === "LATEST") {
    selectedRecords = sortedRecords[0] ? [sortedRecords[0]] : [];
  } else if (line.costSelectionMethod === "RECENT_AVG") {
    selectedRecords = sortedRecords.slice(0, 3);
  } else if (line.costSelectionMethod === "WEIGHTED_AVG") {
    selectedRecords = sortedRecords.slice(0, 5);
  }

  const refUtc = toUtcDate(refDate);
  const newestRec = selectedRecords[0]!;
  const ageDays = Math.abs(diffCalendarDays(refUtc, toUtcDate(newestRec.effectiveDate)));
  const isStale = ageDays > costStalenessDays;

  // Convert each selected record to base currency
  let sumUnitCost = new Decimal(0);
  let sumWeightedCost = new Decimal(0);
  let sumBatchQty = new Decimal(0);

  for (const rec of selectedRecords) {
    const rawUnit = new Decimal(rec.unitCost);
    if (rawUnit.lt(0) || !rawUnit.isFinite()) {
      throw new Error(`Invalid negative historical cost on record ${rec.id}`);
    }
    const { converted, lookup } = convertMoney(
      rawUnit,
      rec.currency,
      baseCurrency,
      rates,
      refDate,
      fxStalenessDays
    );
    if (!converted) {
      return {
        status: "MISSING",
        methodUsed: line.costSelectionMethod,
        sourceRecordIds: selectedRecords.map((r) => r.id),
        unitManufacturingCostBase: null,
        unitCashManufacturingCostBase: null,
        perOrderBatchCostBase: new Decimal(0),
        perOrderCashBatchCostBase: new Decimal(0),
        isStale,
        missingReason: `Missing FX rate ${lookup.pair} for historical cost record dated ${rec.effectiveDate}.`,
        componentBreakdownBase: [],
        appliedRates,
      };
    }
    if (rec.currency !== baseCurrency && lookup.rate && lookup.effectiveDate) {
      appliedRates.push({
        pair: lookup.pair,
        rate: lookup.rate.toFixed(6),
        effectiveDate: lookup.effectiveDate,
        isInverse: lookup.isInverse,
      });
    }
    sumUnitCost = sumUnitCost.plus(converted);
    const qty = new Decimal(Math.max(1, rec.batchQuantity));
    sumWeightedCost = sumWeightedCost.plus(converted.mul(qty));
    sumBatchQty = sumBatchQty.plus(qty);
  }

  const unitCostBase =
    line.costSelectionMethod === "WEIGHTED_AVG"
      ? sumWeightedCost.div(sumBatchQty)
      : sumUnitCost.div(selectedRecords.length);

  // Derive component breakdown & cash vs non-cash proportion from newest record's components (or default components)
  const componentSource =
    newestRec.components.length > 0 ? newestRec.components : line.defaultComponents;

  let cashRatio = new Decimal(1);
  let breakdown: Array<{ category: string; amountBase: Decimal; isCashOutflow: boolean }> = [
    {
      category: "MANUFACTURING_COST",
      amountBase: unitCostBase.mul(orderQty),
      isCashOutflow: true,
    },
  ];

  if (componentSource.length > 0) {
    const compRes = convertComponents(
      componentSource,
      orderQty,
      line.typicalBatchSize,
      baseCurrency,
      rates,
      refDate,
      fxStalenessDays
    );
    if (!compRes.missingFx && compRes.breakdown.length > 0) {
      const totalCompOrder = compRes.breakdown.reduce(
        (acc, b) => acc.plus(b.amountBase),
        new Decimal(0)
      );
      const totalCashOrder = compRes.breakdown
        .filter((b) => b.isCashOutflow)
        .reduce((acc, b) => acc.plus(b.amountBase), new Decimal(0));
      if (totalCompOrder.gt(0)) {
        cashRatio = totalCashOrder.div(totalCompOrder);
        // Scale component breakdown proportionally to match authoritative unitCostBase * orderQty
        const targetTotal = unitCostBase.mul(orderQty);
        const scale = targetTotal.div(totalCompOrder);
        breakdown = compRes.breakdown.map((b) => ({
          category: b.category,
          amountBase: b.amountBase.mul(scale),
          isCashOutflow: b.isCashOutflow,
        }));
      }
    }
  }

  return {
    status: "PASS",
    methodUsed: line.costSelectionMethod,
    sourceRecordIds: selectedRecords.map((r) => r.id),
    unitManufacturingCostBase: unitCostBase,
    unitCashManufacturingCostBase: unitCostBase.mul(cashRatio),
    perOrderBatchCostBase: new Decimal(0),
    perOrderCashBatchCostBase: new Decimal(0),
    isStale,
    stalenessNote: isStale
      ? `Latest historical cost record is ${ageDays} days old (threshold: ${costStalenessDays} days).`
      : undefined,
    componentBreakdownBase: breakdown,
    appliedRates,
  };
}
