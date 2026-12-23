"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import {
  EvaluationResultsView,
  type NormalizedScenarioRow,
} from "@/components/evaluations/evaluation-results-view";
import { useBreadcrumbContext } from "@/components/layout/breadcrumb-context";
import { PdfPreviewModal } from "@/components/shared/pdf-preview-modal";
import { DecisionBadge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { formatPct } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type {
  AppliedRateSnapshot,
  CashFlowOutput,
  CompanyRulesInput,
  EvaluationPipelineInput,
  FullEvaluationResult,
  PricingEngineOutput,
  ProductionScheduleOutput,
} from "@/modules/decisions/types";

export default function EvaluationResultsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { setBreadcrumbOverride, resetBreadcrumbOverride } = useBreadcrumbContext();

  const [scenarioModalOpen, setScenarioModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);
  const [pendingEvalKey, setPendingEvalKey] = useState<string | null>(null);

  const [customScenario, setCustomScenario] = useState({
    name: "Custom Alternative",
    unitPriceMultiplierPct: "0",
    revisedCargoReadyDate: "",
    advancePct: "",
    creditDays: "",
    freightResponsibility: "",
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["evaluation", params.id],
    queryFn: async () => {
      const res = await fetch(`/api/evaluations/${params.id}`);
      if (!res.ok) throw new Error("Failed to load evaluation");
      return res.json();
    },
  });

  const ev = data?.evaluation;
  const rfq = ev?.rfq;

  useEffect(() => {
    if (ev && rfq) {
      setBreadcrumbOverride({
        parentHref: `/rfqs/${rfq.id}`,
        parentLabel: rfq.rfqNumber,
        entityLabel: `v${ev.versionNumber}`,
      });
    }
    return () => resetBreadcrumbOverride();
  }, [ev?.id, ev?.versionNumber, rfq?.id, rfq?.rfqNumber]); // eslint-disable-line react-hooks/exhaustive-deps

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
          ? `Returned existing Evaluation v${res.versionNumber}`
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
          : "Refreshed deterministic brief"
      );
      queryClient.invalidateQueries({ queryKey: ["evaluation", params.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const snapshot = ev?.snapshot;
  const calcSnap = snapshot?.calculationsSnapshotJson as
    | { pricing: PricingEngineOutput; keyAssumptions: string[] }
    | undefined;
  const schedule = snapshot?.timelineSnapshotJson as
    | ProductionScheduleOutput
    | undefined;
  const cashFlow = snapshot?.cashFlowSnapshotJson as CashFlowOutput | undefined;
  const inputSnap = snapshot?.inputSnapshotJson as EvaluationPipelineInput | undefined;

  const openCustomScenarioModal = () => {
    setCustomScenario({
      name: "Custom Alternative",
      unitPriceMultiplierPct: "0",
      revisedCargoReadyDate: schedule?.requestedCargoReadyDate ?? "",
      advancePct: cashFlow ? String(Math.round(Number(cashFlow.advancePct || 0))) : "",
      creditDays: cashFlow ? String(cashFlow.creditDays ?? 0) : "",
      freightResponsibility: "",
    });
    setScenarioModalOpen(true);
  };

  const createScenarioMutation = useMutation({
    mutationFn: async () => {
      const baselineAdvanceStr = cashFlow
        ? String(Math.round(Number(cashFlow.advancePct || 0)))
        : "";
      const baselineCreditStr = cashFlow ? String(cashFlow.creditDays ?? 0) : "";

      const payload: Record<string, unknown> = {
        name: customScenario.name.trim() || "Custom Alternative",
      };
      const pctAdj = Number(customScenario.unitPriceMultiplierPct || 0);
      if (customScenario.unitPriceMultiplierPct.trim() !== "" && pctAdj !== 0) {
        payload.unitPriceMultiplierPct = pctAdj;
      }
      if (
        customScenario.revisedCargoReadyDate &&
        customScenario.revisedCargoReadyDate !== schedule?.requestedCargoReadyDate
      ) {
        payload.revisedCargoReadyDate = customScenario.revisedCargoReadyDate;
      }
      // Only send payment term changes when actually changed from baseline
      if (
        customScenario.advancePct.trim() !== "" &&
        customScenario.advancePct.trim() !== baselineAdvanceStr
      ) {
        payload.advancePct = Number(customScenario.advancePct);
      }
      if (
        customScenario.creditDays.trim() !== "" &&
        customScenario.creditDays.trim() !== baselineCreditStr
      ) {
        payload.creditDays = Number(customScenario.creditDays);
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
      toast.success("Custom alternative evaluated and saved");
      setScenarioModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["evaluation", params.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-44" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  if (isError || !ev || !calcSnap || !schedule || !cashFlow) {
    return (
      <Card className="border-red-200 bg-red-50/40">
        <CardContent className="py-10 text-center space-y-3">
          <AlertTriangle className="h-8 w-8 mx-auto text-amber-600" />
          <div className="text-sm font-semibold text-slate-900">
            {(error as Error)?.message || "Evaluation could not be loaded"}
          </div>
          <div className="flex justify-center gap-2">
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              <RotateCcw className="h-3.5 w-3.5" />
              Retry
            </Button>
            <Button asChild size="sm">
              <Link href="/rfqs">Return to RFQs</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const reconstructedResult: FullEvaluationResult = {
    primaryDecision: ev.primaryDecision,
    dataCompletenessStatus: ev.dataCompletenessStatus,
    commercialStatus: ev.commercialStatus,
    productionStatus: ev.productionStatus,
    materialStatus: ev.materialStatus,
    deadlineStatus: ev.deadlineStatus,
    workingCapitalStatus: ev.workingCapitalStatus,
    paymentTermsStatus: ev.paymentTermsStatus,
    mainBottleneck: ev.mainBottleneck,
    bottleneckCategory: ev.bottleneckCategory,
    executiveRecommendation: ev.executiveRecommendation,
    keyAssumptions: calcSnap.keyAssumptions || [],
    reasons: (ev.reasons || []).map(
      (r: {
        domain: string;
        severity: string;
        reasonCode: string;
        title: string;
        explanation: string;
        actualValue?: string | null;
        thresholdValue?: string | null;
        correctiveAction?: string | null;
      }) => ({
        domain: r.domain as never,
        severity: r.severity as never,
        reasonCode: r.reasonCode,
        title: r.title,
        explanation: r.explanation,
        actualValue: r.actualValue ?? undefined,
        thresholdValue: r.thresholdValue ?? undefined,
        correctiveAction: r.correctiveAction ?? undefined,
      })
    ),
    pricing: calcSnap.pricing,
    schedule,
    cashFlow,
    appliedRatesSnapshot: (snapshot.exchangeRatesSnapshotJson || []) as AppliedRateSnapshot[],
    appliedRulesSnapshot: snapshot.rulesSnapshotJson as CompanyRulesInput,
  };

  const latestVersionId =
    data.versionHistory?.find((v: { isLatest: boolean }) => v.isLatest)?.id ?? null;

  const normalizedScenarios: NormalizedScenarioRow[] = (ev.scenarios || []).map(
    (sc: NormalizedScenarioRow) => ({
      id: sc.id,
      name: sc.name,
      scenarioType: sc.scenarioType,
      isRecommended: sc.isRecommended,
      isFeasible: sc.isFeasible,
      primaryDecision: sc.primaryDecision,
      totalOrderValueBase: sc.totalOrderValueBase,
      totalProfitBase: sc.totalProfitBase,
      actualMarginPct: sc.actualMarginPct,
      feasibleCargoReadyDate: sc.feasibleCargoReadyDate,
      advancePct: sc.advancePct,
      peakCashRequirementBase: sc.peakCashRequirementBase,
      fundingGapBase: sc.fundingGapBase,
      mainBottleneck: sc.mainBottleneck,
    })
  );

  return (
    <>
      <EvaluationResultsView
        mode="real"
        evaluationId={ev.id}
        headerMeta={{
          rfqId: rfq.id,
          rfqNumber: rfq.rfqNumber,
          buyerName: rfq.buyerName,
          buyerCountry: rfq.buyerCountry,
          versionNumber: ev.versionNumber,
          isLatest: ev.isLatest,
          latestVersionId,
          createdAt: ev.createdAt,
          freightResponsibility: inputSnap?.freight?.responsibility,
          hasLegacyLimitations: !ev.companySnapshot,
        }}
        result={reconstructedResult}
        scenarios={normalizedScenarios}
        onReEvaluate={() => {
          const key = pendingEvalKey ?? crypto.randomUUID();
          setPendingEvalKey(key);
          reEvaluateMutation.mutate({ rfqId: rfq.id, idempotencyKey: key });
        }}
        isReEvaluating={reEvaluateMutation.isPending}
        onOpenCreateScenario={openCustomScenarioModal}
        onOpenHistory={() => setHistoryModalOpen(true)}
        historyCount={data.versionHistory?.length ?? 1}
        onOpenPdf={() => setPdfPreviewOpen(true)}
        aiExplanation={ev.aiExplanationJson}
        aiConfigured={Boolean(data.aiConfig?.configured)}
        onRegenerateAi={() => explainMutation.mutate()}
        isRegeneratingAi={explainMutation.isPending}
      />

      {/* Custom Scenario Dialog (Initialized directly from baseline!) */}
      <Dialog open={scenarioModalOpen} onOpenChange={setScenarioModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Custom Alternative</DialogTitle>
            <DialogDescription>
              Starts from the exact baseline of {rfq.rfqNumber} (v{ev.versionNumber}). Any untouched parameters stay equal to your baseline order.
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
                <Label>Price Change (% vs baseline)</Label>
                <Input
                  type="number"
                  step="0.5"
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
                <Label>Cargo-Ready Date</Label>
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
                <Label>Advance Payment (%)</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  value={customScenario.advancePct}
                  onChange={(e) =>
                    setCustomScenario({ ...customScenario, advancePct: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Balance Credit Days</Label>
                <Input
                  type="number"
                  min="0"
                  value={customScenario.creditDays}
                  onChange={(e) =>
                    setCustomScenario({ ...customScenario, creditDays: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Freight Responsibility</Label>
              <Select
                value={customScenario.freightResponsibility}
                onChange={(e) =>
                  setCustomScenario({
                    ...customScenario,
                    freightResponsibility: e.target.value,
                  })
                }
              >
                <option value="">
                  Keep baseline ({inputSnap?.freight?.responsibility ?? "BUYER_PAID"})
                </option>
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
              Every evaluation preserves its rules, FX rates, cost sources, and alternatives permanently.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {(data.versionHistory || []).map(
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
                      Version {v.versionNumber} {v.isLatest ? "(Latest)" : "(Archived)"}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {formatDisplayDate(v.createdAt)} · Margin:{" "}
                      {v.actualMarginPct !== null ? formatPct(v.actualMarginPct) : "Awaiting"}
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
    </>
  );
}
