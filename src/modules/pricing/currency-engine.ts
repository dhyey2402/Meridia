import Decimal from "decimal.js";
import type { CurrencyCode } from "@/lib/currency/decimal";
import { diffCalendarDays, toIsoDate, toUtcDate } from "@/lib/dates/calendar";
import type {
  AppliedRateSnapshot,
  ExchangeRateRecord,
} from "@/modules/decisions/types";

export interface RateLookupResult {
  found: boolean;
  rateId: string | null;
  rate: Decimal | null;
  effectiveDate: string | null;
  isInverse: boolean;
  isStale: boolean;
  ageDays: number | null;
  pair: string;
  skippedFutureCount: number;
}

/**
 * Resolves exchange rate from `from` -> `to` effective ON OR BEFORE `referenceDate`.
 * Prohibits future records (`effectiveDate > referenceDate`) and evaluates direct and
 * inverse candidates consistently by most recent effective date (tie-break: direct wins).
 * Never fabricates live exchange rates.
 */
export function resolveExchangeRate(
  from: CurrencyCode,
  to: CurrencyCode,
  rates: ExchangeRateRecord[],
  referenceDate: string,
  fxStalenessDays = 30
): RateLookupResult {
  const refIso = toIsoDate(referenceDate);

  if (from === to) {
    return {
      found: true,
      rateId: null,
      rate: new Decimal(1),
      effectiveDate: refIso,
      isInverse: false,
      isStale: false,
      ageDays: 0,
      pair: `${from}/${to}`,
      skippedFutureCount: 0,
    };
  }

  const refDate = toUtcDate(refIso);

  const allCandidates = rates
    .filter(
      (r) =>
        (r.sourceCurrency === from && r.targetCurrency === to) ||
        (r.sourceCurrency === to && r.targetCurrency === from)
    )
    .map((r) => ({
      rec: r,
      effIso: toIsoDate(r.effectiveDate),
      isInverse: !(r.sourceCurrency === from && r.targetCurrency === to),
    }));

  const futureCandidates = allCandidates.filter((c) => c.effIso > refIso);
  const validCandidates = allCandidates
    .filter((c) => c.effIso <= refIso)
    .sort((a, b) => {
      const dateCmp = b.effIso.localeCompare(a.effIso);
      if (dateCmp !== 0) return dateCmp;
      // Tie-break: direct rate preferred over inverse on identical effectiveDate
      return Number(a.isInverse) - Number(b.isInverse);
    });

  for (const cand of validCandidates) {
    const rawRate = new Decimal(cand.rec.rate);
    if (rawRate.lte(0) || !rawRate.isFinite()) continue;

    const rateVal = cand.isInverse ? new Decimal(1).div(rawRate) : rawRate;
    const ageDays = Math.max(0, diffCalendarDays(refDate, toUtcDate(cand.effIso)));

    return {
      found: true,
      rateId: cand.rec.id,
      rate: rateVal,
      effectiveDate: cand.effIso,
      isInverse: cand.isInverse,
      isStale: ageDays > fxStalenessDays,
      ageDays,
      pair: `${from}/${to}`,
      skippedFutureCount: futureCandidates.length,
    };
  }

  return {
    found: false,
    rateId: null,
    rate: null,
    effectiveDate: null,
    isInverse: false,
    isStale: false,
    ageDays: null,
    pair: `${from}/${to}`,
    skippedFutureCount: futureCandidates.length,
  };
}

export function toAppliedRateSnapshot(
  lookup: RateLookupResult
): AppliedRateSnapshot | null {
  if (!lookup.found || !lookup.rate || !lookup.effectiveDate) return null;
  return {
    rateId: lookup.rateId,
    pair: lookup.pair,
    rate: lookup.rate.toFixed(6),
    effectiveDate: lookup.effectiveDate,
    isInverse: lookup.isInverse,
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
