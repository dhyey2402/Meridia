"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Check, GitCompare } from "lucide-react";
import { DecisionBadge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";

export default function ScenariosPage() {
  const [selectedEvalId, setSelectedEvalId] = useState("");
  const [selectedScenarioIds, setSelectedScenarioIds] = useState<string[]>([]);

  const { data: reportsData, isLoading: listLoading } = useQuery({
    queryKey: ["reports-for-scenarios"],
    queryFn: async () => (await fetch("/api/reports")).json(),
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
        evaluations.find((e) => e.isLatest && e._count.scenarios > 0) ||
        evaluations[0];
      if (firstWithScenarios) setSelectedEvalId(firstWithScenarios.id);
    }
  }, [evaluations, selectedEvalId]);

  const { data: evalData, isLoading: detailLoading } = useQuery({
    queryKey: ["evaluation-scenarios", selectedEvalId],
    enabled: Boolean(selectedEvalId),
    queryFn: async () => {
      const res = await fetch(`/api/evaluations/${selectedEvalId}`);
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const ev = evalData?.evaluation;
  const scenarios = (ev?.scenarios || []) as Array<{
    id: string;
    name: string;
    scenarioType: string;
    primaryDecision: string;
    totalOrderValueBase: string | null;
    totalProfitBase: string | null;
    actualMarginPct: string | null;
    feasibleCargoReadyDate: string | null;
    advancePct: string | null;
    peakCashRequirementBase: string | null;
    fundingGapBase: string | null;
    mainBottleneck: string;
  }>;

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
  const baseCur: CurrencyCode = pricing?.baseCurrency || "INR";
  const compared = scenarios.filter((s) => selectedScenarioIds.includes(s.id));

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Side-by-Side Scenario Comparison
          </h1>
          <p className="text-xs text-slate-500">
            Compare the original RFQ baseline against up to 3 re-evaluated commercial/date/terms alternatives.
          </p>
        </div>
        {ev && (
          <Button variant="outline" size="sm" asChild>
            <Link href={`/evaluations/${ev.id}`}>Open Full Evaluation</Link>
          </Button>
        )}
      </div>

      <Card>
        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="w-full sm:w-96">
            <Select
              value={selectedEvalId}
              onChange={(e) => setSelectedEvalId(e.target.value)}
            >
              {evaluations.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.rfq.rfqNumber} (v{e.versionNumber}) — {e.rfq.buyerName} [
                  {e.primaryDecision}]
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
                  {sc.name}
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
          <CardContent className="py-12 text-center text-xs text-slate-500">
            <GitCompare className="h-8 w-8 mx-auto text-slate-300 mb-2" />
            Evaluate an RFQ first to compare scenarios.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              {ev.rfq.rfqNumber} — Baseline vs Selected Alternatives ({baseCur})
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
                  <td className="px-4 py-2.5 text-slate-500 font-medium">
                    Total Order Value
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {formatMoney(pricing?.offeredOrderValueBase, baseCur)}
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                      {formatMoney(sc.totalOrderValueBase, baseCur)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">
                    Estimated Profit
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {formatMoney(pricing?.estimatedProfitBase, baseCur)}
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                      {formatMoney(sc.totalProfitBase, baseCur)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">
                    Gross Margin %
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {formatPct(pricing?.actualMarginPct)}
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                      {formatPct(sc.actualMarginPct)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-500 font-medium">
                    Cargo-Ready Date
                  </td>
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
                    Buyer Advance %
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {ev.snapshot.cashFlowSnapshotJson?.advancePct ?? 0}%
                  </td>
                  {compared.map((sc) => (
                    <td key={sc.id} className="px-4 py-2.5 font-mono tabular-nums">
                      {sc.advancePct ?? 0}%
                    </td>
                  ))}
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
                  <td className="px-4 py-2.5 text-slate-500 font-medium">
                    Main Bottleneck
                  </td>
                  <td className="px-4 py-2.5 text-slate-700 max-w-xs">
                    {ev.mainBottleneck}
                  </td>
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
