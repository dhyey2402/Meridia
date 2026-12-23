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

    const snapInput = (evaluation.snapshot?.inputSnapshotJson ?? null) as {
      rfqNumber?: string;
      buyerName?: string;
      buyerCountry?: string;
      rfqDate?: string;
      orderCurrency?: string;
      requestedCargoReadyDate?: string;
      freight?: { incotermReference?: string | null };
    } | null;

    const snapMeta = (evaluation.snapshot?.rfqMetadataSnapshotJson ?? null) as {
      rfqNumber?: string;
      buyerName?: string;
      buyerCountry?: string;
      buyerReference?: string | null;
      rfqDate?: string;
      destinationPort?: string | null;
      orderCurrency?: string;
      requestedCargoReadyDate?: string;
      incoterm?: string | null;
    } | null;

    const companySnapshot = (evaluation.snapshot?.companySnapshotJson ?? null) as {
      name: string;
      registeredName: string;
      city: string;
      state: string;
      country: string;
      gstin: string | null;
      iec: string | null;
      email: string;
      phone: string;
      baseCurrency: string;
    } | null;

    const immutableRfq = {
      ...evaluation.rfq,
      rfqNumber: snapMeta?.rfqNumber ?? snapInput?.rfqNumber ?? evaluation.rfq.rfqNumber,
      buyerName:
        snapMeta?.buyerName ?? snapInput?.buyerName ?? "Legacy snapshot — buyer unavailable",
      buyerCountry:
        snapMeta?.buyerCountry ?? snapInput?.buyerCountry ?? "Not captured in legacy snapshot",
      buyerReference:
        snapMeta ? snapMeta.buyerReference : "Not captured in legacy snapshot",
      rfqDate:
        snapMeta?.rfqDate ?? snapInput?.rfqDate ?? evaluation.rfq.rfqDate,
      destinationPort:
        snapMeta ? snapMeta.destinationPort : "Not captured in legacy snapshot",
      orderCurrency:
        snapMeta?.orderCurrency ?? snapInput?.orderCurrency ?? evaluation.rfq.orderCurrency,
      requestedCargoReadyDate:
        snapMeta?.requestedCargoReadyDate ??
        snapInput?.requestedCargoReadyDate ??
        evaluation.rfq.requestedCargoReadyDate,
      incoterm:
        snapMeta
          ? snapMeta.incoterm
          : snapInput?.freight?.incotermReference ?? "Not captured in legacy snapshot",
    };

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
      evaluation: {
        ...evaluation,
        rfq: immutableRfq,
        companySnapshot,
      },
      versionHistory,
      aiConfig: getAiConfigurationStatus(),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
