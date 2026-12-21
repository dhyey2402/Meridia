import Decimal from "decimal.js";
import type { CurrencyCode } from "@/lib/currency/decimal";
import { diffCalendarDays, toUtcDate } from "@/lib/dates/calendar";
import type { ExchangeRateRecord } from "@/modules/decisions/types";

export interface RateLookupResult {
  found: boolean;
  rate: Decimal | null;
  effectiveDate: string | null;
  isInverse: boolean;
  isStale: boolean;
  ageDays: number | null;
  pair: string;
}

/**
 * Resolves exchange rate from `from` -> `to` using configured manual rates.
 * Never fabricates live exchange rates. Supports inverse lookup if direct pair is absent.
 */
export function resolveExchangeRate(
  from: CurrencyCode,
  to: CurrencyCode,
  rates: ExchangeRateRecord[],
  referenceDate: string,
  fxStalenessDays = 30
): RateLookupResult {
  if (from === to) {
    return {
      found: true,
      rate: new Decimal(1),
      effectiveDate: referenceDate,
      isInverse: false,
      isStale: false,
      ageDays: 0,
      pair: `${from}/${to}`,
    };
  }

  const refDate = toUtcDate(referenceDate);

  const direct = rates
    .filter((r) => r.sourceCurrency === from && r.targetCurrency === to)
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));

  if (direct.length > 0 && direct[0]) {
    const rec = direct[0];
    const rateVal = new Decimal(rec.rate);
    if (rateVal.lte(0) || !rateVal.isFinite()) {
      return {
        found: false,
        rate: null,
        effectiveDate: rec.effectiveDate,
        isInverse: false,
        isStale: false,
        ageDays: null,
        pair: `${from}/${to}`,
      };
    }
    const ageDays = Math.abs(diffCalendarDays(refDate, toUtcDate(rec.effectiveDate)));
    return {
      found: true,
      rate: rateVal,
      effectiveDate: rec.effectiveDate,
      isInverse: false,
      isStale: ageDays > fxStalenessDays,
      ageDays,
      pair: `${from}/${to}`,
    };
  }

  const inverse = rates
    .filter((r) => r.sourceCurrency === to && r.targetCurrency === from)
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));

  if (inverse.length > 0 && inverse[0]) {
    const rec = inverse[0];
    const rawRate = new Decimal(rec.rate);
    if (rawRate.lte(0) || !rawRate.isFinite()) {
      return {
        found: false,
        rate: null,
        effectiveDate: rec.effectiveDate,
        isInverse: true,
        isStale: false,
        ageDays: null,
        pair: `${from}/${to}`,
      };
    }
    const rateVal = new Decimal(1).div(rawRate);
    const ageDays = Math.abs(diffCalendarDays(refDate, toUtcDate(rec.effectiveDate)));
    return {
      found: true,
      rate: rateVal,
      effectiveDate: rec.effectiveDate,
      isInverse: true,
      isStale: ageDays > fxStalenessDays,
      ageDays,
      pair: `${from}/${to}`,
    };
  }

  return {
    found: false,
    rate: null,
    effectiveDate: null,
    isInverse: false,
    isStale: false,
    ageDays: null,
    pair: `${from}/${to}`,
  };
}

export function convertMoney(
  amount: Decimal,
  from: CurrencyCode,
  to: CurrencyCode,
  rates: ExchangeRateRecord[],
  referenceDate: string,
  fxStalenessDays = 30
): { converted: Decimal | null; lookup: RateLookupResult } {
  const lookup = resolveExchangeRate(from, to, rates, referenceDate, fxStalenessDays);
  if (!lookup.found || !lookup.rate) {
    return { converted: null, lookup };
  }
  return {
    converted: amount.mul(lookup.rate),
    lookup,
  };
}
