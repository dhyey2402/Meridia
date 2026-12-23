"use client";

import React, { useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp } from "lucide-react";
import { formatMoney, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type { RfqWizardInitialData } from "@/components/forms/rfq-wizard";

export interface WizardIssue {
  step: number;
  label: string;
  detail: string;
}

export function RfqSummaryRail({
  form,
  products,
  baseCurrency,
  issues,
  currencyChangedWarning,
  onDismissCurrencyWarning,
  onJumpToStep,
}: {
  form: RfqWizardInitialData;
  products: Array<{ id: string; sku: string; name: string }>;
  baseCurrency: CurrencyCode;
  issues: WizardIssue[];
  currencyChangedWarning: boolean;
  onDismissCurrencyWarning: () => void;
  onJumpToStep: (step: number) => void;
}) {
  const [mobileExpanded, setMobileExpanded] = useState(false);

  const offeredTotal = form.lineItems.reduce((acc, li) => {
    const q = Number(li.quantity || 0);
    const p = Number(li.buyerOfferedPrice || 0);
    if (q > 0 && p > 0) return acc + q * p;
    return acc;
  }, 0);

  const hasAnyOffer = form.lineItems.some((l) => l.buyerOfferedPrice.trim() !== "");
  const milestonePctSum = form.paymentTerms.milestones.reduce(
    (acc, m) => acc + (Number(m.percentage) || 0),
    0
  );
  const usesFixed = form.paymentTerms.milestones.some(
    (m) => m.fixedAmount.trim() !== ""
  );
  const fixedSum = form.paymentTerms.milestones.reduce(
    (acc, m) => acc + (Number(m.fixedAmount) || 0),
    0
  );

  const body = (
    <div className="space-y-3 text-xs">
      {currencyChangedWarning && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-amber-900 space-y-1">
          <div className="font-semibold">
            Currency switched to {form.orderCurrency}
          </div>
          <p className="text-[11px]">
            Review buyer unit prices, freight expenses, and FX rate availability for {form.orderCurrency}.
          </p>
          <button
            type="button"
            onClick={onDismissCurrencyWarning}
            className="text-[11px] font-medium text-amber-800 underline"
          >
            Dismiss notice
          </button>
        </div>
      )}

      <div className="space-y-1.5 border-b border-slate-100 pb-2.5">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Buyer</span>
          <span className="font-medium text-slate-900 text-right truncate">
            {form.buyerName ? `${form.buyerName} (${form.buyerCountry || "—"})` : "Not entered"}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Order total</span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {hasAnyOffer
              ? formatMoney(offeredTotal, form.orderCurrency)
              : "Awaiting offer"}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Cargo-ready target</span>
          <span className="font-medium text-slate-800 tabular-nums">
            {form.requestedCargoReadyDate
              ? formatDisplayDate(form.requestedCargoReadyDate)
              : "Not set"}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Products</span>
          <span className="font-medium text-slate-800 text-right">
            {form.lineItems.length} line(s)
            {form.lineItems[0]?.productId
              ? ` · ${products.find((p) => p.id === form.lineItems[0]?.productId)?.sku ?? ""}`
              : ""}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Shipping</span>
          <span className="font-medium text-slate-800">
            {form.freight.responsibility.replace(/_/g, " ")} (
            {form.freight.expenses.length} item)
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Payment receipts</span>
          <span className="font-mono font-medium text-slate-800 tabular-nums">
            {usesFixed
              ? formatMoney(fixedSum, form.orderCurrency)
              : `${milestonePctSum.toFixed(1)}%`}
          </span>
        </div>
        {form.availableWorkingCapitalOverride && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">WC override</span>
            <span className="font-mono font-medium text-slate-800 tabular-nums">
              {formatMoney(form.availableWorkingCapitalOverride, baseCurrency)}
            </span>
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="font-semibold text-slate-800">
          Items to check ({issues.length})
        </div>
        {issues.length === 0 ? (
          <div className="flex items-start gap-1.5 text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>Core inputs ready to review and evaluate.</span>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {issues.map((iss, i) => (
              <li
                key={i}
                className="flex items-start justify-between gap-2 rounded border border-amber-200/80 bg-amber-50/60 px-2.5 py-1.5"
              >
                <div className="flex items-start gap-1.5 text-amber-950">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600 mt-0.5" />
                  <div>
                    <div className="font-medium">{iss.label}</div>
                    <div className="text-[11px] text-amber-800">{iss.detail}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onJumpToStep(iss.step)}
                  className="shrink-0 text-[11px] font-semibold text-teal-800 hover:underline"
                >
                  Step {iss.step}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile Collapsible Summary */}
      <div className="lg:hidden rounded-lg border border-slate-200 bg-white">
        <button
          type="button"
          onClick={() => setMobileExpanded((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-xs font-semibold text-slate-900"
        >
          <span>
            Order summary · {form.orderCurrency}{" "}
            {hasAnyOffer ? formatMoney(offeredTotal, form.orderCurrency) : "Awaiting offer"}
            {issues.length > 0 ? ` · ${issues.length} item(s) to check` : ""}
          </span>
          {mobileExpanded ? (
            <ChevronUp className="h-4 w-4 text-slate-500" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-500" />
          )}
        </button>
        {mobileExpanded && <div className="border-t border-slate-100 p-4">{body}</div>}
      </div>

      {/* Desktop Persistent Summary Rail */}
      <div className="hidden lg:block sticky top-20 rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Order Facts Summary
        </div>
        {body}
      </div>
    </>
  );
}
