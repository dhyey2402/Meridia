import Decimal from "decimal.js";
import type { CurrencyCode } from "@/lib/currency/decimal";
import { diffCalendarDays, toIsoDate, toUtcDate } from "@/lib/dates/calendar";
import type {
  AppliedRateSnapshot,
  CostComponentInput,
  CostSelectionMethod,
  ExchangeRateRecord,
  HistoricalCostRecordInput,
  RfqLineItemInput,
} from "@/modules/decisions/types";
import {
  convertMoney,
  toAppliedRateSnapshot,
} from "@/modules/pricing/currency-engine";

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
  warnings: string[];
  componentBreakdownBase: Array<{
    category: string;
    amountBase: Decimal;
    isCashOutflow: boolean;
  }>;
  appliedRates: AppliedRateSnapshot[];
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
  appliedRates: AppliedRateSnapshot[];
  missingFx?: string;
} {
  let perUnitTotal = new Decimal(0);
  let perUnitCashTotal = new Decimal(0);
  let perOrderBatchTotal = new Decimal(0);
  let perOrderCashBatchTotal = new Decimal(0);
  const breakdownMap = new Map<string, { amount: Decimal; isCashOutflow: boolean }>();
  const appliedRates: AppliedRateSnapshot[] = [];

  const batchCount =
    typicalBatchSize > 0 ? orderQty.div(typicalBatchSize).ceil() : new Decimal(1);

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
        missingFx: `Missing exchange rate for ${lookup.pair} effective on or before ${refDate}`,
      };
    }
    if (comp.currency !== baseCurrency) {
      const snap = toAppliedRateSnapshot(lookup);
      if (snap) appliedRates.push(snap);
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
 * Resolves unit manufacturing cost effective as of `refDate`.
 * Prohibits future historical cost records (effectiveDate > refDate).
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

  const refIso = toIsoDate(refDate);
  const appliedRates: AppliedRateSnapshot[] = [];
  const warnings: string[] = [];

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
        warnings,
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
      warnings,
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

  // Filter out future cost records (effectiveDate > refIso)
  const effectiveRecords = line.historicalRecords.filter(
    (r) => toIsoDate(r.effectiveDate) <= refIso
  );
  const futureCount = line.historicalRecords.length - effectiveRecords.length;
  if (futureCount > 0) {
    warnings.push(
      `${line.productName}: Ignored ${futureCount} historical cost record(s) dated after evaluation date ${refIso}.`
    );
  }

  const sortedRecords = [...effectiveRecords].sort((a, b) =>
    toIsoDate(b.effectiveDate).localeCompare(toIsoDate(a.effectiveDate))
  );

  // 2. Fallback ONLY to product default components if no valid historical records exist (except SELECTED_RECORD)
  if (sortedRecords.length === 0 && line.costSelectionMethod !== "SELECTED_RECORD") {
    if (line.defaultComponents.length > 0) {
      const res = convertComponents(
        line.defaultComponents,
        orderQty,
        line.typicalBatchSize,
        baseCurrency,
        rates,
        refIso,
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
          warnings,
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
        stalenessNote: "Using product default cost components (no valid batch history recorded as of evaluation date).",
        warnings,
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
      missingReason: `No valid historical cost records (on or before ${refIso}) or default cost breakdown found for ${line.productName} (${line.productSku}).`,
      warnings,
      componentBreakdownBase: [],
      appliedRates,
    };
  }

  let selectedRecords: HistoricalCostRecordInput[] = [];
  if (line.costSelectionMethod === "SELECTED_RECORD") {
    const match = sortedRecords.find((r) => r.id === line.selectedCostHistoryId);
    if (!match) {
      const isFuture = line.historicalRecords.some(
        (r) => r.id === line.selectedCostHistoryId && toIsoDate(r.effectiveDate) > refIso
      );
      return {
        status: "MISSING",
        methodUsed: "SELECTED_RECORD",
        sourceRecordIds: [],
        unitManufacturingCostBase: null,
        unitCashManufacturingCostBase: null,
        perOrderBatchCostBase: new Decimal(0),
        perOrderCashBatchCostBase: new Decimal(0),
        isStale: false,
        missingReason: isFuture
          ? `Selected historical cost record for ${line.productName} is effective in the future relative to ${refIso}.`
          : `Selected historical cost record was not found for ${line.productName}.`,
        warnings,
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

  const refUtc = toUtcDate(refIso);
  const newestRec = selectedRecords[0]!;
  const ageDays = Math.max(
    0,
    diffCalendarDays(refUtc, toUtcDate(toIsoDate(newestRec.effectiveDate)))
  );
  const isStale = ageDays > costStalenessDays;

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
      refIso,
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
        missingReason: `Missing FX rate ${lookup.pair} (effective <= ${refIso}) for historical cost record dated ${rec.effectiveDate}.`,
        warnings,
        componentBreakdownBase: [],
        appliedRates,
      };
    }
    if (rec.currency !== baseCurrency) {
      const snap = toAppliedRateSnapshot(lookup);
      if (snap) appliedRates.push(snap);
      if (lookup.isStale) {
        warnings.push(
          `${line.productName}: FX rate ${lookup.pair} (${lookup.effectiveDate}) used for historical cost is ${lookup.ageDays} days old.`
        );
      }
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
      refIso,
      fxStalenessDays
    );
    appliedRates.push(...compRes.appliedRates);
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
      ? `Latest valid historical cost record (${newestRec.effectiveDate}) is ${ageDays} days old (threshold: ${costStalenessDays} days).`
      : undefined,
    warnings,
    componentBreakdownBase: breakdown,
    appliedRates,
  };
}
