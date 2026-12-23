import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import {
  generateEvaluationExplanation,
  getAiConfigurationStatus,
} from "@/modules/ai/ai-service";
import type {
  CashFlowOutput,
  FullEvaluationResult,
  PricingEngineOutput,
  ProductionScheduleOutput,
} from "@/modules/decisions/types";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    enforceRateLimit(`ai-explain:${session.companyId}`, 20, 60_000);
    const { id } = await context.params;

    const evaluation = await prisma.evaluation.findFirst({
      where: { id, companyId: session.companyId },
      include: {
        rfq: true,
        snapshot: true,
        reasons: true,
      },
    });

    if (!evaluation || !evaluation.snapshot) {
      throw new NotFoundError("Evaluation not found.");
    }

    const calcSnap = evaluation.snapshot.calculationsSnapshotJson as unknown as {
      pricing: PricingEngineOutput;
      keyAssumptions: string[];
    };
    const scheduleSnap = evaluation.snapshot
      .timelineSnapshotJson as unknown as ProductionScheduleOutput;
    const cashFlowSnap = evaluation.snapshot
      .cashFlowSnapshotJson as unknown as CashFlowOutput;

    const reconstructedResult: FullEvaluationResult = {
      primaryDecision: evaluation.primaryDecision,
      dataCompletenessStatus: evaluation.dataCompletenessStatus,
      commercialStatus: evaluation.commercialStatus,
      productionStatus: evaluation.productionStatus,
      materialStatus: evaluation.materialStatus,
      deadlineStatus: evaluation.deadlineStatus,
      workingCapitalStatus: evaluation.workingCapitalStatus,
      paymentTermsStatus: evaluation.paymentTermsStatus,
      mainBottleneck: evaluation.mainBottleneck,
      bottleneckCategory: evaluation.bottleneckCategory,
      executiveRecommendation: evaluation.executiveRecommendation,
      keyAssumptions: calcSnap.keyAssumptions,
      reasons: evaluation.reasons.map((r) => ({
        domain: r.domain as never,
        severity: r.severity,
        reasonCode: r.reasonCode,
        title: r.title,
        explanation: r.explanation,
        actualValue: r.actualValue ?? undefined,
        thresholdValue: r.thresholdValue ?? undefined,
        correctiveAction: r.correctiveAction ?? undefined,
      })),
      pricing: calcSnap.pricing,
      schedule: scheduleSnap,
      cashFlow: cashFlowSnap,
      appliedRatesSnapshot: evaluation.snapshot.exchangeRatesSnapshotJson as never,
      appliedRulesSnapshot: evaluation.snapshot.rulesSnapshotJson as never,
    };

    const metaSnap = (evaluation.snapshot.rfqMetadataSnapshotJson ?? null) as {
      rfqNumber?: string;
      buyerName?: string;
    } | null;
    const inputSnap = (evaluation.snapshot.inputSnapshotJson ?? null) as {
      rfqNumber?: string;
      buyerName?: string;
    } | null;

    const explanation = await generateEvaluationExplanation({
      rfqNumber: metaSnap?.rfqNumber ?? inputSnap?.rfqNumber ?? evaluation.rfq.rfqNumber,
      buyerName: metaSnap?.buyerName ?? inputSnap?.buyerName ?? evaluation.rfq.buyerName,
      result: reconstructedResult,
    });

    await prisma.evaluation.update({
      where: { id: evaluation.id },
      data: {
        aiExplanationJson: explanation as unknown as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json({
      explanation,
      aiConfig: getAiConfigurationStatus(),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
