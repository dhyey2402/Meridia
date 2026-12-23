"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Circle,
  Compass,
  Factory,
  FileText,
  IndianRupee,
  Plus,
  RefreshCw,
  RotateCcw,
  TrendingUp,
  X,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { Badge, DecisionBadge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { InfoTip } from "@/components/ui/tooltip";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type { SampleEvaluationPayload } from "@/modules/sample/sample-order";

const DECISION_COLORS: Record<string, string> = {
  ACCEPT: "#15803d",
  REPRICE: "#d97706",
  CHANGE_DATE: "#ea580c",
  CHANGE_TERMS: "#2563eb",
  NEED_INPUT: "#64748b",
};

interface AttentionQueueItem {
  rfqId: string;
  evaluationId: string | null;
  rfqNumber: string;
  buyerName: string;
  orderCurrency: CurrencyCode;
  orderValueOrder: string | null;
  requestedCargoReadyDate: string;
  recommendation: string;
  mainReason: string;
  nextActionLabel: string;
  nextActionHref: string;
}

interface DashboardData {
  metrics: {
    totalRfqs: number;
    unfilteredTotalRfqs: number;
    unfilteredDraftCount: number;
    unfilteredEvaluatedCount: number;
    evaluatedCount: number;
    awaitingCount: number;
    decisionCounts: Record<string, number>;
    totalEvaluatedValueBase: string;
    avgMarginPct: string | null;
    totalHypotheticalPeakWcBase: string;
    availableWorkingCapitalBase: string;
    confirmedCommittedHours: string;
    monthlyEffectiveCapacityHours: string;
    confirmedUtilizationPct: string;
  };
  setupStatus: {
    rulesConfigured: boolean;
    machinesCount: number;
    productsCount: number;
    productsWithCostCount: number;
    evaluatedCount: number;
    draftCount: number;
    latestProductId: string | null;
  };
  attentionQueue: AttentionQueueItem[];
  charts: {
    decisionDistribution: Array<{ decision: string; count: number }>;
    valueTrend: Array<{ month: string; valueBase: number; count: number }>;
    bottleneckSummary: Array<{ category: string; count: number }>;
  };
  recentEvaluations: Array<{
    evaluationId: string;
    rfqId: string;
    rfqNumber: string;
    buyerName: string;
    buyerCountry: string;
    orderCurrency: CurrencyCode;
    versionNumber: number;
    primaryDecision: string;
    offeredOrderValueBase: string | null;
    actualMarginPct: string | null;
    feasibleCargoReadyDate: string | null;
    requestedCargoReadyDate: string;
    peakCashRequirementBase: string | null;
    fundingGapBase: string | null;
    mainBottleneck: string;
    createdAt: string;
  }>;
  upcomingDeadlines: Array<{
    rfqId: string;
    rfqNumber: string;
    buyerName: string;
    requestedCargoReadyDate: string;
    feasibleCargoReadyDate: string | null;
    decision: string;
    evaluationId: string | null;
  }>;
  filterOptions: {
    products: Array<{ id: string; name: string; sku: string }>;
    buyers: string[];
  };
}

export default function OverviewPage() {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState({
    decision: "",
    buyer: "",
    productId: "",
    status: "",
    from: "",
    to: "",
  });

  const { data: meData } = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const baseCurrency: CurrencyCode =
    meData?.user?.company?.baseCurrency || "INR";
  const onboardingDismissed: boolean = Boolean(meData?.user?.onboardingDismissed);

  const queryParams = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v) queryParams.set(k, v);
  });

  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery<DashboardData>({
    queryKey: ["dashboard", filters],
    queryFn: async () => {
      const res = await fetch(`/api/dashboard?${queryParams.toString()}`);
      if (!res.ok) throw new Error("Could not load your company overview.");
      return res.json();
    },
  });

  const hasFilters = Boolean(
    filters.decision ||
      filters.buyer ||
      filters.productId ||
      filters.status ||
      filters.from ||
      filters.to
  );

  const clearFilters = () =>
    setFilters({
      decision: "",
      buyer: "",
      productId: "",
      status: "",
      from: "",
      to: "",
    });

  const isBrandNewCompany =
    Boolean(data) &&
    data!.metrics.unfilteredTotalRfqs === 0 &&
    data!.setupStatus.machinesCount === 0 &&
    data!.setupStatus.productsCount === 0;

  // Fetch isolated sample preview cleanly from the server engine when workspace is new
  const { data: samplePreview } = useQuery<SampleEvaluationPayload>({
    queryKey: ["sample-preview"],
    enabled: isBrandNewCompany,
    queryFn: async () => {
      const res = await fetch("/api/sample/evaluate");
      if (!res.ok) throw new Error("Sample preview unavailable");
      return res.json();
    },
  });

  const dismissMutation = useMutation({
    mutationFn: async (dismissed: boolean) => {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onboardingDismissed: dismissed }),
      });
      if (!res.ok) throw new Error("Failed to update preference");
      return res.json();
    },
    onSuccess: (_res, dismissed) => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      if (dismissed) {
        toast.success("Setup guide hidden. Reopen anytime from Help.");
      }
    },
  });

  const m = data?.metrics;
  const setup = data?.setupStatus;

  const setupSteps = setup
    ? [
        {
          id: "rules",
          num: 1,
          title: "Set company rules",
          done: setup.rulesConfigured,
          href: "/settings",
          cta: setup.rulesConfigured ? "Review rules" : "Set company rules",
          reason:
            "Base currency, margin target & tolerance (e.g. 20% target with 0.10 percentage points allows 19.90% if floor and cap permit), working capital, calendar, and default payment assumptions.",
          criterion: "Company settings reviewed & saved",
        },
        {
          id: "machines",
          num: 2,
          title: "Add machines and available hours",
          done: setup.machinesCount > 0,
          href: "/capacity",
          cta: setup.machinesCount > 0 ? "Manage machines" : "Add machines",
          reason:
            "Configure shifts, efficiency, planned downtime, and existing confirmed commitments so product operations can schedule capacity accurately.",
          criterion: `${setup.machinesCount} active resource(s) configured`,
        },
        {
          id: "products",
          num: 3,
          title: "Add a product and its costs",
          done: setup.productsWithCostCount > 0,
          href: "/products",
          cta:
            setup.productsCount > 0 ? "Add cost history" : "Add or import product",
          reason:
            "Create or import a product, its production routing, and historical cost records (manual cost overrides remain available inside any RFQ).",
          criterion:
            setup.productsWithCostCount > 0
              ? `${setup.productsWithCostCount} product(s) with cost history`
              : `${setup.productsCount} product(s), awaiting usable cost history`,
        },
        {
          id: "evaluate",
          num: 4,
          title: "Evaluate the first order",
          done: setup.evaluatedCount > 0,
          href: setup.latestProductId
            ? `/evaluate/new?productId=${setup.latestProductId}`
            : "/evaluate/new",
          cta: setup.draftCount > 0 ? "Finish draft / Evaluate" : "Evaluate first order",
          reason:
            "Preselects your product when available. Exchange rates are requested only when order and base currencies differ.",
          criterion: `${setup.evaluatedCount} order evaluation(s) completed`,
        },
      ]
    : [];

  const completedSetupCount = setupSteps.filter((s) => s.done).length;
  const setupIncomplete = completedSetupCount < 4;
  const showSetupChecklist = Boolean(setup && !onboardingDismissed && setupIncomplete);

  if (isError) {
    return (
      <Card className="border-red-200 bg-red-50/40">
        <CardContent className="p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-red-900">
              <AlertTriangle className="h-4 w-4 text-red-600" />
              Unable to load overview data
            </div>
            <p className="text-xs text-red-700">
              {(error as Error)?.message || "A server error interrupted loading your dashboard metrics."}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => refetch()}>
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {/* First-Login / Empty Company Hero */}
      {isBrandNewCompany && (
        <Card className="border-slate-200 bg-white overflow-hidden">
          <CardContent className="p-6 space-y-5">
            <div className="max-w-2xl space-y-2">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Should you accept this export order?
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Check the buyer&apos;s price, your factory schedule and the cash you&apos;ll need before you commit.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button asChild size="default">
                <Link href="/sample">
                  <Compass className="h-4 w-4" />
                  Explore a sample order
                </Link>
              </Button>
              <Button variant="outline" size="default" asChild>
                <a href="#setup-checklist">Set up my company</a>
              </Button>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/evaluate/new">Evaluate an order right away →</Link>
              </Button>
            </div>

            {/* Compact Sample Order Preview powered by real sample fixture */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className="bg-amber-100 text-amber-900 border-amber-200">
                      Sample order
                    </Badge>
                    <span className="text-xs font-semibold text-slate-900">
                      100 machined shafts · Buyer offer ₹48,000 vs Target quote ₹50,000
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 max-w-2xl">
                    {samplePreview ? (
                      <>
                        Recommendation: <strong className="text-amber-800">REPRICE · Ask for ₹500 per part</strong>.
                        At ₹480/part you earn ₹8,000 ({formatPct(samplePreview.result.pricing.actualMarginPct, 2)} margin against 20% target) with ₹28,000 peak cash needed. Inspect why raising price by ₹20/part makes this order safe.
                      </>
                    ) : (
                      "Recommendation: REPRICE · Ask for ₹500 per part. Inspect how buyer price, factory capacity, and ₹28,000 peak cash interact without creating any test records."
                    )}
                  </p>
                </div>
                <Button variant="outline" size="sm" asChild className="shrink-0">
                  <Link href="/sample">
                    Open sample result <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Partial / New Setup Checklist (dismissible by user+company) */}
      {showSetupChecklist && (
        <Card id="setup-checklist" className="border-teal-200/80 bg-white">
          <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <CardTitle className="text-sm font-semibold text-slate-900">
                  {completedSetupCount > 0 ? "Continue setup" : "Company setup checklist"}
                </CardTitle>
                <Badge className="bg-teal-50 text-teal-800 border-teal-200 tabular-nums">
                  {completedSetupCount} of 4 complete
                </Badge>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Complete these steps in any order so your real RFQs reflect actual factory costs, machine hours, and working capital.
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={dismissMutation.isPending}
              onClick={() => dismissMutation.mutate(true)}
            >
              <X className="h-3.5 w-3.5" />
              Dismiss guide
            </Button>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-0">
            {setupSteps.map((st) => (
              <div
                key={st.id}
                className={`flex flex-col justify-between rounded-md border p-3.5 text-xs ${
                  st.done
                    ? "border-emerald-200 bg-emerald-50/30"
                    : "border-slate-200 bg-slate-50/60"
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {st.num}. {st.title}
                    </span>
                    {st.done ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    ) : (
                      <Circle className="h-4 w-4 text-slate-300 shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{st.reason}</p>
                </div>
                <div className="mt-3 pt-2 border-t border-slate-200/70 space-y-2">
                  <div className="text-[11px] font-medium text-slate-500">
                    {st.criterion}
                  </div>
                  <Button
                    asChild
                    size="sm"
                    variant={st.done ? "outline" : "default"}
                    className="w-full"
                  >
                    <Link href={st.href}>{st.cta}</Link>
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Top Header & Actions for Returning / Active Users */}
      {!isBrandNewCompany && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">
              Pre-Order Operations Overview
            </h1>
            <p className="text-xs text-slate-500">
              Recommendations never reserve machine hours or send buyer commitments automatically.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href="/sample">
                <Compass className="h-3.5 w-3.5" />
                Explore sample order
              </Link>
            </Button>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button size="sm" asChild>
              <Link href="/evaluate/new">
                <Plus className="h-3.5 w-3.5" />
                Evaluate an order
              </Link>
            </Button>
          </div>
        </div>
      )}

      {/* Drafts-only Banner when no evaluations exist yet */}
      {!isLoading &&
        m &&
        m.unfilteredTotalRfqs > 0 &&
        m.unfilteredEvaluatedCount === 0 &&
        data?.attentionQueue[0] && (
          <Card className="border-amber-200 bg-amber-50/40">
            <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-xs text-amber-950">
                <span className="font-semibold">
                  You have {m.unfilteredDraftCount} unfinished order draft
                  {m.unfilteredDraftCount === 1 ? "" : "s"} awaiting evaluation.
                </span>{" "}
                Resume where you left off to generate a margin, schedule, and working-capital decision.
              </div>
              <Button size="sm" asChild>
                <Link href={data.attentionQueue[0].nextActionHref}>
                  Resume draft ({data.attentionQueue[0].rfqNumber})
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}

      {/* Orders Needing Your Attention (Priority Queue for Returning Users) */}
      {!isBrandNewCompany && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Orders needing your attention</CardTitle>
              <p className="text-xs text-slate-500 mt-0.5">
                Drafts and latest evaluations requiring price, date, payment-term, or input review.
              </p>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/rfqs">
                All RFQs <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {isLoading ? (
              <div className="p-4 space-y-2">
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
              </div>
            ) : (data?.attentionQueue || []).length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500 space-y-2">
                {hasFilters ? (
                  <>
                    <div>No orders needing attention match your current filters.</div>
                    <Button variant="outline" size="sm" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  </>
                ) : (
                  <div>
                    All evaluated orders are currently cleared for acceptance.
                  </div>
                )}
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">RFQ & Buyer</th>
                    <th className="px-4 py-2.5 font-medium text-right">Order Value</th>
                    <th className="px-4 py-2.5 font-medium">Requested Date</th>
                    <th className="px-4 py-2.5 font-medium">Recommendation</th>
                    <th className="px-4 py-2.5 font-medium">Main Issue</th>
                    <th className="px-4 py-2.5 font-medium text-right">Next Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data!.attentionQueue.map((item) => (
                    <tr key={item.rfqId} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <Link
                          href={
                            item.evaluationId
                              ? `/evaluations/${item.evaluationId}`
                              : `/rfqs/${item.rfqId}`
                          }
                          className="font-semibold text-teal-800 hover:underline"
                        >
                          {item.rfqNumber}
                        </Link>
                        <div className="text-[11px] text-slate-600 truncate max-w-[180px]">
                          {item.buyerName}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                        {item.orderValueOrder
                          ? formatMoney(item.orderValueOrder, item.orderCurrency)
                          : "Offer missing"}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-600">
                        {formatDisplayDate(item.requestedCargoReadyDate)}
                      </td>
                      <td className="px-4 py-2.5">
                        {item.recommendation === "DRAFT" ? (
                          <Badge className="bg-slate-100 text-slate-700 border-slate-200">
                            DRAFT
                          </Badge>
                        ) : (
                          <DecisionBadge decision={item.recommendation} />
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 max-w-xs truncate">
                        {item.mainReason}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Button variant="outline" size="sm" asChild>
                          <Link href={item.nextActionHref}>
                            {item.nextActionLabel}
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Portfolio Analytics & Filters (shown whenever company has any RFQs or active filters) */}
      {(!isBrandNewCompany || hasFilters) && (
        <>
          <Card>
            <CardContent className="p-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                <Select
                  value={filters.decision}
                  onChange={(e) => setFilters({ ...filters, decision: e.target.value })}
                  aria-label="Filter by decision"
                >
                  <option value="">All Decisions</option>
                  <option value="ACCEPT">ACCEPT</option>
                  <option value="REPRICE">REPRICE</option>
                  <option value="CHANGE_DATE">CHANGE DATE</option>
                  <option value="CHANGE_TERMS">CHANGE TERMS</option>
                  <option value="NEED_INPUT">NEED INPUT</option>
                </Select>
                <Select
                  value={filters.buyer}
                  onChange={(e) => setFilters({ ...filters, buyer: e.target.value })}
                  aria-label="Filter by buyer"
                >
                  <option value="">All Buyers</option>
                  {(data?.filterOptions.buyers || []).map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </Select>
                <Select
                  value={filters.productId}
                  onChange={(e) => setFilters({ ...filters, productId: e.target.value })}
                  aria-label="Filter by product"
                >
                  <option value="">All Products</option>
                  {(data?.filterOptions.products || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </Select>
                <Select
                  value={filters.status}
                  onChange={(e) => setFilters({ ...filters, status: e.target.value })}
                  aria-label="Filter by RFQ status"
                >
                  <option value="">Active Statuses</option>
                  <option value="EVALUATED">Evaluated</option>
                  <option value="DRAFT">Draft</option>
                  <option value="READY_FOR_EVALUATION">Ready for Evaluation</option>
                </Select>
                <Input
                  type="date"
                  value={filters.from}
                  onChange={(e) => setFilters({ ...filters, from: e.target.value })}
                  aria-label="From RFQ date"
                  title="From RFQ date"
                />
                <div className="flex gap-2">
                  <Input
                    type="date"
                    value={filters.to}
                    onChange={(e) => setFilters({ ...filters, to: e.target.value })}
                    aria-label="To RFQ date"
                    title="To RFQ date"
                  />
                  {hasFilters && (
                    <Button variant="ghost" size="sm" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Primary KPI Grid */}
          {isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-28" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="flex items-center gap-1">
                      Hypothetical RFQ Value
                      <InfoTip text="Sum of latest evaluated RFQ values (offered or target quote). Enquiries do not represent booked revenue." />
                    </span>
                    <TrendingUp className="h-4 w-4 text-teal-700" />
                  </div>
                  <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                    {m && m.evaluatedCount > 0
                      ? formatMoney(m.totalEvaluatedValueBase, baseCurrency, {
                          compact: true,
                        })
                      : "No evaluations yet"}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    {m?.evaluatedCount ?? 0} evaluated · {m?.awaitingCount ?? 0} awaiting
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="flex items-center gap-1">
                      Average Estimated Margin
                      <InfoTip text="Mean actual margin on selling price across latest evaluated enquiries with offers." />
                    </span>
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  </div>
                  <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                    {m?.avgMarginPct ? formatPct(m.avgMarginPct) : "No evaluations yet"}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    <span className="font-medium text-emerald-700">
                      {m?.decisionCounts.ACCEPT ?? 0} ACCEPT
                    </span>{" "}
                    ·{" "}
                    <span className="font-medium text-amber-700">
                      {m?.decisionCounts.REPRICE ?? 0} REPRICE
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="flex items-center gap-1">
                      Hypothetical Cash Exposure
                      <InfoTip text="Combined peak working capital across open hypothetical RFQs if accepted together, compared against your company cash pool." />
                    </span>
                    <IndianRupee className="h-4 w-4 text-blue-600" />
                  </div>
                  <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                    {m && m.evaluatedCount > 0
                      ? formatMoney(m.totalHypotheticalPeakWcBase, baseCurrency, {
                          compact: true,
                        })
                      : "No evaluations yet"}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    Pool:{" "}
                    {formatMoney(m?.availableWorkingCapitalBase, baseCurrency, {
                      compact: true,
                    })}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="flex items-center gap-1">
                      Confirmed Shop-Floor Load
                      <InfoTip text="Utilization from CONFIRMED production commitments only over the next 30 calendar days. Hypothetical RFQs do not consume capacity." />
                    </span>
                    <Factory className="h-4 w-4 text-orange-600" />
                  </div>
                  <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                    {m?.confirmedUtilizationPct ?? "0.0"}%
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    {m?.confirmedCommittedHours ?? 0} / {m?.monthlyEffectiveCapacityHours ?? 0} hrs booked
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Decision Breakdown Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { key: "ACCEPT", label: "Recommended ACCEPT", cls: "border-l-emerald-600" },
              { key: "REPRICE", label: "Require Reprice", cls: "border-l-amber-500" },
              { key: "CHANGE_DATE", label: "Require Date Shift", cls: "border-l-orange-600" },
              { key: "CHANGE_TERMS", label: "Require Terms Shift", cls: "border-l-blue-600" },
              { key: "NEED_INPUT", label: "Missing Information", cls: "border-l-slate-500" },
            ].map((item) => (
              <Card key={item.key} className={`border-l-4 ${item.cls}`}>
                <CardContent className="p-3">
                  <div className="text-[11px] font-medium text-slate-500">{item.label}</div>
                  <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                    {m?.decisionCounts[item.key] ?? 0}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Decision Distribution</CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.charts.decisionDistribution || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis
                      dataKey="decision"
                      tick={{ fontSize: 10, fill: "#475569" }}
                      tickFormatter={(v) => String(v).replace("_", " ")}
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#475569" }} />
                    <RechartsTooltip />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                      {(data?.charts.decisionDistribution || []).map((entry) => (
                        <Cell
                          key={entry.decision}
                          fill={DECISION_COLORS[entry.decision] ?? "#475569"}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Evaluated RFQ Value Trend ({baseCurrency})</CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.charts.valueTrend || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: "#475569" }} />
                    <YAxis tick={{ fontSize: 10, fill: "#475569" }} />
                    <RechartsTooltip
                      formatter={(value) =>
                        formatMoney(Number(value), baseCurrency, { compact: true })
                      }
                    />
                    <Bar dataKey="valueBase" fill="#0f766e" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Primary Bottleneck & Risk Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(data?.charts.bottleneckSummary || []).length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    No blocking bottlenecks recorded in current filter.
                  </div>
                ) : (
                  (data?.charts.bottleneckSummary || []).map((b) => (
                    <div
                      key={b.category}
                      className="flex items-center justify-between rounded-md border border-slate-100 bg-slate-50/70 px-3 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                        <span className="text-xs font-medium text-slate-800">
                          {b.category.replace(/_/g, " ")}
                        </span>
                      </div>
                      <span className="rounded bg-white px-2 py-0.5 text-xs font-semibold text-slate-900 border border-slate-200 tabular-nums">
                        {b.count} RFQ{b.count === 1 ? "" : "s"}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Bottom Tables: Recent Evaluations & Upcoming Deadlines */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-2">
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Recent RFQ Evaluations</CardTitle>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/rfqs">
                    View all <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">RFQ</th>
                      <th className="px-4 py-2.5 font-medium">Buyer</th>
                      <th className="px-4 py-2.5 font-medium">Decision</th>
                      <th className="px-4 py-2.5 font-medium text-right">Order Value</th>
                      <th className="px-4 py-2.5 font-medium text-right">Margin</th>
                      <th className="px-4 py-2.5 font-medium text-right">Peak Cash</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.recentEvaluations || []).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500 space-y-2">
                          <div>
                            {hasFilters
                              ? "No evaluated RFQs match the selected filters."
                              : "No evaluated RFQs recorded yet."}
                          </div>
                          {hasFilters && (
                            <Button variant="outline" size="sm" onClick={clearFilters}>
                              Clear filters
                            </Button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      (data?.recentEvaluations || []).map((ev) => (
                        <tr key={ev.evaluationId} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5">
                            <Link
                              href={`/evaluations/${ev.evaluationId}`}
                              className="font-semibold text-teal-700 hover:underline"
                            >
                              {ev.rfqNumber}
                            </Link>
                            <span className="ml-1 text-[10px] text-slate-400">
                              v{ev.versionNumber}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">
                            <div className="font-medium truncate max-w-[160px]">
                              {ev.buyerName}
                            </div>
                            <div className="text-[11px] text-slate-400">{ev.buyerCountry}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <DecisionBadge decision={ev.primaryDecision} />
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                            {ev.offeredOrderValueBase
                              ? formatMoney(ev.offeredOrderValueBase, baseCurrency, {
                                  compact: true,
                                })
                              : "Awaiting input"}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                            {ev.actualMarginPct !== null
                              ? formatPct(ev.actualMarginPct)
                              : "Awaiting input"}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                            {ev.peakCashRequirementBase !== null
                              ? formatMoney(ev.peakCashRequirementBase, baseCurrency, {
                                  compact: true,
                                })
                              : "Awaiting input"}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-1.5">
                  <CalendarClock className="h-4 w-4 text-slate-500" />
                  Upcoming Cargo-Ready Deadlines
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {(data?.upcomingDeadlines || []).length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    <FileText className="h-6 w-6 mx-auto mb-2 text-slate-300" />
                    No upcoming deadlines.
                  </div>
                ) : (
                  (data?.upcomingDeadlines || []).map((d) => (
                    <Link
                      key={d.rfqId}
                      href={d.evaluationId ? `/evaluations/${d.evaluationId}` : `/rfqs/${d.rfqId}`}
                      className="block rounded-md border border-slate-100 p-2.5 hover:bg-slate-50"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-900">
                          {d.rfqNumber}
                        </span>
                        <DecisionBadge decision={d.decision === "PENDING" ? null : d.decision} />
                      </div>
                      <div className="mt-1 text-[11px] text-slate-600 truncate">
                        {d.buyerName}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                        <span>Req: {formatDisplayDate(d.requestedCargoReadyDate)}</span>
                        {d.feasibleCargoReadyDate && (
                          <span>Proj: {formatDisplayDate(d.feasibleCargoReadyDate)}</span>
                        )}
                      </div>
                    </Link>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
