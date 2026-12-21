import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { getAiConfigurationStatus } from "@/modules/ai/ai-service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const evaluation = await prisma.evaluation.findFirst({
      where: { id, companyId: session.companyId },
      include: {
        rfq: {
          select: {
            id: true,
            rfqNumber: true,
            buyerName: true,
            buyerCountry: true,
            buyerReference: true,
            rfqDate: true,
            destinationPort: true,
            orderCurrency: true,
            requestedCargoReadyDate: true,
            incoterm: true,
            status: true,
            currentVersion: true,
          },
        },
        createdBy: { select: { id: true, name: true, email: true } },
        snapshot: true,
        reasons: true,
        cashFlowEvents: { orderBy: { eventDate: "asc" } },
        scenarios: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!evaluation) throw new NotFoundError("Evaluation not found.");

    const versionHistory = await prisma.evaluation.findMany({
      where: { rfqId: evaluation.rfqId, companyId: session.companyId },
      orderBy: { versionNumber: "desc" },
      select: {
        id: true,
        versionNumber: true,
        isLatest: true,
        primaryDecision: true,
        offeredOrderValueBase: true,
        minimumSafeOrderValueBase: true,
        actualMarginPct: true,
        feasibleCargoReadyDate: true,
        peakCashRequirementBase: true,
        fundingGapBase: true,
        mainBottleneck: true,
        createdAt: true,
      },
    });

    return NextResponse.json({
      evaluation,
      versionHistory,
      aiConfig: getAiConfigurationStatus(),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
