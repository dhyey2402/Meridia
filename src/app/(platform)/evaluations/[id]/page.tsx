"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit,
  GitCompare,
  History,
  Plus,
  RefreshCw,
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
import { toast } from "sonner";
import {
  Badge,
  DecisionBadge,
  GateBadge,
  Skeleton,
} from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PdfPreviewModal } from "@/components/shared/pdf-preview-modal";
import { InfoTip } from "@/components/ui/tooltip";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type {
  CashFlowOutput,
  PricingEngineOutput,
  ProductionScheduleOutput,
} from "@/modules/decisions/types";

export default function EvaluationResultsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [expandedCalc, setExpandedCalc] = useState<string | null>(null);
  const [scenarioModalOpen, setScenarioModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);

  const [customScenario, setCustomScenario] = useState({
    name: "Custom Counter-Offer",
    unitPriceMultiplierPct: "",
    revisedCargoReadyDate: "",
    advancePct: "",
    creditDays: "",
    freightResponsibility: "",
  });
  const [pendingEvalKey, setPendingEvalKey] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["evaluation", params.id],
    queryFn: async () => {
      const res = await fetch(`/api/evaluations/${params.id}`);
      if (!res.ok) throw new Error("Failed to load evaluation");
      return res.json();
    },
  });

  const reEvaluateMutation = useMutation({
    mutationFn: async (args: { rfqId: string; idempotencyKey: string }) => {
      const res = await fetch(`/api/rfqs/${args.rfqId}/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idempotencyKey: args.idempotencyKey }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Re-evaluation failed");
      return json;
    },
    onSuccess: (res) => {
      setPendingEvalKey(null);
      toast.success(
        res.deduplicated
          ? `Returned existing Evaluation v${res.versionNumber} (idempotent)`
          : `Created Evaluation v${res.versionNumber} -> ${res.result.primaryDecision}`
      );
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      router.push(`/evaluations/${res.evaluationId}`);
    },
    onError: (err: Error) => {
      setPendingEvalKey(null);
      toast.error(err.message);
    },
  });

  const explainMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/evaluations/${params.id}/explain`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Explanation failed");
      return json;
    },
    onSuccess: (res) => {
      toast.success(
        res.explanation.source === "LLM"
          ? "Generated AI executive explanation"
          : "Refreshed deterministic explanation (LLM key not configured)"
      );
      queryClient.invalidateQueries({ queryKey: ["evaluation", params.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createScenarioMutation = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = {
        name: customScenario.name.trim() || "Custom Scenario",
      };
      if (customScenario.unitPriceMultiplierPct.trim() !== "") {
        payload.unitPriceMultiplierPct = Number(customScenario.unitPriceMultiplierPct);
      }
      if (customScenario.advancePct.trim() !== "") {
        payload.advancePct = Number(customScenario.advancePct);
      }
      if (customScenario.creditDays.trim() !== "") {
        payload.creditDays = Number(customScenario.creditDays);
      }
      if (customScenario.revisedCargoReadyDate) {
        payload.revisedCargoReadyDate = customScenario.revisedCargoReadyDate;
      }
      if (customScenario.freightResponsibility) {
        payload.freightResponsibility = customScenario.freightResponsibility;
      }
      const res = await fetch(`/api/evaluations/${params.id}/scenarios`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Scenario failed");
      return json;
    },
    onSuccess: () => {
      toast.success("Custom scenario evaluated and saved");
      setScenarioModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["evaluation", params.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-36" />
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  if (error || !data?.evaluation) {
    return (
      <Card>
        <CardContent className="py-12 text-center">
          <AlertTriangle className="h-8 w-8 mx-auto text-amber-600 mb-2" />
          <div className="text-sm font-semibold">Evaluation not found</div>
          <Button asChild size="sm" className="mt-4">
            <Link href="/rfqs">Return to RFQs</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const ev = data.evaluation;
  const rfq = ev.rfq;
  const snapshot = ev.snapshot;
  const calcSnap = snapshot.calculationsSnapshotJson as {
    pricing: PricingEngineOutput;
    keyAssumptions: string[];
  };
  const pricing = calcSnap.pricing;
  const schedule = snapshot.timelineSnapshotJson as ProductionScheduleOutput;
  const cashFlow = snapshot.cashFlowSnapshotJson as CashFlowOutput;
  const appliedRates = (snapshot.exchangeRatesSnapshotJson || []) as Array<{
    pair: string;
    rate: string;
    effectiveDate: string;
    isInverse: boolean;
  }>;
  const aiExp = ev.aiExplanationJson as {
    source: string;
    model?: string | null;
    executiveSummary: string;
    decisionExplanation: string;
    bottleneckAnalysis: string;
    scenarioGuidance: string;
    negotiationSuggestions: string[];
  } | null;

  const baseCur: CurrencyCode = pricing.baseCurrency;
  const orderCur: CurrencyCode = pricing.orderCurrency;

  // Chart Data
  const priceChartData = [
    {
      name: "Exporter Cost",
      value: pricing.totalExporterCostBase ? Number(pricing.totalExporterCostBase) : 0,
      fill: "#64748b",
    },
    {
      name: "Buyer Offer",
      value: pricing.offeredOrderValueBase ? Number(pricing.offeredOrderValueBase) : 0,
      fill: ev.commercialStatus === "PASS" ? "#15803d" : "#d97706",
    },
    {
      name: "Min Safe Quote",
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

  return (
    <div className="space-y-5">
      {/* Decision Hero Banner */}
      <Card className="border-slate-200 overflow-hidden">
        <div className="bg-white p-5">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-2 max-w-3xl">
              <div className="flex flex-wrap items-center gap-2.5">
                <DecisionBadge decision={ev.primaryDecision} size="lg" />
                <span className="text-sm font-bold text-slate-900">
                  {rfq.rfqNumber}
                </span>
                <span className="text-xs text-slate-500">·</span>
                <span className="text-sm font-medium text-slate-700">
                  {rfq.buyerName} ({rfq.buyerCountry})
                </span>
                <Badge className="bg-slate-100 text-slate-700 border-slate-200">
                  Version {ev.versionNumber}
                </Badge>
                {pricing.withinApprovedTolerance && (
                  <Badge className="bg-amber-50 text-amber-800 border-amber-300">
                    Within approved tolerance
                  </Badge>
                )}
                <span className="text-xs text-slate-400">
                  Evaluated {formatDisplayDate(ev.createdAt)}
                </span>
              </div>

              <p className="text-sm font-medium text-slate-900 leading-relaxed">
                {ev.executiveRecommendation}
              </p>

              <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                <div>
                  <span className="font-semibold text-slate-900">Main Bottleneck: </span>
                  {ev.mainBottleneck}
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap gap-2 shrink-0">
              <Button variant="outline" size="sm" asChild>
                <Link href={`/rfqs/${rfq.id}`}>
                  <Edit className="h-3.5 w-3.5" />
                  Edit Inputs
                </Link>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={reEvaluateMutation.isPending}
                onClick={() => {
                  const key = pendingEvalKey ?? crypto.randomUUID();
                  setPendingEvalKey(key);
                  reEvaluateMutation.mutate({ rfqId: rfq.id, idempotencyKey: key });
                }}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    reEvaluateMutation.isPending ? "animate-spin" : ""
                  }`}
                />
                Re-evaluate
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setScenarioModalOpen(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                Create Scenario
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setHistoryModalOpen(true)}
              >
                <History className="h-3.5 w-3.5" />
                History ({data.versionHistory.length})
              </Button>
              <Button size="sm" onClick={() => setPdfPreviewOpen(true)}>
                <Download className="h-3.5 w-3.5" />
                Download PDF
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {/* Prominent Key Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-slate-500">
              Minimum price for target margin
            </div>
            <div className="mt-1 text-base font-bold text-teal-800 tabular-nums">
              {pricing.minimumSafeOrderValueOrder
                ? formatMoney(pricing.minimumSafeOrderValueOrder, orderCur)
                : "Needs Cost / FX"}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              {pricing.minimumSafeOrderValueBase
                ? formatMoney(pricing.minimumSafeOrderValueBase, baseCur, { compact: true })
                : "Missing inputs"}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-slate-500">Current Offered Value</div>
            <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
              {pricing.offeredOrderValueOrder
                ? formatMoney(pricing.offeredOrderValueOrder, orderCur)
                : "Not Provided"}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              {pricing.offeredOrderValueBase
                ? formatMoney(pricing.offeredOrderValueBase, baseCur, { compact: true })
                : "NEED INPUT"}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-slate-500">Actual vs Target Margin</div>
            <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
              {pricing.actualMarginPct !== null
                ? formatPct(pricing.actualMarginPct, 4)
                : "Awaiting Offer"}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              Target: {formatPct(pricing.targetMarginPct)}
              {pricing.effectiveThresholdPct &&
              pricing.effectiveThresholdPct !== pricing.targetMarginPct
                ? ` · Floor thresh: ${formatPct(pricing.effectiveThresholdPct)}`
                : ""}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-slate-500">Feasible Cargo-Ready</div>
            <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
              {formatDisplayDate(schedule.feasibleCargoReadyDate)}
            </div>
            <div className="text-[11px] text-slate-500">
              Req: {formatDisplayDate(schedule.requestedCargoReadyDate)}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-slate-500">Peak Cash Requirement</div>
            <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
              {formatMoney(cashFlow.peakCashRequirementBase, baseCur, { compact: true })}
            </div>
            <div className="text-[11px] text-slate-400">
              {cashFlow.peakCashDate ? `On ${formatDisplayDate(cashFlow.peakCashDate)}` : "No deficit"}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-slate-500">Funding Gap</div>
            <div
              className={`mt-1 text-base font-bold tabular-nums ${
                Number(cashFlow.fundingGapBase) > 0 ? "text-blue-700" : "text-emerald-700"
              }`}
            >
              {formatMoney(cashFlow.fundingGapBase, baseCur, { compact: true })}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              WC Pool: {formatMoney(cashFlow.availableUncommittedWcBase, baseCur, { compact: true })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 7 Organized Tabs */}
      <Tabs defaultValue="summary">
        <TabsList>
          <TabsTrigger value="summary">1. Executive Summary</TabsTrigger>
          <TabsTrigger value="commercial">2. Commercial Analysis</TabsTrigger>
          <TabsTrigger value="production">3. Production Feasibility</TabsTrigger>
          <TabsTrigger value="timeline">4. Material & QA Timeline</TabsTrigger>
          <TabsTrigger value="cashflow">5. Working Capital</TabsTrigger>
          <TabsTrigger value="scenarios">
            6. Alternative Scenarios ({ev.scenarios.length})
          </TabsTrigger>
          <TabsTrigger value="audit">7. Assumptions & Audit</TabsTrigger>
        </TabsList>

        {/* TAB 1: EXECUTIVE SUMMARY */}
        <TabsContent value="summary" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Gate-by-Gate Feasibility Breakdown</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {[
                    { label: "Data Completeness", status: ev.dataCompletenessStatus },
                    { label: "Commercial Margin", status: ev.commercialStatus },
                    { label: "Production Capacity", status: ev.productionStatus },
                    { label: "Raw Materials", status: ev.materialStatus },
                    { label: "Cargo-Ready Date", status: ev.deadlineStatus },
                    { label: "Working Capital", status: ev.workingCapitalStatus },
                  ].map((g) => (
                    <div
                      key={g.label}
                      className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2"
                    >
                      <span className="text-xs font-medium text-slate-700">
                        {g.label}
                      </span>
                      <GateBadge status={g.status} />
                    </div>
                  ))}
                </div>

                <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
                  {ev.reasons.map(
                    (r: {
                      id: string;
                      domain: string;
                      severity: string;
                      title: string;
                      explanation: string;
                      correctiveAction?: string | null;
                    }) => (
                      <div key={r.id} className="py-2.5 flex items-start gap-2.5">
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
                              Action: {r.correctiveAction}
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  )}
                </div>
              </CardContent>
            </Card>

            {/* AI / Deterministic Explanation Panel */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-teal-700" />
                  Commercial Analyst Brief
                </CardTitle>
                <Badge className="bg-slate-100 text-slate-600 border-slate-200">
                  {aiExp?.source === "LLM" ? `AI (${aiExp.model})` : "Deterministic"}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {aiExp ? (
                  <>
                    <div>
                      <div className="font-semibold text-slate-800">Summary</div>
                      <p className="mt-0.5 text-slate-600 leading-relaxed">
                        {aiExp.executiveSummary}
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-800">
                        Negotiation Guidance
                      </div>
                      <ul className="mt-1 list-disc pl-4 space-y-1 text-slate-600">
                        {aiExp.negotiationSuggestions.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  </>
                ) : (
                  <p className="text-slate-500">No explanation generated yet.</p>
                )}

                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    disabled={explainMutation.isPending}
                    onClick={() => explainMutation.mutate()}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {explainMutation.isPending
                      ? "Generating..."
                      : data.aiConfig?.configured
                      ? "Regenerate with Configured LLM"
                      : "Refresh Deterministic Brief"}
                  </Button>
                  {!data.aiConfig?.configured && (
                    <div className="text-[11px] text-slate-400">
                      Optional LLM integration is inactive (`LLM_API_KEY` not set). Deterministic explanations are active.
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 2: COMMERCIAL ANALYSIS */}
        <TabsContent value="commercial" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>
                  Cost vs Buyer Offer vs Minimum Safe Quote ({baseCur})
                </CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={priceChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <RechartsTooltip
                      formatter={(v) => formatMoney(Number(v), baseCur)}
                    />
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
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={130}
                      tick={{ fontSize: 10 }}
                    />
                    <RechartsTooltip
                      formatter={(v) => formatMoney(Number(v), baseCur)}
                    />
                    <Bar dataKey="value" fill="#0f766e" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Line-Item Cost & Margin Analysis</CardTitle>
              <button
                type="button"
                onClick={() =>
                  setExpandedCalc((c) => (c === "pricing" ? null : "pricing"))
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
              >
                {expandedCalc === "pricing" ? (
                  <>
                    Hide Formula Explanation <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    How was this calculated? <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            </CardHeader>
            {expandedCalc === "pricing" && (
              <div className="border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs text-slate-700 space-y-1">
                <div>
                  <strong>Formula:</strong> Margin = (Selling Price − Exporter-Borne Cost) / Selling Price. Minimum price for target margin = Total Exporter Cost / (1 − Target Margin), rounded upward only if excess fractional digits exist.
                </div>
                <div>
                  <strong>Freight Rule:</strong> Responsibility is {rfq.freightDetails?.responsibility ?? "BUYER_PAID"}. Total exporter-borne freight included once: {formatMoney(pricing.totalExporterFreightBase, baseCur)}. Buyer-paid freight excluded: {formatMoney(pricing.totalBuyerPaidFreightBase, baseCur)}.
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <div>
                    <strong>Order concession against target quote:</strong>{" "}
                    {pricing.orderConcessionBase !== null
                      ? formatMoney(pricing.orderConcessionBase, baseCur)
                      : "—"}
                    {pricing.policySnapshot?.maxOrderConcessionBase
                      ? ` (Cap: ${formatMoney(pricing.policySnapshot.maxOrderConcessionBase, baseCur)})`
                      : " (Uncapped)"}
                  </div>
                  <div>
                    <strong>Increase required for approval:</strong>{" "}
                    {pricing.increaseRequiredForApprovalOrder !== null
                      ? formatMoney(pricing.increaseRequiredForApprovalOrder, orderCur)
                      : "—"}
                  </div>
                  <div>
                    <strong>Increase to reach target:</strong>{" "}
                    {pricing.increaseToReachTargetOrder !== null
                      ? formatMoney(pricing.increaseToReachTargetOrder, orderCur)
                      : "—"}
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
                    <th className="px-4 py-2.5 text-right">Min Safe ({orderCur})</th>
                    <th className="px-4 py-2.5 text-right">Offered ({orderCur})</th>
                    <th className="px-4 py-2.5 text-right">Profit ({baseCur})</th>
                    <th className="px-4 py-2.5 text-right">Actual Margin</th>
                    <th className="px-4 py-2.5 text-right">Req. Increase</th>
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
                          : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatMoney(l.estimatedProfitBase, baseCur)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatPct(l.actualMarginPct)}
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

        {/* TAB 3: PRODUCTION FEASIBILITY */}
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
                <CardTitle>Production Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Total Required Production Hours</span>
                  <span className="font-mono font-semibold">{schedule.totalRequiredHours} hrs</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Available Hours in Requested Window</span>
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
                  <span className="text-slate-500">Limiting Bottleneck Resource</span>
                  <span className="font-semibold text-slate-900">
                    {schedule.bottleneckResourceName ?? "None"}
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Resource-Level Scheduling Breakdown</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Resource</th>
                    <th className="px-4 py-2.5 text-right">Required Hrs</th>
                    <th className="px-4 py-2.5 text-right">Committed Hrs</th>
                    <th className="px-4 py-2.5 text-right">Net Avail Hrs</th>
                    <th className="px-4 py-2.5 text-right">Utilization</th>
                    <th className="px-4 py-2.5">Scheduled Window</th>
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
                        {r.requiredHours}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                        {r.committedHoursInWindow}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {r.availableHoursInWindow}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {r.utilizationPct}%
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-600">
                        {formatDisplayDate(r.startDate)} → {formatDisplayDate(r.completionDate)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700">
                        {Number(r.shortageHours) > 0 ? `${r.shortageHours} hrs` : "0.00"}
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
              <CardTitle>Order Execution & Cargo-Ready Timeline</CardTitle>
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
                  <div className="text-slate-500">Feasible Cargo-Ready</div>
                  <div className="font-bold text-teal-800 mt-0.5">
                    {formatDisplayDate(schedule.feasibleCargoReadyDate)}
                  </div>
                </div>
                <div className="rounded border border-slate-200 p-2.5">
                  <div className="text-slate-500">Requested Deadline</div>
                  <div className="font-semibold mt-0.5">
                    {formatDisplayDate(schedule.requestedCargoReadyDate)}
                  </div>
                </div>
              </div>

              {/* Visual Phase Bars */}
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
                        No explicit raw material requirement rows attached to this RFQ.
                      </td>
                    </tr>
                  ) : (
                    schedule.materialAssessments.map((m, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {m.materialName}
                        </td>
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

        {/* TAB 5: WORKING CAPITAL */}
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
                    <RechartsTooltip
                      formatter={(v) => formatMoney(Number(v), baseCur)}
                    />
                    <Area
                      type="monotone"
                      dataKey="balance"
                      stroke="#1d4ed8"
                      fill="#dbeafe"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Liquidity & Working Capital Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Total Expected Inflows</span>
                  <span className="font-mono font-semibold text-emerald-700">
                    {formatMoney(cashFlow.totalInflowsBase, baseCur)}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Total Expected Outflows</span>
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
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Funding Gap</span>
                  <span className="font-mono font-bold text-blue-700">
                    {formatMoney(cashFlow.fundingGapBase, baseCur)}
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-slate-500">Cash Recovery Date</span>
                  <span className="font-medium">{formatDisplayDate(cashFlow.cashRecoveryDate)}</span>
                </div>
                <div className="rounded bg-slate-50 border border-slate-200 p-2 text-[11px] text-slate-500">
                  {cashFlow.sameDayOrderingAssumption}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Detailed Chronological Cash-Flow Event Ledger</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5">Direction</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5">Description</th>
                    <th className="px-4 py-2.5 text-right">Amount ({baseCur})</th>
                    <th className="px-4 py-2.5 text-right">Running Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cashFlow.events.map((ce, idx) => (
                    <tr key={idx}>
                      <td className="px-4 py-2.5 tabular-nums font-medium">
                        {formatDisplayDate(ce.eventDate)}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge
                          className={
                            ce.direction === "INFLOW"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-700 border-slate-200"
                          }
                        >
                          {ce.direction}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {ce.category.replace(/_/g, " ")}
                      </td>
                      <td className="px-4 py-2.5 text-slate-800">{ce.description}</td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono tabular-nums ${
                          ce.direction === "INFLOW" ? "text-emerald-700" : "text-slate-900"
                        }`}
                      >
                        {ce.direction === "INFLOW" ? "+" : "-"}
                        {formatMoney(ce.amountBaseCurrency, baseCur)}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${
                          Number(ce.runningBalanceBase) < 0
                            ? "text-red-700"
                            : "text-slate-900"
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

        {/* TAB 6: ALTERNATIVE SCENARIOS */}
        <TabsContent value="scenarios" className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-600">
              Every scenario re-runs the full pricing, scheduling, and chronological cash-flow engines.
            </p>
            <Button size="sm" onClick={() => setScenarioModalOpen(true)}>
              <GitCompare className="h-3.5 w-3.5" />
              Create Custom Scenario
            </Button>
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
                    <td className="px-4 py-3 text-slate-900">Baseline (Original Offer)</td>
                    <td className="px-4 py-3">
                      <DecisionBadge decision={ev.primaryDecision} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatMoney(pricing.offeredOrderValueBase, baseCur, { compact: true })}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatMoney(pricing.estimatedProfitBase, baseCur, { compact: true })}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatPct(pricing.actualMarginPct)}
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

                  {ev.scenarios.map(
                    (sc: {
                      id: string;
                      name: string;
                      primaryDecision: string;
                      isRecommended: boolean;
                      totalOrderValueBase: string | null;
                      totalProfitBase: string | null;
                      actualMarginPct: string | null;
                      feasibleCargoReadyDate: string | null;
                      advancePct: string | null;
                      peakCashRequirementBase: string | null;
                      fundingGapBase: string | null;
                      mainBottleneck: string;
                    }) => (
                      <tr key={sc.id}>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{sc.name}</div>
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
                          {formatPct(sc.actualMarginPct)}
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
                    )
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 7: ASSUMPTIONS & AUDIT */}
        <TabsContent value="audit" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Applied Key Assumptions (Immutable Snapshot)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-slate-700">
                {(calcSnap.keyAssumptions || []).map((a, i) => (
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
                  {appliedRates.length === 0 ? (
                    <div className="text-slate-500">All amounts in base currency ({baseCur}).</div>
                  ) : (
                    appliedRates.map((r, i) => (
                      <div key={i} className="flex justify-between py-1 border-b border-slate-100">
                        <span>{r.pair} {r.isInverse ? "(inverse)" : ""}</span>
                        <span className="font-mono">{r.rate} ({r.effectiveDate})</span>
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <div className="font-semibold text-slate-800 mb-1">Cost Source Methods</div>
                  {pricing.costResolutions.map((c) => (
                    <div key={c.lineItemId} className="flex justify-between py-1 border-b border-slate-100">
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

      {/* Custom Scenario Dialog */}
      <Dialog open={scenarioModalOpen} onOpenChange={setScenarioModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Custom Counter-Offer Scenario</DialogTitle>
            <DialogDescription>
              Modify commercial parameters and run the complete evaluation pipeline against this snapshot.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Scenario Name</Label>
              <Input
                value={customScenario.name}
                onChange={(e) =>
                  setCustomScenario({ ...customScenario, name: e.target.value })
                }
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Price Adjustment (% optional)</Label>
                <Input
                  type="number"
                  step="0.5"
                  placeholder="Keep baseline prices"
                  value={customScenario.unitPriceMultiplierPct}
                  onChange={(e) =>
                    setCustomScenario({
                      ...customScenario,
                      unitPriceMultiplierPct: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Revised Cargo-Ready Date</Label>
                <Input
                  type="date"
                  value={customScenario.revisedCargoReadyDate}
                  onChange={(e) =>
                    setCustomScenario({
                      ...customScenario,
                      revisedCargoReadyDate: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Advance Payment (% optional)</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  placeholder={`Keep baseline (${cashFlow.advancePct}%)`}
                  value={customScenario.advancePct}
                  onChange={(e) =>
                    setCustomScenario({ ...customScenario, advancePct: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Balance Credit Days (optional)</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder="Keep baseline schedule"
                  value={customScenario.creditDays}
                  onChange={(e) =>
                    setCustomScenario({ ...customScenario, creditDays: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Freight Responsibility Override (Optional)</Label>
              <Select
                value={customScenario.freightResponsibility}
                onChange={(e) =>
                  setCustomScenario({
                    ...customScenario,
                    freightResponsibility: e.target.value,
                  })
                }
              >
                <option value="">Keep Original ({rfq.freightDetails?.responsibility})</option>
                <option value="BUYER_PAID">Buyer-Paid</option>
                <option value="EXPORTER_PAID">Exporter-Paid</option>
                <option value="SPLIT">Split</option>
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setScenarioModalOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={createScenarioMutation.isPending}
                onClick={() => createScenarioMutation.mutate()}
              >
                {createScenarioMutation.isPending ? "Simulating..." : "Run Scenario"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Version History Dialog */}
      <Dialog open={historyModalOpen} onOpenChange={setHistoryModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Evaluation Version History — {rfq.rfqNumber}</DialogTitle>
            <DialogDescription>
              Every evaluation creates an immutable versioned snapshot.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {data.versionHistory.map(
              (v: {
                id: string;
                versionNumber: number;
                isLatest: boolean;
                primaryDecision: string;
                actualMarginPct: string | null;
                createdAt: string;
              }) => (
                <Link
                  key={v.id}
                  href={`/evaluations/${v.id}`}
                  onClick={() => setHistoryModalOpen(false)}
                  className="flex items-center justify-between rounded-md border border-slate-200 p-3 hover:bg-slate-50"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Version {v.versionNumber} {v.isLatest ? "(Latest)" : ""}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {formatDisplayDate(v.createdAt)} · Margin: {formatPct(v.actualMarginPct)}
                    </div>
                  </div>
                  <DecisionBadge decision={v.primaryDecision} />
                </Link>
              )
            )}
          </div>
        </DialogContent>
      </Dialog>
      <PdfPreviewModal
        open={pdfPreviewOpen}
        onOpenChange={setPdfPreviewOpen}
        evaluationId={ev.id}
        title={`Meridia_${rfq.rfqNumber}_v${ev.versionNumber}.pdf`}
      />
    </div>
  );
}
