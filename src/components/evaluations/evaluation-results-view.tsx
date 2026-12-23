"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  Edit,
  GitCompare,
  History,
  Info,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Badge,
  DecisionBadge,
  GateBadge,
} from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { InfoTip } from "@/components/ui/tooltip";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import { buildEvaluationPresentation } from "@/modules/decisions/evaluation-presenter";
import type { FullEvaluationResult } from "@/modules/decisions/types";

export interface NormalizedScenarioRow {
  id: string;
  name: string;
  scenarioType: string;
  isRecommended: boolean;
  isFeasible: boolean;
  primaryDecision: string;
  totalOrderValueBase: string | null;
  totalProfitBase: string | null;
  actualMarginPct: string | null;
  feasibleCargoReadyDate: string | null;
  advancePct: string | null;
  peakCashRequirementBase: string | null;
  fundingGapBase: string | null;
  mainBottleneck: string;
}

export interface EvaluationResultsViewProps {
  mode: "real" | "sample";
  evaluationId?: string;
  headerMeta: {
    rfqId?: string;
    rfqNumber: string;
    buyerName: string;
    buyerCountry: string;
    versionNumber: number;
    isLatest: boolean;
    latestVersionId?: string | null;
    createdAt: string | Date;
    freightResponsibility?: string;
    hasLegacyLimitations?: boolean;
  };
  result: FullEvaluationResult;
  scenarios: NormalizedScenarioRow[];
  onReEvaluate?: () => void;
  isReEvaluating?: boolean;
  onOpenCreateScenario?: () => void;
  onOpenHistory?: () => void;
  historyCount?: number;
  onOpenPdf?: () => void;
  aiExplanation?: {
    source: string;
    model?: string | null;
    executiveSummary: string;
    decisionExplanation: string;
    bottleneckAnalysis: string;
    scenarioGuidance: string;
    negotiationSuggestions: string[];
  } | null;
  aiConfigured?: boolean;
  onRegenerateAi?: () => void;
  isRegeneratingAi?: boolean;
  sampleControls?: {
    currentOfferPerUnit: string;
    targetPricePerUnit: string;
    isUpdating: boolean;
    onApplyOfferPerUnit: (price: number) => void;
    onResetSample: () => void;
  };
}

