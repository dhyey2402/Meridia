import Decimal from "decimal.js";
import type { CurrencyCode } from "@/lib/currency/decimal";
import type {
  AppliedRateSnapshot,
  ExchangeRateRecord,
  FreightInput,
} from "@/modules/decisions/types";
import {
  convertMoney,
  toAppliedRateSnapshot,
} from "@/modules/pricing/currency-engine";

export interface FreightLineCalculation {
  expenseId: string;
  expenseType: string;
  costBasis: "FIXED_ORDER" | "PER_UNIT";
  responsibleParty: "EXPORTER" | "BUYER";
  originalAmount: Decimal;
  currency: CurrencyCode;
  totalOrderAmountBase: Decimal | null;
  paymentDate: string | null;
}

export interface FreightCalculationOutput {
  status: "PASS" | "MISSING";
  exporterTotalFreightBase: Decimal | null;
  buyerPaidTotalFreightBase: Decimal | null;
  expenses: FreightLineCalculation[];
  missingItems: string[];
  warnings: string[];
  appliedRates: AppliedRateSnapshot[];
}

/**
 * Computes exporter-borne vs buyer-paid freight & logistics expenses.
 * Ensures exporter-paid expenses are counted exactly once and handles
 * FIXED_ORDER vs PER_UNIT bases explicitly.
 * Requires explicit exporter-borne amount or confirmed zero when responsibility
 * is EXPORTER_PAID or SPLIT.
 */
export function evaluateFreightExpenses(
  freight: FreightInput,
  totalOrderQuantity: Decimal,
  baseCurrency: CurrencyCode,
  rates: ExchangeRateRecord[],
  refDate: string,
  fxStalenessDays: number
): FreightCalculationOutput {
  let exporterTotal = new Decimal(0);
  let buyerTotal = new Decimal(0);
  let hasExplicitExporterExpense = false;
  const missingItems: string[] = [];
  const warnings: string[] = [];
  const expenses: FreightLineCalculation[] = [];
  const appliedRates: AppliedRateSnapshot[] = [];

  for (const exp of freight.expenses) {
    const rawAmount = new Decimal(exp.amount);
    if (rawAmount.lt(0) || !rawAmount.isFinite()) {
      throw new Error(`Freight expense ${exp.expenseType} cannot be negative`);
    }

    const totalOriginal =
      exp.costBasis === "PER_UNIT" ? rawAmount.mul(totalOrderQuantity) : rawAmount;

    const { converted, lookup } = convertMoney(
      totalOriginal,
      exp.currency,
      baseCurrency,
      rates,
      refDate,
      fxStalenessDays
    );

    if (!converted) {
      missingItems.push(
        `Missing FX rate ${lookup.pair} (effective <= ${refDate}) for freight expense (${exp.expenseType}).`
      );
      expenses.push({
        expenseId: exp.id,
        expenseType: exp.expenseType,
        costBasis: exp.costBasis === "PER_UNIT" ? "PER_UNIT" : "FIXED_ORDER",
        responsibleParty: exp.responsibleParty,
        originalAmount: rawAmount,
        currency: exp.currency,
        totalOrderAmountBase: null,
        paymentDate: exp.paymentDate ?? null,
      });
      continue;
    }

    if (exp.currency !== baseCurrency) {
      const snap = toAppliedRateSnapshot(lookup);
      if (snap) appliedRates.push(snap);
      if (lookup.isStale) {
        warnings.push(
          `FX rate ${lookup.pair} (${lookup.effectiveDate}) used for freight expense is ${lookup.ageDays} days old.`
        );
      }
    }

    const effectivePayer =
      freight.responsibility === "BUYER_PAID"
        ? "BUYER"
        : freight.responsibility === "EXPORTER_PAID"
        ? "EXPORTER"
        : exp.responsibleParty;

    if (effectivePayer === "EXPORTER") {
      hasExplicitExporterExpense = true;
      exporterTotal = exporterTotal.plus(converted);
    } else {
      buyerTotal = buyerTotal.plus(converted);
    }

    expenses.push({
      expenseId: exp.id,
      expenseType: exp.expenseType,
      costBasis: exp.costBasis === "PER_UNIT" ? "PER_UNIT" : "FIXED_ORDER",
      responsibleParty: effectivePayer,
      originalAmount: rawAmount,
      currency: exp.currency,
      totalOrderAmountBase: converted,
      paymentDate: exp.paymentDate ?? null,
    });
  }

  if (
    (freight.responsibility === "EXPORTER_PAID" || freight.responsibility === "SPLIT") &&
    !hasExplicitExporterExpense &&
    !freight.confirmedZeroExporterFreight
  ) {
    missingItems.push(
      `Freight responsibility is ${freight.responsibility}, but no exporter-borne freight expense or confirmed zero-freight flag was provided.`
    );
  }

  if (missingItems.length > 0) {
    return {
      status: "MISSING",
      exporterTotalFreightBase: null,
      buyerPaidTotalFreightBase: null,
      expenses,
      missingItems,
      warnings,
      appliedRates,
    };
  }

  return {
    status: "PASS",
    exporterTotalFreightBase: exporterTotal,
    buyerPaidTotalFreightBase: buyerTotal,
    expenses,
    missingItems,
    warnings,
    appliedRates,
  };
}
