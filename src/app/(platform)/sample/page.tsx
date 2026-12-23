"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { EvaluationResultsView } from "@/components/evaluations/evaluation-results-view";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/badge";
import {
  SAMPLE_DEFAULT_OFFER_PER_UNIT,
  type SampleEvaluationPayload,
} from "@/modules/sample/sample-order";

export default function SampleOrderPage() {
  const [offerPerUnit, setOfferPerUnit] = useState<string>(SAMPLE_DEFAULT_OFFER_PER_UNIT);

  const { data, isLoading, isError, error, refetch, isFetching } =
    useQuery<SampleEvaluationPayload>({
      queryKey: ["sample-order", offerPerUnit],
      queryFn: async () => {
        const res = await fetch(
          `/api/sample/evaluate?offer=${encodeURIComponent(offerPerUnit)}`
        );
        if (!res.ok) throw new Error("Failed to evaluate sample order");
        return res.json();
      },
    });

  if (isLoading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24" />
        <Skeleton className="h-44" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card className="border-red-200 bg-red-50/50">
        <CardContent className="p-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-red-900">
            <AlertTriangle className="h-4 w-4 text-red-600" />
            <span>{(error as Error)?.message || "Could not load sample evaluation."}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => refetch()}>
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const normalizedScenarios = data.scenarios.map((sc, idx) => ({
    id: `sample-scen-${idx}`,
    name: sc.name,
    scenarioType: sc.scenarioType,
    isRecommended: sc.isRecommended,
    isFeasible: sc.isFeasible,
    primaryDecision: sc.result.primaryDecision,
    totalOrderValueBase: sc.result.pricing.offeredOrderValueBase,
    totalProfitBase: sc.result.pricing.estimatedProfitBase,
    actualMarginPct: sc.result.pricing.actualMarginPct,
    feasibleCargoReadyDate: sc.result.schedule.feasibleCargoReadyDate,
    advancePct: sc.result.cashFlow.advancePct,
    peakCashRequirementBase: sc.result.cashFlow.peakCashRequirementBase,
    fundingGapBase: sc.result.cashFlow.fundingGapBase,
    mainBottleneck: sc.result.mainBottleneck,
  }));

  return (
    <EvaluationResultsView
      mode="sample"
      headerMeta={{
        rfqNumber: data.rfqNumber,
        buyerName: data.buyerName,
        buyerCountry: data.buyerCountry,
        versionNumber: 1,
        isLatest: true,
        createdAt: data.input.evaluationReferenceDate,
        freightResponsibility: data.input.freight.responsibility,
      }}
      result={data.result}
      scenarios={normalizedScenarios}
      aiExplanation={data.explanation}
      sampleControls={{
        currentOfferPerUnit: data.offeredPricePerUnit,
        targetPricePerUnit: data.targetPricePerUnit,
        isUpdating: isFetching,
        onApplyOfferPerUnit: (price: number) => setOfferPerUnit(String(price)),
        onResetSample: () => setOfferPerUnit(SAMPLE_DEFAULT_OFFER_PER_UNIT),
      }}
    />
  );
}
