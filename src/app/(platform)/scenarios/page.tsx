"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, GitCompare, RotateCcw } from "lucide-react";
import { Badge, DecisionBadge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type { FullEvaluationResult } from "@/modules/decisions/types";

interface ScenarioItem {
  id: string;
  name: string;
  scenarioType: string;
  isFeasible: boolean;
  isRecommended: boolean;
  primaryDecision: string;
  totalOrderValueBase: string | null;
  totalProfitBase: string | null;
  actualMarginPct: string | null;
  feasibleCargoReadyDate: string | null;
  advancePct: string | null;
  peakCashRequirementBase: string | null;
  fundingGapBase: string | null;
  mainBottleneck: string;
  parametersJson?: {
    priceAdjustmentNote?: string;
    revisedCargoReadyDate?: string;
    revisedAdvancePct?: number;
    unitPriceMultiplierPct?: number;
    creditDays?: number;
    freightResponsibility?: string;
  } | null;
  fullResultJson?: FullEvaluationResult | null;
}

function summarizeChangedInputs(sc: ScenarioItem): string {
  const parts: string[] = [];
  const p = sc.parametersJson;
  if (p?.priceAdjustmentNote) parts.push(p.priceAdjustmentNote);
  if (p?.unitPriceMultiplierPct) {
    parts.push(`Price ${p.unitPriceMultiplierPct > 0 ? "+" : ""}${p.unitPriceMultiplierPct}%`);
  }
  if (p?.revisedCargoReadyDate) {
    parts.push(`Cargo-ready ${formatDisplayDate(p.revisedCargoReadyDate)}`);
  }
  if (p?.revisedAdvancePct !== undefined) {
    parts.push(`Advance ${p.revisedAdvancePct}%`);
  }
  if (p?.creditDays !== undefined) {
    parts.push(`Credit ${p.creditDays}d`);
  }
  if (p?.freightResponsibility) {
    parts.push(`Freight ${p.freightResponsibility.replace(/_/g, " ")}`);
  }
  return parts.length > 0 ? parts.join(" · ") : sc.scenarioType.replace(/_/g, " ");
}

function getAdvanceDate(res?: FullEvaluationResult | null): string | null {
  if (!res?.cashFlow?.events) return null;
  const firstInflow = res.cashFlow.events.find((e) => e.direction === "INFLOW");
  return firstInflow ? firstInflow.eventDate : null;
}

function getVerifiedOutcomeLabel(sc: ScenarioItem): {
  text: string;
  tone: "green" | "blue" | "amber" | "slate";
} {
  if (sc.isFeasible && sc.primaryDecision === "ACCEPT") {
    return { text: "All checks pass", tone: "green" };
  }
  const r = sc.fullResultJson;
  if (
    r &&
    r.workingCapitalStatus === "PASS" &&
    r.deadlineStatus === "FAIL" &&
    r.commercialStatus === "PASS"
  ) {
    return {
      text: "Funding gap resolved. Delivery still needs a later date.",
      tone: "blue",
    };
  }
  if (r && r.commercialStatus === "PASS" && r.deadlineStatus === "FAIL") {
    return {
      text: "Margin passes; delivery still needs a later date.",
      tone: "amber",
    };
  }
  return {
    text: `Partial improvement (${sc.primaryDecision})`,
    tone: "slate",
  };
}

function ScenariosContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlEvalId = searchParams.get("evaluationId") || "";

  const [selectedEvalId, setSelectedEvalId] = useState(urlEvalId);
  const [selectedScenarioIds, setSelectedScenarioIds] = useState<string[]>([]);

  useEffect(() => {
    if (urlEvalId && urlEvalId !== selectedEvalId) {
      setSelectedEvalId(urlEvalId);
    }
  }, [urlEvalId]); // eslint-disable-line react-hooks/exhaustive-deps

  const {
    data: reportsData,
    isLoading: listLoading,
    isError: listError,
    refetch: refetchList,
  } = useQuery({
    queryKey: ["reports-for-scenarios"],
    queryFn: async () => {
      const res = await fetch("/api/reports");
      if (!res.ok) throw new Error("Failed to load evaluations list");
      return res.json();
    },
  });

  const evaluations = useMemo(
    () =>
      (reportsData?.evaluations || []) as Array<{
        id: string;
        versionNumber: number;
        isLatest: boolean;
        primaryDecision: string;
        rfq: { rfqNumber: string; buyerName: string };
        _count: { scenarios: number };
      }>,
    [reportsData]
  );

  useEffect(() => {
    if (!selectedEvalId && evaluations.length > 0) {
      const firstWithScenarios =
        evaluations.find((e) => e.isLatest && e._count.scenarios > 0) || evaluations[0];
      if (firstWithScenarios) setSelectedEvalId(firstWithScenarios.id);
    }
  }, [evaluations, selectedEvalId]);

  const {
    data: evalData,
    isLoading: detailLoading,
    isError: detailError,
    refetch: refetchDetail,
  } = useQuery({
    queryKey: ["evaluation-scenarios", selectedEvalId],
    enabled: Boolean(selectedEvalId),
    queryFn: async () => {
      const res = await fetch(`/api/evaluations/${selectedEvalId}`);
      if (!res.ok) throw new Error("Failed to load evaluation scenarios");
      return res.json();
    },
  });

  const ev = evalData?.evaluation;

  // Rank verified feasible and combined options first so a feasible 4th scenario is never silently hidden
  const scenarios = useMemo(() => {
    const raw = (ev?.scenarios || []) as ScenarioItem[];
    return [...raw].sort((a, b) => {
      if (a.isFeasible !== b.isFeasible) return a.isFeasible ? -1 : 1;
      const aComb = a.scenarioType === "COMBINED_ADJUSTMENT" ? 1 : 0;
      const bComb = b.scenarioType === "COMBINED_ADJUSTMENT" ? 1 : 0;
      return bComb - aComb;
    });
  }, [ev?.scenarios]);

  useEffect(() => {
    setSelectedScenarioIds(scenarios.slice(0, 3).map((s) => s.id));
  }, [selectedEvalId, scenarios.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleScenario = (id: string) => {
    setSelectedScenarioIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const pricing = ev?.snapshot?.calculationsSnapshotJson?.pricing;
  const cashSnap = ev?.snapshot?.cashFlowSnapshotJson;
  const baseCur: CurrencyCode = pricing?.baseCurrency || "INR";
  const orderCur: CurrencyCode = pricing?.orderCurrency || baseCur;
  const showOrderCol = orderCur !== baseCur;
  const compared = scenarios.filter((s) => selectedScenarioIds.includes(s.id));

  const baselineAdvanceDate = cashSnap?.events?.find(
    (e: { direction: string }) => e.direction === "INFLOW"
  )?.eventDate;

  if (listError || detailError) {
    return (
      <Card className="border-red-200 bg-red-50/40">
        <CardContent className="p-6 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-red-900">
            <AlertTriangle className="h-4 w-4 text-red-600" />
            Could not load scenario comparison.
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              refetchList();
              refetchDetail();
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Compare Options
          </h1>
          <p className="text-xs text-slate-500">
            Baseline order compared side by side against up to 3 re-evaluated alternatives under the same evaluation rules.
          </p>
        </div>
        {ev && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/evaluations/${ev.id}`}>Back to evaluation result</Link>
            </Button>
          </div>
        )}
      </div>

      {ev && !ev.isLatest && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          Comparing alternatives attached to <strong>archived evaluation v{ev.versionNumber}</strong> of {ev.rfq.rfqNumber}.
        </div>
      )}

      <Card>
        <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center gap-4">
          <div className="w-full lg:w-96">
            <Select
              aria-label="Select evaluation"
              value={selectedEvalId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedEvalId(nextId);
                router.replace(`/scenarios?evaluationId=${nextId}`);
              }}
            >
              {evaluations.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.rfq.rfqNumber} (v{e.versionNumber}
                  {e.isLatest ? "" : " archived"}) — {e.rfq.buyerName} [{e.primaryDecision}]
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {scenarios.map((sc) => {
              const active = selectedScenarioIds.includes(sc.id);
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => toggleScenario(sc.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                    active
                      ? "border-teal-600 bg-teal-50 text-teal-800"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {active && <Check className="h-3 w-3" />}
                  <span>{sc.name}</span>
                  {sc.isFeasible && (
                    <Badge className="bg-emerald-50 text-emerald-800 border-emerald-200 text-[10px]">
                      Feasible
                    </Badge>
                  )}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {listLoading || detailLoading ? (
        <Skeleton className="h-80" />
      ) : !ev ? (
        <Card>
          <CardContent className="py-12 text-center text-xs text-slate-500 space-y-2">
            <GitCompare className="h-8 w-8 mx-auto text-slate-300" />
            <div>Evaluate an order first to compare commercial, schedule, and cash alternatives.</div>
            <Button size="sm" asChild>
              <Link href="/evaluate/new">Evaluate an order</Link>
            </Button>
          </CardContent>
        </Card>
      ) : scenarios.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-slate-600 space-y-2">
            <div className="font-semibold text-slate-900">
              {ev.primaryDecision === "ACCEPT"
                ? `${ev.rfq.rfqNumber} already passes all checks as offered.`
                : `No automatic single-parameter alternative resolves all issues on ${ev.rfq.rfqNumber} (v${ev.versionNumber}).`}
            </div>
            <div>
              Open the evaluation page to test a manual custom combination or edit the order inputs directly.
            </div>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/evaluations/${ev.id}`}>Open Evaluation v{ev.versionNumber}</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              {ev.rfq.rfqNumber} (v{ev.versionNumber}) — Baseline vs Selected Alternatives
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium w-48">Metric</th>
                  <th className="px-4 py-3 font-semibold text-slate-900">
                    Original RFQ (Baseline)
                  </th>
                  {compared.map((sc) => (
                    <th key={sc.id} className="px-4 py-3 font-semibold text-teal-800">
                      {sc.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">Final Decision</td>
                  <td className="px-4 py-2.5">
                    <DecisionBadge decision={ev.primaryDecision} />
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5">
                      <DecisionBadge decision={sc.primaryDecision} />
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">Feasibility Verdict</td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {ev.primaryDecision === "ACCEPT" ? "All checks pass" : "Has blocking constraints"}
                  </td>
                  {compared.map((sc) => {
                    const verdict = getVerifiedOutcomeLabel(sc);
                    const cls =
                      verdict.tone === "green"
                        ? "text-emerald-700 font-semibold"
                        : verdict.tone === "blue"
                        ? "text-blue-700 font-medium"
                        : verdict.tone === "amber"
                        ? "text-amber-700 font-medium"
                        : "text-slate-600";
                    return (
                      <td key={sc.id} className={`px-4 py-2.5 ${cls}`}>
                        {verdict.text}
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">Changed Inputs</td>
                  <td className="px-4 py-2.5 text-slate-500">Original buyer enquiry</td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 text-slate-700">
                      {summarizeChangedInputs(sc)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">
                    Order Value ({baseCur}{showOrderCol ? ` / ${orderCur}` : ""})
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {pricing?.offeredOrderValueBase
                      ? formatMoney(pricing.offeredOrderValueBase, baseCur)
                      : "Awaiting"}
                    {showOrderCol && pricing?.offeredOrderValueOrder && (
                      <span className="block text-[11px] text-slate-500">
                        {formatMoney(pricing.offeredOrderValueOrder, orderCur)}
                      </span>
                    )}
                  </td>
                  {compared.map((sc) => {
                    const ordVal = sc.fullResultJson?.pricing?.offeredOrderValueOrder;
                    return (
                      <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                        {sc.totalOrderValueBase
                          ? formatMoney(sc.totalOrderValueBase, baseCur)
                          : "Awaiting"}
                        {showOrderCol && ordVal && (
                          <span className="block text-[11px] text-slate-500">
                            {formatMoney(ordVal, orderCur)}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">
                    Estimated Profit ({baseCur})
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {pricing?.estimatedProfitBase
                      ? formatMoney(pricing.estimatedProfitBase, baseCur)
                      : "Awaiting"}
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                      {sc.totalProfitBase
                        ? formatMoney(sc.totalProfitBase, baseCur)
                        : "Awaiting"}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">Margin %</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {pricing?.actualMarginPct !== null
                      ? formatPct(pricing?.actualMarginPct)
                      : "Awaiting"}
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                      {sc.actualMarginPct !== null
                        ? formatPct(sc.actualMarginPct)
                        : "Awaiting"}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">Cargo-Ready Date</td>
                  <td className="px-4 py-2.5 tabular-nums">
                    {formatDisplayDate(ev.feasibleCargoReadyDate)}
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 tabular-nums">
                      {formatDisplayDate(sc.feasibleCargoReadyDate)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">
                    Advance & Receipt Date
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {cashSnap?.advancePct ?? 0}%
                    {baselineAdvanceDate && (
                      <span className="block text-[11px] text-slate-500 font-sans">
                        On {formatDisplayDate(baselineAdvanceDate)}
                      </span>
                    )}
                  </td>
                  {compared.map((sc) => {
                    const advDate = getAdvanceDate(sc.fullResultJson);
                    return (
                      <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                        {sc.advancePct ?? 0}%
                        {advDate && (
                          <span className="block text-[11px] text-slate-500 font-sans">
                            On {formatDisplayDate(advDate)}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">
                    Peak Cash Requirement
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {formatMoney(ev.peakCashRequirementBase, baseCur)}
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                      {formatMoney(sc.peakCashRequirementBase, baseCur)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">Funding Gap</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {formatMoney(ev.fundingGapBase, baseCur)}
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                      {formatMoney(sc.fundingGapBase, baseCur)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">Remaining Blocker</td>
                  <td className="px-4 py-2.5 text-slate-700 max-w-xs">{ev.mainBottleneck}</td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 text-slate-700 max-w-xs">
                      {sc.mainBottleneck}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function ScenariosPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <ScenariosContent />
    </Suspense>
  );
}
