"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Factory,
  FileText,
  IndianRupee,
  Plus,
  RefreshCw,
  TrendingUp,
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
import { DecisionBadge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { InfoTip } from "@/components/ui/tooltip";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";

const DECISION_COLORS: Record<string, string> = {
  ACCEPT: "#15803d",
  REPRICE: "#d97706",
  CHANGE_DATE: "#ea580c",
  CHANGE_TERMS: "#2563eb",
  NEED_INPUT: "#64748b",
};

interface DashboardData {
  metrics: {
    totalRfqs: number;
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
    orderCurrency: string;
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

  const queryParams = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v) queryParams.set(k, v);
  });

  const { data, isLoading, refetch, isFetching } = useQuery<DashboardData>({
    queryKey: ["dashboard", filters],
    queryFn: async () => {
      const res = await fetch(`/api/dashboard?${queryParams.toString()}`);
      if (!res.ok) throw new Error("Failed to load dashboard");
      return res.json();
    },
  });

  const m = data?.metrics;

  return (
    <div className="space-y-5">
      {/* Header & Quick Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Pre-Order Operations Overview
          </h1>
          <p className="text-xs text-slate-500">
            Live portfolio metrics across latest RFQ evaluations (excluding superseded versions).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href="/imports">Import Data</Link>
          </Button>
          <Button size="sm" asChild>
            <Link href="/evaluate/new">
              <Plus className="h-3.5 w-3.5" />
              New RFQ Evaluation
            </Link>
          </Button>
        </div>
      </div>

      {/* Filters Bar */}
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
              title="From RFQ date"
            />
            <div className="flex gap-2">
              <Input
                type="date"
                value={filters.to}
                onChange={(e) => setFilters({ ...filters, to: e.target.value })}
                title="To RFQ date"
              />
              {(filters.decision ||
                filters.buyer ||
                filters.productId ||
                filters.status ||
                filters.from ||
                filters.to) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setFilters({
                      decision: "",
                      buyer: "",
                      productId: "",
                      status: "",
                      from: "",
                      to: "",
                    })
                  }
                >
                  Clear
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
                  Evaluated RFQ Value
                  <InfoTip text="Sum of offered order values (or minimum safe quotes where offer is missing) across latest evaluations." />
                </span>
                <TrendingUp className="h-4 w-4 text-teal-700" />
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                {formatMoney(m?.totalEvaluatedValueBase, baseCurrency, { compact: true })}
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
                  <InfoTip text="Mean actual gross margin across latest evaluated RFQs with buyer offers." />
                </span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                {m?.avgMarginPct ? formatPct(m.avgMarginPct) : "—"}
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
                  Hypothetical WC Exposure
                  <InfoTip text="Sum of peak cash deficits across hypothetical evaluated RFQs, compared against confirmed available working capital." />
                </span>
                <IndianRupee className="h-4 w-4 text-blue-600" />
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                {formatMoney(m?.totalHypotheticalPeakWcBase, baseCurrency, {
                  compact: true,
                })}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                Pool: {formatMoney(m?.availableWorkingCapitalBase, baseCurrency, { compact: true })} ·{" "}
                {m?.decisionCounts.CHANGE_TERMS ?? 0} need terms
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="flex items-center gap-1">
                  Confirmed Plant Utilization
                  <InfoTip text="Confirmed production commitments only (hypothetical RFQs do NOT consume shop-floor capacity)." />
                </span>
                <Factory className="h-4 w-4 text-orange-600" />
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                {m?.confirmedUtilizationPct ?? "0"}%
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {m?.confirmedCommittedHours ?? 0} / {m?.monthlyEffectiveCapacityHours ?? 0} hrs committed
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Decision Breakdown Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {[
          { key: "ACCEPT", label: "Recommended Accept", cls: "border-l-emerald-600" },
          { key: "REPRICE", label: "Require Repricing", cls: "border-l-amber-600" },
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
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No evaluated RFQs match the selected filters.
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
                        {formatMoney(ev.offeredOrderValueBase, baseCurrency, {
                          compact: true,
                        })}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {formatPct(ev.actualMarginPct)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {formatMoney(ev.peakCashRequirementBase, baseCurrency, {
                          compact: true,
                        })}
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
                      <span>Feas: {formatDisplayDate(d.feasibleCargoReadyDate)}</span>
                    )}
                  </div>
                </Link>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
