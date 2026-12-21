import Decimal from "decimal.js";

Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export type CurrencyCode = "INR" | "USD" | "EUR";

export const CURRENCY_META: Record<
  CurrencyCode,
  { symbol: string; decimals: number; locale: string; label: string }
> = {
  INR: { symbol: "₹", decimals: 2, locale: "en-IN", label: "Indian Rupee (INR)" },
  USD: { symbol: "$", decimals: 2, locale: "en-US", label: "US Dollar (USD)" },
  EUR: { symbol: "€", decimals: 2, locale: "en-IE", label: "Euro (EUR)" },
};

export function toDecimal(value: Decimal.Value | null | undefined): Decimal {
  if (value === null || value === undefined || value === "") {
    throw new Error("Numeric value is required");
  }
  const d = new Decimal(value);
  if (!d.isFinite()) {
    throw new Error("Numeric value must be finite");
  }
  return d;
}

export function tryToDecimal(value: Decimal.Value | null | undefined): Decimal | null {
  if (value === null || value === undefined || value === "") return null;
  try {
    const d = new Decimal(value);
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

/**
 * Rounds upward to currency precision ONLY if the value has excess fractional precision
 * beyond `decimals`, preserving exact values already at the required precision.
 * Example: 112.501 -> 112.51, 112.50 -> 112.50
 */
export function ceilToCurrencyPrecision(
  value: Decimal,
  currency: CurrencyCode = "INR"
): Decimal {
  const decimals = CURRENCY_META[currency].decimals;
  const factor = new Decimal(10).pow(decimals);
  const scaled = value.mul(factor);
  // Avoid floating artifact if already exact within 1e-12
  const rounded = scaled.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  if (scaled.minus(rounded).abs().lte(new Decimal("1e-10"))) {
    return rounded.div(factor).toDecimalPlaces(decimals);
  }
  return scaled.ceil().div(factor).toDecimalPlaces(decimals);
}

export function roundMoney(value: Decimal, currency: CurrencyCode = "INR"): Decimal {
  const decimals = CURRENCY_META[currency].decimals;
  return value.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
}

export function formatMoney(
  value: Decimal.Value | null | undefined,
  currency: CurrencyCode = "INR",
  options?: { compact?: boolean; decimals?: number }
): string {
  const d = tryToDecimal(value);
  if (d === null) return "—";
  const meta = CURRENCY_META[currency];
  const decimals = options?.decimals ?? meta.decimals;

  if (options?.compact) {
    const abs = d.abs().toNumber();
    const sign = d.isNegative() ? "-" : "";
    if (currency === "INR") {
      if (abs >= 1e7) return `${sign}${meta.symbol}${(abs / 1e7).toFixed(2)} Cr`;
      if (abs >= 1e5) return `${sign}${meta.symbol}${(abs / 1e5).toFixed(2)} L`;
    } else {
      if (abs >= 1e6) return `${sign}${meta.symbol}${(abs / 1e6).toFixed(2)}M`;
      if (abs >= 1e3) return `${sign}${meta.symbol}${(abs / 1e3).toFixed(1)}K`;
    }
  }

  return new Intl.NumberFormat(meta.locale, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(d.toNumber());
}

export function formatPct(value: Decimal.Value | null | undefined, decimals = 2): string {
  const d = tryToDecimal(value);
  if (d === null) return "—";
  return `${d.mul(100).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP).toFixed(decimals)}%`;
}

export function formatPctDirect(value: Decimal.Value | null | undefined, decimals = 2): string {
  const d = tryToDecimal(value);
  if (d === null) return "—";
  return `${d.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP).toFixed(decimals)}%`;
}
