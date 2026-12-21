import Decimal from "decimal.js";
import type { CurrencyCode } from "@/lib/currency/decimal";
import { addCalendarDays, toIsoDate, toUtcDate } from "@/lib/dates/calendar";
import type {
  AssessmentStatus,
  ExchangeRateRecord,
  PaymentTermsInput,
} from "@/modules/decisions/types";
import { convertMoney } from "@/modules/pricing/currency-engine";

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
  missingItems: string[];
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
  const warnings: string[] = [];
  const resolved: ResolvedMilestone[] = [];

  if (paymentTerms.milestones.length === 0) {
    return {
      status: "MISSING",
      milestones: [],
      advancePct: new Decimal(0),
      advanceAmountBase: new Decimal(0),
      totalCreditDays: paymentTerms.creditDays || 0,
      missingItems: ["No buyer payment milestones have been configured."],
      warnings,
    };
  }

  let sumPct = new Decimal(0);
  let sumFixedOrder = new Decimal(0);
  let hasPct = false;
  let hasFixed = false;

  const sorted = [...paymentTerms.milestones].sort((a, b) => a.sequence - b.sequence);

  for (const m of sorted) {
    if (m.percentage !== null && m.percentage !== undefined && m.percentage !== "") {
      hasPct = true;
      const pct = new Decimal(m.percentage);
      if (pct.lt(0) || pct.gt(100)) {
        throw new Error(`Invalid payment milestone percentage on "${m.description}"`);
      }
      sumPct = sumPct.plus(pct);
    } else if (
      m.fixedAmount !== null &&
      m.fixedAmount !== undefined &&
      m.fixedAmount !== ""
    ) {
      hasFixed = true;
      const amt = new Decimal(m.fixedAmount);
      if (amt.lt(0)) {
        throw new Error(`Invalid negative milestone amount on "${m.description}"`);
      }
      sumFixedOrder = sumFixedOrder.plus(amt);
    } else {
      missingItems.push(
        `Payment milestone "${m.description}" has neither a percentage nor a fixed amount.`
      );
    }
  }

  if (hasPct && !hasFixed && sumPct.minus(100).abs().gt(new Decimal("0.05"))) {
    missingItems.push(
      `Payment milestone percentages sum to ${sumPct.toFixed(2)}% instead of 100%.`
    );
  }
  if (
    hasFixed &&
    !hasPct &&
    totalOrderValueOrder.gt(0) &&
    sumFixedOrder.minus(totalOrderValueOrder).abs().gt(new Decimal("1"))
  ) {
    missingItems.push(
      `Fixed payment milestones (${sumFixedOrder.toFixed(2)}) do not reconcile to total order value (${totalOrderValueOrder.toFixed(2)}).`
    );
  }

  let advancePct = new Decimal(0);
  let advanceAmountBase = new Decimal(0);
  let maxCreditDays = paymentTerms.creditDays || 0;

  for (const m of sorted) {
    const pct =
      m.percentage !== null && m.percentage !== undefined && m.percentage !== ""
        ? new Decimal(m.percentage)
        : totalOrderValueOrder.gt(0) && m.fixedAmount
        ? new Decimal(m.fixedAmount).div(totalOrderValueOrder).mul(100)
        : new Decimal(0);

    const amountOrder =
      m.fixedAmount !== null && m.fixedAmount !== undefined && m.fixedAmount !== ""
        ? new Decimal(m.fixedAmount)
        : totalOrderValueOrder.mul(pct).div(100);

    const { converted, lookup } = convertMoney(
      amountOrder,
      m.currency || orderCurrency,
      baseCurrency,
      rates,
      refDate,
      fxStalenessDays
    );
    if (!converted) {
      missingItems.push(`Missing FX rate ${lookup.pair} for payment milestone "${m.description}".`);
      continue;
    }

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
    } else if (
      m.triggerEvent === "CARGO_READY" ||
      m.triggerEvent === "SHIPMENT_DATE" ||
      m.triggerEvent === "BILL_OF_LADING"
    ) {
      if (cargoReadyDate) {
        expectedDate = toIsoDate(addCalendarDays(toUtcDate(cargoReadyDate), offset));
      } else {
        missingItems.push(
          `Payment milestone "${m.description}" depends on Cargo-Ready / Dispatch date, which could not be scheduled.`
        );
      }
    } else {
      missingItems.push(
        `Payment milestone "${m.description}" requires an explicit expected receipt date.`
      );
    }

    const isAdvance =
      m.triggerEvent === "ORDER_CONFIRMATION" ||
      m.description.toLowerCase().includes("advance");

    if (isAdvance) {
      advancePct = advancePct.plus(pct);
      advanceAmountBase = advanceAmountBase.plus(converted);
    }
    if (offset > maxCreditDays) {
      maxCreditDays = offset;
    }

    resolved.push({
      sequence: m.sequence,
      description: m.description,
      percentage: pct,
      amountOrderCurrency: amountOrder,
      amountBaseCurrency: converted,
      currency: m.currency || orderCurrency,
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
    status: missingItems.length > 0 ? "MISSING" : "PASS",
    milestones: resolved,
    advancePct,
    advanceAmountBase,
    totalCreditDays: maxCreditDays,
    missingItems,
    warnings,
  };
}