export function EvaluationResultsView({
  mode,
  evaluationId,
  headerMeta,
  result,
  scenarios,
  onReEvaluate,
  isReEvaluating,
  onOpenCreateScenario,
  onOpenHistory,
  historyCount,
  onOpenPdf,
  aiExplanation,
  aiConfigured,
  onRegenerateAi,
  isRegeneratingAi,
  sampleControls,
}: EvaluationResultsViewProps) {
  const [activeTab, setActiveTab] = useState("summary");
  const [showArithmetic, setShowArithmetic] = useState(false);
  const [expandedCalc, setExpandedCalc] = useState(false);
  const [samplePriceDraft, setSamplePriceDraft] = useState(
    sampleControls?.currentOfferPerUnit ?? "480"
  );
  const [showPriceEditor, setShowPriceEditor] = useState(false);

  const pricing = result.pricing;
  const schedule = result.schedule;
  const cashFlow = result.cashFlow;
  const baseCur: CurrencyCode = pricing.baseCurrency;
  const orderCur: CurrencyCode = pricing.orderCurrency;
  const presented = buildEvaluationPresentation({ result });

  // Sync draft input when sample resets or changes externally
  React.useEffect(() => {
    if (sampleControls?.currentOfferPerUnit) {
      setSamplePriceDraft(sampleControls.currentOfferPerUnit);
    }
  }, [sampleControls?.currentOfferPerUnit]);

  const jumpToTarget = (target: typeof presented.primaryActionTarget) => {
    if (target === "SCENARIOS") {
      if (mode === "real" && evaluationId) return; // Uses Link to /scenarios?evaluationId=...
      if (mode === "sample" && sampleControls) {
        sampleControls.onApplyOfferPerUnit(Number(sampleControls.targetPricePerUnit));
        return;
      }
      setActiveTab("scenarios");
    } else if (target === "TERMS") {
      setActiveTab("cashflow");
    } else if (target === "PRODUCTION") {
      setActiveTab("production");
    } else {
      setActiveTab("summary");
    }
  };

  const priceChartData = [
    {
      name: "Exporter Cost",
      value: pricing.totalExporterCostBase ? Number(pricing.totalExporterCostBase) : 0,
      fill: "#64748b",
    },
    {
      name: "Buyer Offer",
      value: pricing.offeredOrderValueBase ? Number(pricing.offeredOrderValueBase) : 0,
      fill: result.commercialStatus === "PASS" ? "#15803d" : "#d97706",
    },
    {
      name: "Target Quote",
      value: pricing.minimumSafeOrderValueBase
        ? Number(pricing.minimumSafeOrderValueBase)
        : 0,
      fill: "#0f766e",
    },
  ];

  const componentBreakdownMap = new Map<string, number>();
  for (const line of pricing.costResolutions) {
    for (const comp of line.componentBreakdownBase) {
      componentBreakdownMap.set(
        comp.category.replace(/_/g, " "),
        (componentBreakdownMap.get(comp.category.replace(/_/g, " ")) ?? 0) +
          Number(comp.amountBase)
      );
    }
    if (Number(line.exporterFreightAllocatedBase) > 0) {
      componentBreakdownMap.set(
        "EXPORTER FREIGHT",
        (componentBreakdownMap.get("EXPORTER FREIGHT") ?? 0) +
          Number(line.exporterFreightAllocatedBase)
      );
    }
  }
  const costBreakdownChartData = Array.from(componentBreakdownMap.entries()).map(
    ([name, value]) => ({ name, value: Math.round(value * 100) / 100 })
  );

  const cashChartData = cashFlow.events.map((e, i) => ({
    idx: i + 1,
    date: e.eventDate,
    label: `${e.eventDate.slice(5)} (${e.direction === "INFLOW" ? "+" : "-"})`,
    balance: Number(e.runningBalanceBase),
  }));

  const resourceChartData = schedule.resourceBreakdown.map((r) => ({
    name: r.resourceName,
    required: Number(r.requiredHours),
    available: Number(r.availableHoursInWindow),
    utilization: Number(r.utilizationPct),
    isBottleneck: r.isBottleneck,
  }));

  const TAB_OPTIONS = [
    { value: "summary", label: "1. Summary & Checks" },
    { value: "commercial", label: "2. Profit & Costs" },
    { value: "production", label: "3. Factory Schedule" },
    { value: "timeline", label: "4. Material & QA" },
    { value: "cashflow", label: "5. Cash Movements" },
    { value: "scenarios", label: `6. Alternatives (${scenarios.length})` },
    { value: "audit", label: "7. Rules & Audit" },
  ];

  const handlePrimarySampleCta = () => {
    if (mode === "sample" && sampleControls) {
      if (result.primaryDecision === "REPRICE") {
        sampleControls.onApplyOfferPerUnit(Number(sampleControls.targetPricePerUnit));
      } else {
        setActiveTab("cashflow");
      }
    }
  };

  return (
    <div className="space-y-5">
      {/* Sample Mode Banner */}
      {mode === "sample" && sampleControls && (
        <Card className="border-amber-200 bg-amber-50/70">
          <CardContent className="p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                <Compass className="h-4 w-4 text-amber-700" />
                <span>Sample order · Changes stay in this example</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setShowPriceEditor((v) => !v)}
                >
                  Try a different price
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={sampleControls.isUpdating}
                  onClick={sampleControls.onResetSample}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset example
                </Button>
                <Button type="button" size="sm" asChild>
                  <Link href="/evaluate/new">Evaluate my own order</Link>
                </Button>
                <Button type="button" size="sm" variant="ghost" asChild>
                  <Link href="/overview">Back to overview</Link>
                </Button>
              </div>
            </div>

            {showPriceEditor && (
              <div className="flex flex-wrap items-end gap-2 border-t border-amber-200/80 pt-3 text-xs">
                <div className="space-y-1">
                  <label htmlFor="sample-price-input" className="block font-medium text-amber-950">
                    Test buyer offer per part (INR)
                  </label>
                  <Input
                    id="sample-price-input"
                    type="number"
                    min="1"
                    step="1"
                    className="w-40 bg-white"
                    value={samplePriceDraft}
                    onChange={(e) => setSamplePriceDraft(e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={sampleControls.isUpdating || Number(samplePriceDraft) <= 0}
                  onClick={() => sampleControls.onApplyOfferPerUnit(Number(samplePriceDraft))}
                >
                  {sampleControls.isUpdating ? "Recalculating..." : "Recalculate example"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={sampleControls.isUpdating}
                  onClick={() =>
                    sampleControls.onApplyOfferPerUnit(Number(sampleControls.targetPricePerUnit))
                  }
                >
                  Compare at ₹{Number(sampleControls.targetPricePerUnit).toFixed(0)} per part
                </Button>
                <span className="text-[11px] text-amber-900">
                  Evaluated via Meridia&apos;s live backend engines without writing to any company record.
                </span>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Archived Version Warning Banner */}
      {mode === "real" && !headerMeta.isLatest && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          <span>
            You are inspecting <strong>archived evaluation v{headerMeta.versionNumber}</strong>. Historical figures reflect the rules and FX rates locked at that version.
          </span>
          {headerMeta.latestVersionId && (
            <Button size="sm" variant="outline" asChild>
              <Link href={`/evaluations/${headerMeta.latestVersionId}`}>
                View latest version
              </Link>
            </Button>
          )}
        </div>
      )}

      {/* Hero Recommendation Card (Full Width — Answers What / Why / What If) */}
      <Card className="border-slate-200">
        <CardContent className="p-5 space-y-4">
          {/* Context Row */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <DecisionBadge decision={result.primaryDecision} size="lg" />
            <span className="font-bold text-slate-900">{headerMeta.rfqNumber}</span>
            <span>·</span>
            <span className="font-medium text-slate-800">
              {headerMeta.buyerName} ({headerMeta.buyerCountry})
            </span>
            <Badge className="bg-slate-100 text-slate-700 border-slate-200">
              v{headerMeta.versionNumber}
            </Badge>
            {pricing.withinApprovedTolerance && (
              <Badge className="bg-amber-50 text-amber-800 border-amber-300">
                Within approved tolerance
              </Badge>
            )}
            <span className="text-slate-400">
              Evaluated {formatDisplayDate(headerMeta.createdAt)}
            </span>
          </div>

          {/* 1. What should I do? */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Recommended Decision
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              {presented.headline}
            </h1>
          </div>

          {/* 2. Why? + Every Blocker Visible Before Expanding */}
          <div className="space-y-2.5 max-w-4xl">
            <p className="text-sm text-slate-700 leading-relaxed">{presented.whyText}</p>

            {presented.blockingReasons.length > 0 && (
              <div className="rounded-md border border-slate-200 bg-slate-50/80 p-3 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  {presented.blockingReasons.length === 1
                    ? "Blocking Check"
                    : `All Blocking Checks (${presented.blockingReasons.length})`}
                </div>
                {presented.blockingReasons.map((b, i) => (
                  <div key={i} className="flex items-start gap-2 text-xs text-slate-800">
                    <XCircle className="h-3.5 w-3.5 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">{b.title}:</span> {b.explanation}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 3. What happens if I change it? */}
            <div className="flex items-start gap-2 text-xs text-teal-900 bg-teal-50/60 border border-teal-200/70 rounded-md px-3 py-2">
              <Info className="h-4 w-4 text-teal-700 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Impact of change: </span>
                {presented.impactNote}
              </div>
            </div>
          </div>

          {/* Action Row (Positioned cleanly below copy so recommendation spans full width) */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              {mode === "sample" ? (
                <Button
                  type="button"
                  disabled={sampleControls?.isUpdating}
                  onClick={handlePrimarySampleCta}
                >
                  {result.primaryDecision === "REPRICE" && sampleControls
                    ? `Compare at ₹${Number(sampleControls.targetPricePerUnit).toFixed(0)} per part`
                    : presented.primaryActionLabel}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              ) : presented.primaryActionTarget === "SCENARIOS" && evaluationId ? (
                <Button asChild>
                  <Link href={`/scenarios?evaluationId=${evaluationId}`}>
                    {presented.primaryActionLabel}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              ) : presented.primaryActionTarget === "EDIT_RFQ" && headerMeta.rfqId ? (
                <Button asChild>
                  <Link href={`/rfqs/${headerMeta.rfqId}`}>
                    {presented.primaryActionLabel}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              ) : (
                <Button onClick={() => jumpToTarget(presented.primaryActionTarget)}>
                  {presented.primaryActionLabel}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setActiveTab("commercial");
                  setShowArithmetic(true);
                  setExpandedCalc(true);
                }}
              >
                <Calculator className="h-3.5 w-3.5" />
                See calculation
              </Button>
            </div>

            {mode === "real" ? (
              <div className="flex flex-wrap items-center gap-2">
                {headerMeta.rfqId && (
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/rfqs/${headerMeta.rfqId}`}>
                      <Edit className="h-3.5 w-3.5" />
                      Edit inputs
                    </Link>
                  </Button>
                )}
                {onReEvaluate && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isReEvaluating}
                    onClick={onReEvaluate}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isReEvaluating ? "animate-spin" : ""}`}
                    />
                    Re-evaluate
                  </Button>
                )}
                {onOpenCreateScenario && (
                  <Button variant="outline" size="sm" onClick={onOpenCreateScenario}>
                    <Plus className="h-3.5 w-3.5" />
                    Create scenario
                  </Button>
                )}
                {onOpenHistory && (
                  <Button variant="outline" size="sm" onClick={onOpenHistory}>
                    <History className="h-3.5 w-3.5" />
                    History ({historyCount ?? 1})
                  </Button>
                )}
                {onOpenPdf && (
                  <Button variant="secondary" size="sm" onClick={onOpenPdf}>
                    <Download className="h-3.5 w-3.5" />
                    Download PDF
                  </Button>
                )}
              </div>
            ) : (
              <span className="text-[11px] text-slate-500">
                Sample mode: PDF export and version history become available when you evaluate your own order.
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 3 Readable Outcome Groups: Profit, Delivery, Cash */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* PROFIT */}
        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-semibold text-slate-900">
              Profit & Price
            </CardTitle>
            <GateBadge status={result.commercialStatus} />
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Offered order value</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums text-right">
                {presented.profitCard.offeredValueText}
                {presented.profitCard.offeredPerUnitText && (
                  <span className="block text-[11px] font-normal text-slate-500">
                    ({presented.profitCard.offeredPerUnitText})
                  </span>
                )}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Exporter-borne cost</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums text-right">
                {presented.profitCard.exporterCostText}
                {presented.profitCard.exporterCostPerUnitText && (
                  <span className="block text-[11px] font-normal text-slate-500">
                    ({presented.profitCard.exporterCostPerUnitText})
                  </span>
                )}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Estimated profit</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {presented.profitCard.estimatedProfitText}
              </span>
            </div>
            <div className="flex justify-between border-t border-slate-100 pt-2">
              <span className="text-slate-500">Actual vs target margin</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums text-right">
                {presented.profitCard.actualMarginText} vs {presented.profitCard.targetMarginText}
                <span className="block text-[11px] font-normal text-slate-500">
                  {presented.profitCard.marginGapPpText}
                </span>
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Minimum price for target</span>
              <span className="font-mono font-bold text-teal-800 tabular-nums text-right">
                {presented.profitCard.targetQuoteText}
                {presented.profitCard.targetQuotePerUnitText && (
                  <span className="block text-[11px] font-normal text-teal-700">
                    ({presented.profitCard.targetQuotePerUnitText})
                  </span>
                )}
              </span>
            </div>

            {presented.profitCard.withinTolerance && (
              <div className="rounded border border-amber-200 bg-amber-50/70 px-2.5 py-2 text-[11px] text-amber-950 space-y-0.5">
                <div className="font-semibold">
                  Within approved tolerance (Threshold: {presented.profitCard.thresholdMarginText})
                </div>
                <div>
                  Order concession: {presented.profitCard.concessionBaseText} · Cap:{" "}
                  {presented.profitCard.concessionCapText}
                </div>
                <div>Increase required for approval: {formatMoney(0, orderCur)}</div>
                <div>Increase to reach target: {presented.profitCard.increaseToTargetText}</div>
              </div>
            )}

            {presented.profitCard.arithmeticFormula && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowArithmetic((v) => !v)}
                  className="text-[11px] font-medium text-teal-700 hover:underline"
                >
                  {showArithmetic ? "Hide margin arithmetic" : "Show margin arithmetic"}
                </button>
                {showArithmetic && (
                  <div className="mt-1.5 rounded bg-slate-50 border border-slate-200 px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                    {presented.profitCard.arithmeticFormula}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* DELIVERY */}
        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-semibold text-slate-900">
              Delivery & Schedule
            </CardTitle>
            <GateBadge status={result.deadlineStatus} />
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Requested cargo-ready</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {presented.deliveryCard.requestedDateText}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Projected achievable date</span>
              <span
                className={`font-bold tabular-nums ${
                  presented.deliveryCard.isLate
                    ? "text-orange-700"
                    : presented.deliveryCard.isMissing
                    ? "text-slate-500"
                    : "text-emerald-700"
                }`}
              >
                {presented.deliveryCard.feasibleDateText}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Schedule margin / delay</span>
              <span className="font-medium text-slate-800 tabular-nums">
                {presented.deliveryCard.varianceText}
              </span>
            </div>
            <div className="border-t border-slate-100 pt-2 text-[11px] text-slate-600 leading-relaxed">
              <span className="font-semibold text-slate-700">Schedule driver: </span>
              {presented.deliveryCard.bottleneckText}
            </div>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setActiveTab("timeline")}
                className="text-[11px] font-medium text-teal-700 hover:underline"
              >
                View factory & QA schedule →
              </button>
            </div>
          </CardContent>
        </Card>

        {/* CASH */}
        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-semibold text-slate-900">
              Cash & Working Capital
            </CardTitle>
            <GateBadge status={result.workingCapitalStatus} />
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500 flex items-center gap-1">
                Peak cash you must fund
                <InfoTip text="Maximum cumulative cash deficit across dated inflows and outflows; separate from accounting exporter cost." />
              </span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {presented.cashCard.peakCashText}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Date of peak deficit</span>
              <span className="font-medium text-slate-800 tabular-nums">
                {presented.cashCard.peakDateText}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Uncommitted funds pool</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {presented.cashCard.uncommittedFundsText}
              </span>
            </div>
            <div className="flex justify-between border-t border-slate-100 pt-2">
              <span className="text-slate-500">Funding gap</span>
              <span
                className={`font-mono font-bold tabular-nums ${
                  presented.cashCard.isMissing
                    ? "text-slate-500"
                    : presented.cashCard.hasGap
                    ? "text-blue-700"
                    : "text-emerald-700"
                }`}
              >
                {presented.cashCard.fundingGapText}
              </span>
            </div>
            <div className="text-[11px] text-slate-600">
              <span className="font-semibold text-slate-700">Buyer advance: </span>
              {presented.cashCard.advanceSummaryText}
            </div>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setActiveTab("cashflow")}
                className="text-[11px] font-medium text-teal-700 hover:underline"
              >
                View dated cash movements →
              </button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Responsive 7 Analysis Areas (Select on < md, Wrap Tabs on md+) */}
      <div className="md:hidden">
        <label
          htmlFor="section-switcher"
          className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
        >
          Analysis Section
        </label>
        <Select
          id="section-switcher"
          value={activeTab}
          onChange={(e) => setActiveTab(e.target.value)}
        >
          {TAB_OPTIONS.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Select>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="hidden md:inline-flex">
          {TAB_OPTIONS.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* TAB 1: SUMMARY & CHECKS */}
        <TabsContent value="summary" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Gate-by-Gate Assessment</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {[
                    { label: "Data Completeness", status: result.dataCompletenessStatus },
                    { label: "Commercial Margin", status: result.commercialStatus },
                    { label: "Production Capacity", status: result.productionStatus },
                    { label: "Raw Materials", status: result.materialStatus },
                    { label: "Cargo-Ready Date", status: result.deadlineStatus },
                    { label: "Working Capital", status: result.workingCapitalStatus },
                  ].map((g) => (
                    <div
                      key={g.label}
                      className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2"
                    >
                      <span className="text-xs font-medium text-slate-700">{g.label}</span>
                      <GateBadge status={g.status} />
                    </div>
                  ))}
                </div>

                <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
                  {result.reasons.map((r, idx) => (
                    <div key={idx} className="py-2.5 flex items-start gap-2.5">
                      {r.severity === "BLOCKING" ? (
                        <XCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                      ) : r.severity === "PASS" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <div className="space-y-0.5 text-xs">
                        <div className="font-semibold text-slate-900">
                          {r.title}{" "}
                          <span className="text-[10px] font-normal text-slate-400">
                            [{r.domain}]
                          </span>
                        </div>
                        <div className="text-slate-600">{r.explanation}</div>
                        {r.correctiveAction && (
                          <div className="text-teal-800 font-medium">
                            Next step: {r.correctiveAction}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-teal-700" />
                  Negotiation Guidance
                </CardTitle>
                <Badge className="bg-slate-100 text-slate-600 border-slate-200">
                  {aiExplanation?.source === "LLM"
                    ? `AI (${aiExplanation.model})`
                    : "Deterministic"}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {aiExplanation ? (
                  <>
                    <ul className="list-disc pl-4 space-y-1.5 text-slate-700">
                      {aiExplanation.negotiationSuggestions.map((s, idx) => (
                        <li key={idx}>{s}</li>
                      ))}
                    </ul>
                    <div className="rounded bg-slate-50 border border-slate-100 p-2.5 text-[11px] text-slate-600">
                      {aiExplanation.scenarioGuidance}
                    </div>
                  </>
                ) : (
                  <p className="text-slate-500">No guidance generated.</p>
                )}

                {mode === "real" && onRegenerateAi && (
                  <div className="border-t border-slate-100 pt-3 space-y-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      disabled={isRegeneratingAi}
                      onClick={onRegenerateAi}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {isRegeneratingAi
                        ? "Generating..."
                        : aiConfigured
                        ? "Regenerate with Configured LLM"
                        : "Refresh Deterministic Brief"}
                    </Button>
                    {!aiConfigured && (
                      <div className="text-[11px] text-slate-400">
                        LLM API key not configured; using authoritative deterministic explanations.
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 2: PROFIT & COSTS */}
        <TabsContent value="commercial" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>
                  Cost vs Buyer Offer vs Target Quote ({baseCur})
                </CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={priceChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <RechartsTooltip formatter={(v) => formatMoney(Number(v), baseCur)} />
                    <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                      {priceChartData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Exporter-Borne Cost Breakdown ({baseCur})</CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={costBreakdownChartData} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 10 }} />
                    <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 10 }} />
                    <RechartsTooltip formatter={(v) => formatMoney(Number(v), baseCur)} />
                    <Bar dataKey="value" fill="#0f766e" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Line-Item Pricing & Policy Breakdown</CardTitle>
              <button
                type="button"
                onClick={() => setExpandedCalc((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
              >
                {expandedCalc ? (
                  <>
                    Hide calculation rules <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    How was this calculated? <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            </CardHeader>
            {expandedCalc && (
              <div className="border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs text-slate-700 space-y-1.5">
                <div>
                  <strong>Margin Formula:</strong> Margin = (Selling Price − Exporter-Borne Cost) ÷ Selling Price. Target quote = Total Exporter Cost ÷ (1 − Target Margin), rounded upward only at final currency precision.
                </div>
                <div>
                  <strong>Freight Rule:</strong> Responsibility is {headerMeta.freightResponsibility ?? "BUYER_PAID"}. Exporter-borne freight included: {formatMoney(pricing.totalExporterFreightBase, baseCur)}. Buyer-paid freight excluded: {formatMoney(pricing.totalBuyerPaidFreightBase, baseCur)}.
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <div>
                    <strong>Order concession against target:</strong>{" "}
                    {pricing.orderConcessionBase !== null
                      ? formatMoney(pricing.orderConcessionBase, baseCur)
                      : "Unavailable"}
                    {pricing.policySnapshot?.maxOrderConcessionBase
                      ? ` (Cap: ${formatMoney(pricing.policySnapshot.maxOrderConcessionBase, baseCur)})`
                      : " (Uncapped)"}
                  </div>
                  <div>
                    <strong>Increase required for approval:</strong>{" "}
                    {pricing.increaseRequiredForApprovalOrder !== null
                      ? formatMoney(pricing.increaseRequiredForApprovalOrder, orderCur)
                      : "Unavailable"}
                  </div>
                  <div>
                    <strong>Increase to reach target:</strong>{" "}
                    {pricing.increaseToReachTargetOrder !== null
                      ? formatMoney(pricing.increaseToReachTargetOrder, orderCur)
                      : "Unavailable"}
                  </div>
                </div>
              </div>
            )}
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Line / Product</th>
                    <th className="px-4 py-2.5 text-right">Qty</th>
                    <th className="px-4 py-2.5 text-right">Unit Cost ({baseCur})</th>
                    <th className="px-4 py-2.5 text-right">Target Quote ({orderCur})</th>
                    <th className="px-4 py-2.5 text-right">Offered ({orderCur})</th>
                    <th className="px-4 py-2.5 text-right">Profit ({baseCur})</th>
                    <th className="px-4 py-2.5 text-right">Margin</th>
                    <th className="px-4 py-2.5 text-right">To Target</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pricing.lineResults.map((l) => (
                    <tr key={l.lineItemId}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {l.productName}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {l.quantity} {l.unit}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatMoney(l.unitExporterCostBase, baseCur)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-teal-800">
                        {formatMoney(l.minimumSafeUnitPriceOrder, orderCur)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {l.buyerOfferedUnitPriceOrder
                          ? formatMoney(l.buyerOfferedUnitPriceOrder, orderCur)
                          : "Awaiting input"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {l.estimatedProfitBase
                          ? formatMoney(l.estimatedProfitBase, baseCur)
                          : "Awaiting input"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {l.actualMarginPct !== null
                          ? formatPct(l.actualMarginPct, 2)
                          : "Awaiting input"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {l.requiredPriceIncreaseOrder &&
                        Number(l.requiredPriceIncreaseOrder) > 0
                          ? `+${formatMoney(l.requiredPriceIncreaseOrder, orderCur)}`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 3: FACTORY SCHEDULE */}
        <TabsContent value="production" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Resource Hours: Required vs Available in Window</CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={resourceChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <RechartsTooltip />
                    <Bar dataKey="required" name="Required Hrs" fill="#ea580c" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="available" name="Available Hrs" fill="#0f766e" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Production Capacity Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Required Production Hours</span>
                  <span className="font-mono font-semibold">{schedule.totalRequiredHours} hrs</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Available Hours in Window</span>
                  <span className="font-mono font-semibold">{schedule.totalAvailableHoursInWindow} hrs</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Overall Window Utilization</span>
                  <span className="font-mono font-semibold">{schedule.overallUtilizationPct}%</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Capacity Shortage</span>
                  <span className="font-mono font-semibold text-orange-700">
                    {schedule.capacityShortageHours} hrs
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-slate-500">Limiting Resource</span>
                  <span className="font-semibold text-slate-900">
                    {schedule.bottleneckResourceName ?? "None"}
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Resource Breakdown</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Resource</th>
                    <th className="px-4 py-2.5 text-right">Required</th>
                    <th className="px-4 py-2.5 text-right">Committed</th>
                    <th className="px-4 py-2.5 text-right">Net Avail</th>
                    <th className="px-4 py-2.5 text-right">Load</th>
                    <th className="px-4 py-2.5">Projected Window</th>
                    <th className="px-4 py-2.5 text-right">Shortage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {schedule.resourceBreakdown.map((r) => (
                    <tr key={r.resourceId}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {r.resourceName}{" "}
                        {r.isBottleneck && (
                          <Badge className="ml-1 bg-orange-50 text-orange-800 border-orange-200">
                            Bottleneck
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {r.requiredHours}h
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                        {r.committedHoursInWindow}h
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {r.availableHoursInWindow}h
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {r.utilizationPct}%
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-600">
                        {formatDisplayDate(r.startDate)} → {formatDisplayDate(r.completionDate)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700">
                        {Number(r.shortageHours) > 0 ? `${r.shortageHours}h` : "0.00"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 4: MATERIAL & QA TIMELINE */}
        <TabsContent value="timeline" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Order Execution & Cargo-Ready Milestones</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
                <div className="rounded border border-slate-200 p-2.5">
                  <div className="text-slate-500">Order Confirm</div>
                  <div className="font-semibold mt-0.5">{formatDisplayDate(schedule.orderConfirmDate)}</div>
                </div>
                <div className="rounded border border-slate-200 p-2.5">
                  <div className="text-slate-500">Material Ready</div>
                  <div className="font-semibold mt-0.5">{formatDisplayDate(schedule.materialReadyDate)}</div>
                </div>
                <div className="rounded border border-slate-200 p-2.5">
                  <div className="text-slate-500">Production Done</div>
                  <div className="font-semibold mt-0.5">{formatDisplayDate(schedule.productionCompletionDate)}</div>
                </div>
                <div className="rounded border border-slate-200 p-2.5">
                  <div className="text-slate-500">QA Done</div>
                  <div className="font-semibold mt-0.5">{formatDisplayDate(schedule.qaCompletionDate)}</div>
                </div>
                <div className="rounded border border-slate-200 p-2.5">
                  <div className="text-slate-500">Projected Cargo-Ready</div>
                  <div className="font-bold text-teal-800 mt-0.5">
                    {formatDisplayDate(schedule.feasibleCargoReadyDate)}
                  </div>
                </div>
                <div className="rounded border border-slate-200 p-2.5">
                  <div className="text-slate-500">Requested Deadline</div>
                  <div className="font-semibold mt-0.5">{formatDisplayDate(schedule.requestedCargoReadyDate)}</div>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                {schedule.timeline.map((seg, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-teal-600" />
                      <span className="font-semibold text-slate-800">{seg.label}</span>
                    </div>
                    <div className="font-mono text-slate-600 tabular-nums">
                      {formatDisplayDate(seg.startDate)} → {formatDisplayDate(seg.endDate)} ({seg.durationDays}d)
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Raw Material Readiness</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Material</th>
                    <th className="px-4 py-2.5 text-right">Required</th>
                    <th className="px-4 py-2.5 text-right">Available</th>
                    <th className="px-4 py-2.5 text-right">Shortfall</th>
                    <th className="px-4 py-2.5">Ready Date</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {schedule.materialAssessments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        No explicit raw material requirement rows attached ({schedule.materialCoverageMode === "UNREVIEWED_ASSUMED" ? "assumed stock on order" : "explicitly confirmed"}).
                      </td>
                    </tr>
                  ) : (
                    schedule.materialAssessments.map((m, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{m.materialName}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{m.requiredQty}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{m.availableQty}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{m.shortfallQty}</td>
                        <td className="px-4 py-2.5 tabular-nums">{formatDisplayDate(m.readyDate)}</td>
                        <td className="px-4 py-2.5">
                          <GateBadge status={m.status} />
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{m.note}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 5: CASH MOVEMENTS */}
        <TabsContent value="cashflow" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5">
                  Chronological Running Cash Balance ({baseCur})
                  <InfoTip text={cashFlow.sameDayOrderingAssumption} />
                </CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={cashChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <ReferenceLine y={0} stroke="#dc2626" strokeDasharray="4 4" />
                    <RechartsTooltip formatter={(v) => formatMoney(Number(v), baseCur)} />
                    <Area type="monotone" dataKey="balance" stroke="#1d4ed8" fill="#dbeafe" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Cash Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Total Buyer Inflows</span>
                  <span className="font-mono font-semibold text-emerald-700">
                    {formatMoney(cashFlow.totalInflowsBase, baseCur)}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Total Cash Outflows</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatMoney(cashFlow.totalOutflowsBase, baseCur)}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Peak Cash Deficit</span>
                  <span className="font-mono font-bold text-red-700">
                    {formatMoney(cashFlow.peakCashRequirementBase, baseCur)}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Peak Deficit Date</span>
                  <span className="font-medium">{formatDisplayDate(cashFlow.peakCashDate)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Uncommitted WC Pool</span>
                  <span className="font-mono font-semibold">
                    {formatMoney(cashFlow.availableUncommittedWcBase, baseCur)}
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-slate-500">Funding Gap</span>
                  <span className="font-mono font-bold text-blue-700">
                    {formatMoney(cashFlow.fundingGapBase, baseCur)}
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Chronological Cash Movement Ledger</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5">Flow</th>
                    <th className="px-4 py-2.5">Event Description</th>
                    <th className="px-4 py-2.5 text-right">Amount ({baseCur})</th>
                    <th className="px-4 py-2.5 text-right">Running Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cashFlow.events.map((ce, i) => (
                    <tr key={i}>
                      <td className="px-4 py-2.5 tabular-nums">{formatDisplayDate(ce.eventDate)}</td>
                      <td className="px-4 py-2.5">
                        <Badge
                          className={
                            ce.direction === "INFLOW"
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                              : "bg-slate-100 text-slate-700 border-slate-200"
                          }
                        >
                          {ce.direction}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-slate-800">{ce.description}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {ce.direction === "INFLOW" ? "+" : "−"}
                        {formatMoney(ce.amountBaseCurrency, baseCur)}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${
                          Number(ce.runningBalanceBase) < 0 ? "text-red-700" : "text-slate-900"
                        }`}
                      >
                        {formatMoney(ce.runningBalanceBase, baseCur)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 6: ALTERNATIVES */}
        <TabsContent value="scenarios" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              Every scenario re-runs pricing, production scheduling, and chronological cash flow using this version&apos;s locked rules.
            </p>
            <div className="flex items-center gap-2">
              {mode === "real" && evaluationId && (
                <Button variant="outline" size="sm" asChild>
                  <Link href={`/scenarios?evaluationId=${evaluationId}`}>
                    <GitCompare className="h-3.5 w-3.5" />
                    Side-by-side comparison
                  </Link>
                </Button>
              )}
              {mode === "real" && onOpenCreateScenario && (
                <Button size="sm" onClick={onOpenCreateScenario}>
                  <Plus className="h-3.5 w-3.5" />
                  Create custom scenario
                </Button>
              )}
            </div>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Scenario</th>
                    <th className="px-4 py-2.5">Decision</th>
                    <th className="px-4 py-2.5 text-right">Order Value</th>
                    <th className="px-4 py-2.5 text-right">Profit</th>
                    <th className="px-4 py-2.5 text-right">Margin</th>
                    <th className="px-4 py-2.5">Cargo-Ready</th>
                    <th className="px-4 py-2.5 text-right">Advance</th>
                    <th className="px-4 py-2.5 text-right">Peak Cash</th>
                    <th className="px-4 py-2.5 text-right">Funding Gap</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr className="bg-slate-50/70 font-medium">
                    <td className="px-4 py-3 text-slate-900">Baseline (Current Offer)</td>
                    <td className="px-4 py-3">
                      <DecisionBadge decision={result.primaryDecision} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {pricing.offeredOrderValueBase
                        ? formatMoney(pricing.offeredOrderValueBase, baseCur, { compact: true })
                        : "Awaiting"}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {pricing.estimatedProfitBase
                        ? formatMoney(pricing.estimatedProfitBase, baseCur, { compact: true })
                        : "Awaiting"}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {pricing.actualMarginPct !== null
                        ? formatPct(pricing.actualMarginPct)
                        : "Awaiting"}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatDisplayDate(schedule.feasibleCargoReadyDate)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {cashFlow.advancePct}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatMoney(cashFlow.peakCashRequirementBase, baseCur, { compact: true })}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatMoney(cashFlow.fundingGapBase, baseCur, { compact: true })}
                    </td>
                  </tr>

                  {scenarios.map((sc) => (
                    <tr key={sc.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <span>{sc.name}</span>
                          {sc.isFeasible && (
                            <Badge className="bg-emerald-50 text-emerald-800 border-emerald-200">
                              All checks pass
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 max-w-xs truncate">
                          {sc.mainBottleneck}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <DecisionBadge decision={sc.primaryDecision} />
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatMoney(sc.totalOrderValueBase, baseCur, { compact: true })}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatMoney(sc.totalProfitBase, baseCur, { compact: true })}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {sc.actualMarginPct ? formatPct(sc.actualMarginPct) : "—"}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {formatDisplayDate(sc.feasibleCargoReadyDate)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {sc.advancePct ?? "0"}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatMoney(sc.peakCashRequirementBase, baseCur, { compact: true })}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatMoney(sc.fundingGapBase, baseCur, { compact: true })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 7: RULES & AUDIT */}
        <TabsContent value="audit" className="space-y-4">
          {headerMeta.hasLegacyLimitations && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              Legacy snapshot notice: Some company profile fields were not captured when this version was originally saved and are shown with explicit fallbacks rather than substituting current settings.
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Applied Key Assumptions & Policy Snapshot</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-slate-700">
                {(result.keyAssumptions || []).map((a, i) => (
                  <div key={i} className="rounded border border-slate-100 bg-slate-50 px-3 py-2">
                    {a}
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Exchange Rates & Cost Sources Snapshotted</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-800 mb-1">Exchange Rates Used</div>
                  {result.appliedRatesSnapshot.length === 0 ? (
                    <div className="text-slate-500">All amounts in base currency ({baseCur}).</div>
                  ) : (
                    result.appliedRatesSnapshot.map((r, i) => (
                      <div key={i} className="flex justify-between py-1 border-b border-slate-100">
                        <span>
                          {r.pair} {r.isInverse ? "(inverse)" : ""}
                        </span>
                        <span className="font-mono">
                          {r.rate} ({r.effectiveDate})
                        </span>
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <div className="font-semibold text-slate-800 mb-1">Cost Source Methods</div>
                  {pricing.costResolutions.map((c) => (
                    <div
                      key={c.lineItemId}
                      className="flex justify-between py-1 border-b border-slate-100"
                    >
                      <span>{c.productName}</span>
                      <span className="font-mono">
                        {c.methodUsed} ({c.sourceRecordIds.length} rec)
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
