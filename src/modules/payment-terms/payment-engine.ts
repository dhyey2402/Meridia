import Decimal from "decimal.js";
import { type CurrencyCode, roundMoney } from "@/lib/currency/decimal";
import { addCalendarDays, toIsoDate, toUtcDate } from "@/lib/dates/calendar";
import type {
  AppliedRateSnapshot,
  AssessmentStatus,
  ExchangeRateRecord,
  PaymentTermsInput,
} from "@/modules/decisions/types";
import {
  convertMoney,
  toAppliedRateSnapshot,
} from "@/modules/pricing/currency-engine";

export interface ResolvedMilestone {
  sequence: number;
  description: string;
  percentage: Decimal;
  amountOrderCurrency: Decimal;
  amountBaseCurrency: Decimal;
  currency: CurrencyCode;
  expectedDate: string | null;
  triggerEvent: string;
  isAdvance: boolean;
}

export interface PaymentScheduleResolution {
  status: AssessmentStatus;
  milestones: ResolvedMilestone[];
  advancePct: Decimal;
  advanceAmountBase: Decimal;
  totalCreditDays: number;
  appliedRates: AppliedRateSnapshot[];
  missingItems: string[];
  failureItems: string[];
  warnings: string[];
}

export function resolvePaymentMilestones(args: {
  paymentTerms: PaymentTermsInput;
  orderCurrency: CurrencyCode;
  baseCurrency: CurrencyCode;
  totalOrderValueOrder: Decimal;
  orderConfirmDate: string;
  materialReadyDate: string | null;
  cargoReadyDate: string | null;
  rates: ExchangeRateRecord[];
  refDate: string;
  fxStalenessDays: number;
}): PaymentScheduleResolution {
  const {
    paymentTerms,
    orderCurrency,
    baseCurrency,
    totalOrderValueOrder,
    orderConfirmDate,
    materialReadyDate,
    cargoReadyDate,
    rates,
    refDate,
    fxStalenessDays,
  } = args;

  const missingItems: string[] = [];
  const failureItems: string[] = [];
  const warnings: string[] = [];
  const appliedRates: AppliedRateSnapshot[] = [];
  const resolved: ResolvedMilestone[] = [];

  if (totalOrderValueOrder.lte(0)) {
    return {
      status: "MISSING",
      milestones: [],
      advancePct: new Decimal(0),
      advanceAmountBase: new Decimal(0),
      totalCreditDays: paymentTerms.creditDays || 0,
      appliedRates,
      missingItems: ["Total order value must be positive to reconcile payment milestones."],
      failureItems,
      warnings,
    };
  }

  if (paymentTerms.milestones.length === 0) {
    return {
      status: "MISSING",
      milestones: [],
      advancePct: new Decimal(0),
      advanceAmountBase: new Decimal(0),
      totalCreditDays: paymentTerms.creditDays || 0,
      appliedRates,
      missingItems: ["No buyer payment milestones have been configured."],
      failureItems,
      warnings,
    };
  }

  let sumPct = new Decimal(0);
  let sumFixedInOrderCur = new Decimal(0);
  let pctCount = 0;
  let fixedCount = 0;
  let invalidShape = false;

  const sorted = [...paymentTerms.milestones].sort((a, b) => a.sequence - b.sequence);
  const perMilestoneFixedOrder = new Map<number, Decimal>();

  for (let idx = 0; idx < sorted.length; idx++) {
    const m = sorted[idx]!;
    const hasP =
      m.percentage !== null && m.percentage !== undefined && String(m.percentage).trim() !== "";
    const hasF =
      m.fixedAmount !== null && m.fixedAmount !== undefined && String(m.fixedAmount).trim() !== "";

    if (hasP && hasF) {
      invalidShape = true;
      failureItems.push(
        `Payment milestone "${m.description}" specifies both a percentage and a fixed amount; specify exactly one.`
      );
      continue;
    }

    if (!hasP && !hasF) {
      invalidShape = true;
      missingItems.push(
        `Payment milestone "${m.description}" has neither a percentage nor a fixed amount.`
      );
      continue;
    }

    if (hasP) {
      pctCount++;
      const pct = new Decimal(m.percentage!);
      if (!pct.isFinite() || pct.lt(0) || pct.gt(100)) {
        invalidShape = true;
        failureItems.push(`Invalid percentage on payment milestone "${m.description}".`);
        continue;
      }
      sumPct = sumPct.plus(pct);
    } else if (hasF) {
      fixedCount++;
      const amt = new Decimal(m.fixedAmount!);
      if (!amt.isFinite() || amt.lt(0)) {
        invalidShape = true;
        failureItems.push(`Invalid fixed amount on payment milestone "${m.description}".`);
        continue;
      }
      const mCurrency = m.currency || orderCurrency;
      const { converted: amtInOrderCur, lookup } = convertMoney(
        amt,
        mCurrency,
        orderCurrency,
        rates,
        refDate,
        fxStalenessDays
      );
      if (!amtInOrderCur) {
        invalidShape = true;
        missingItems.push(
          `Missing FX rate ${lookup.pair} (effective <= ${refDate}) to reconcile milestone "${m.description}" to ${orderCurrency}.`
        );
        continue;
      }
      if (mCurrency !== orderCurrency) {
        const snap = toAppliedRateSnapshot(lookup);
        if (snap) appliedRates.push(snap);
      }
      perMilestoneFixedOrder.set(idx, amtInOrderCur);
      sumFixedInOrderCur = sumFixedInOrderCur.plus(amtInOrderCur);
    }
  }

  // Reject mixed percentage + fixed-amount milestone schedules
  if (pctCount > 0 && fixedCount > 0) {
    invalidShape = true;
    failureItems.push(
      "Mixed percentage and fixed-amount milestones are unsupported; use all percentages (summing to 100%) or all fixed amounts."
    );
  }

  // Reconcile percentages strictly to 100%
  if (!invalidShape && pctCount > 0 && fixedCount === 0) {
    if (sumPct.minus(100).abs().gt(new Decimal("0.0001"))) {
      failureItems.push(
        `Payment milestone percentages sum to ${sumPct.toFixed(2)}% instead of 100.00%.`
      );
    }
  }

  // Reconcile fixed amounts strictly to total order value in order currency (rounded to currency precision)
  const expectedOrderTotalRounded = roundMoney(totalOrderValueOrder, orderCurrency);
  if (!invalidShape && fixedCount > 0 && pctCount === 0) {
    const fixedTotalRounded = roundMoney(sumFixedInOrderCur, orderCurrency);
    if (fixedTotalRounded.eq(0)) {
      missingItems.push("Fixed payment milestones total zero.");
    } else if (!fixedTotalRounded.eq(expectedOrderTotalRounded)) {
      failureItems.push(
        `Fixed payment milestones total ${fixedTotalRounded.toFixed(2)} ${orderCurrency}, which does not reconcile to total order value ${expectedOrderTotalRounded.toFixed(2)} ${orderCurrency}.`
      );
    }
  }

  let advancePct = new Decimal(0);
  let advanceAmountBase = new Decimal(0);
  let maxCreditDays = 0;

  let allocatedOrderRunning = new Decimal(0);

  for (let idx = 0; idx < sorted.length; idx++) {
    const m = sorted[idx]!;
    const mCurrency = m.currency || orderCurrency;
    let pct = new Decimal(0);
    let amountInOrderCur = new Decimal(0);
    let amountInMilestoneCur = new Decimal(0);

    if (pctCount > 0 && fixedCount === 0 && !invalidShape) {
      pct = new Decimal(m.percentage ?? 0);
      if (idx === sorted.length - 1) {
        // Assign exact rounding remainder to final milestone so total reconciles cleanly
        amountInOrderCur = Decimal.max(
          new Decimal(0),
          expectedOrderTotalRounded.minus(allocatedOrderRunning)
        );
      } else {
        amountInOrderCur = roundMoney(
          expectedOrderTotalRounded.mul(pct).div(100),
          orderCurrency
        );
        allocatedOrderRunning = allocatedOrderRunning.plus(amountInOrderCur);
      }
      if (mCurrency === orderCurrency) {
        amountInMilestoneCur = amountInOrderCur;
      } else {
        const { converted, lookup } = convertMoney(
          amountInOrderCur,
          orderCurrency,
          mCurrency,
          rates,
          refDate,
          fxStalenessDays
        );
        if (!converted) {
          missingItems.push(
            `Missing FX rate ${lookup.pair} for payment milestone "${m.description}".`
          );
          continue;
        }
        amountInMilestoneCur = roundMoney(converted, mCurrency);
      }
    } else if (fixedCount > 0 && pctCount === 0 && !invalidShape) {
      amountInMilestoneCur = new Decimal(m.fixedAmount ?? 0);
      amountInOrderCur = perMilestoneFixedOrder.get(idx) ?? new Decimal(0);
      pct = expectedOrderTotalRounded.gt(0)
        ? amountInOrderCur.div(expectedOrderTotalRounded).mul(100)
        : new Decimal(0);
    } else {
      continue;
    }

    const { converted: amountBase, lookup: baseLookup } = convertMoney(
      amountInOrderCur,
      orderCurrency,
      baseCurrency,
      rates,
      refDate,
      fxStalenessDays
    );
    if (!amountBase) {
      missingItems.push(
        `Missing FX rate ${baseLookup.pair} for payment milestone "${m.description}".`
      );
      continue;
    }
    if (orderCurrency !== baseCurrency) {
      const snap = toAppliedRateSnapshot(baseLookup);
      if (snap) appliedRates.push(snap);
    }

    // Resolve expected receipt date strictly without implying shipment/BL dates from cargoReadyDate
    let expectedDate: string | null = null;
    const offset = m.daysAfterTrigger ?? 0;

    if (m.expectedDate) {
      expectedDate = toIsoDate(m.expectedDate);
    } else if (m.triggerEvent === "ORDER_CONFIRMATION") {
      expectedDate = toIsoDate(addCalendarDays(toUtcDate(orderConfirmDate), offset));
    } else if (m.triggerEvent === "MATERIAL_ARRIVAL") {
      if (materialReadyDate) {
        expectedDate = toIsoDate(addCalendarDays(toUtcDate(materialReadyDate), offset));
      } else {
        missingItems.push(
          `Payment milestone "${m.description}" depends on Material Arrival, which is currently unknown.`
        );
      }
    } else if (m.triggerEvent === "CARGO_READY") {
      if (cargoReadyDate) {
        expectedDate = toIsoDate(addCalendarDays(toUtcDate(cargoReadyDate), offset));
      } else {
        missingItems.push(
          `Payment milestone "${m.description}" depends on Cargo-Ready date, which could not be scheduled.`
        );
      }
    } else if (m.triggerEvent === "SHIPMENT_DATE") {
      missingItems.push(
        `Payment milestone "${m.description}" uses trigger SHIPMENT_DATE, which requires an explicit expected shipment/receipt date (not implied from cargo-ready date).`
      );
    } else if (m.triggerEvent === "BILL_OF_LADING") {
      missingItems.push(
        `Payment milestone "${m.description}" uses trigger BILL_OF_LADING, which requires an explicit expected B/L or receipt date.`
      );
    } else {
      missingItems.push(
        `Payment milestone "${m.description}" requires an explicit expected receipt date.`
      );
    }

    const isAdvance = m.triggerEvent === "ORDER_CONFIRMATION" && offset === 0;

    if (isAdvance) {
      advancePct = advancePct.plus(pct);
      advanceAmountBase = advanceAmountBase.plus(amountBase);
    }
    if (m.triggerEvent !== "ORDER_CONFIRMATION" && offset > maxCreditDays) {
      maxCreditDays = offset;
    }

    resolved.push({
      sequence: m.sequence,
      description: m.description,
      percentage: pct,
      amountOrderCurrency: amountInMilestoneCur,
      amountBaseCurrency: amountBase,
      currency: mCurrency,
      expectedDate,
      triggerEvent: m.triggerEvent,
      isAdvance,
    });
  }

  if (maxCreditDays >= 60) {
    warnings.push(
      `Extended buyer credit period (${maxCreditDays} days post-trigger) increases working capital lock-up.`
    );
  }

  return {
    status:
      missingItems.length > 0
        ? "MISSING"
        : failureItems.length > 0
        ? "FAIL"
        : "PASS",
    milestones: resolved,
    advancePct,
    advanceAmountBase,
    totalCreditDays: maxCreditDays,
    appliedRates,
    missingItems,
    failureItems,
    warnings,
  };
}
