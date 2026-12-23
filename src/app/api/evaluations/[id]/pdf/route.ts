import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import type { CurrencyCode } from "@/lib/currency/decimal";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import type {
  CashFlowOutput,
  PricingEngineOutput,
  ProductionScheduleOutput,
} from "@/modules/decisions/types";
import { generateEvaluationPdfBuffer } from "@/modules/reports/pdf-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const isInline = searchParams.get("inline") === "1";

    const evaluation = await prisma.evaluation.findFirst({
      where: { id, companyId: session.companyId },
      include: {
        snapshot: true,
        reasons: true,
        scenarios: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!evaluation || !evaluation.snapshot) {
      throw new NotFoundError("Evaluation snapshot not found.");
    }

    const calcSnap = evaluation.snapshot.calculationsSnapshotJson as unknown as {
      pricing: PricingEngineOutput;
      keyAssumptions: string[];
    };
    const scheduleSnap = evaluation.snapshot
      .timelineSnapshotJson as unknown as ProductionScheduleOutput;
    const cashFlowSnap = evaluation.snapshot
      .cashFlowSnapshotJson as unknown as CashFlowOutput;

    const inputSnap = (evaluation.snapshot.inputSnapshotJson ?? null) as {
      rfqNumber?: string;
      buyerName?: string;
      buyerCountry?: string;
      rfqDate?: string;
      orderCurrency?: CurrencyCode;
      requestedCargoReadyDate?: string;
      freight?: { incotermReference?: string | null };
    } | null;

    const companySnap = (evaluation.snapshot.companySnapshotJson ?? null) as {
      name: string;
      registeredName: string;
      city: string;
      state: string;
      country: string;
      gstin: string | null;
      iec: string | null;
      email: string;
      phone: string;
    } | null;

    const rfqSnap = (evaluation.snapshot.rfqMetadataSnapshotJson ?? null) as {
      rfqNumber: string;
      buyerName: string;
      buyerCountry: string;
      buyerReference: string | null;
      rfqDate: string;
      destinationPort: string | null;
      orderCurrency: CurrencyCode;
      requestedCargoReadyDate: string;
      incoterm: string | null;
    } | null;

    const scenariosSnap = evaluation.snapshot.scenariosSnapshotJson as Array<{
      name: string;
      primaryDecision: typeof evaluation.primaryDecision;
      totalOrderValueBase: string | null;
      actualMarginPct: string | null;
      feasibleCargoReadyDate: string | null;
      peakCashRequirementBase: string | null;
      fundingGapBase: string | null;
      isFeasible: boolean;
    }> | null;

    const resolvedCompany = companySnap ?? {
      name: "Legacy Snapshot (Company Details Unavailable)",
      registeredName: "Not captured in legacy snapshot",
      city: "Not captured",
      state: "Not captured",
      country: "Not captured",
      gstin: null,
      iec: null,
      email: "Not captured in legacy snapshot",
      phone: "Not captured",
    };

    const resolvedRfq = {
      rfqNumber: rfqSnap?.rfqNumber ?? inputSnap?.rfqNumber ?? "LEGACY-RFQ",
      buyerName:
        rfqSnap?.buyerName ??
        inputSnap?.buyerName ??
        "Not captured in legacy snapshot",
      buyerCountry:
        rfqSnap?.buyerCountry ??
        inputSnap?.buyerCountry ??
        "Not captured in legacy snapshot",
      buyerReference: rfqSnap
        ? rfqSnap.buyerReference
        : "Not captured in legacy snapshot",
      rfqDate: new Date(
        `${rfqSnap?.rfqDate ?? inputSnap?.rfqDate ?? evaluation.createdAt.toISOString().slice(0, 10)}T00:00:00.000Z`
      ),
      destinationPort: rfqSnap
        ? rfqSnap.destinationPort
        : "Not captured in legacy snapshot",
      orderCurrency: (rfqSnap?.orderCurrency ??
        inputSnap?.orderCurrency ??
        calcSnap.pricing.orderCurrency) as CurrencyCode,
      requestedCargoReadyDate: new Date(
        `${
          rfqSnap?.requestedCargoReadyDate ??
          inputSnap?.requestedCargoReadyDate ??
          evaluation.requestedCargoReadyDate.toISOString().slice(0, 10)
        }T00:00:00.000Z`
      ),
      incoterm: rfqSnap
        ? rfqSnap.incoterm
        : inputSnap?.freight?.incotermReference ?? "Not captured in legacy snapshot",
    };

    const resolvedScenarios = scenariosSnap
      ? scenariosSnap.map((sc) => ({
          name: sc.name,
          primaryDecision: sc.primaryDecision,
          totalOrderValueBase: sc.totalOrderValueBase,
          actualMarginPct: sc.actualMarginPct,
          feasibleCargoReadyDate: sc.feasibleCargoReadyDate
            ? new Date(`${sc.feasibleCargoReadyDate}T00:00:00.000Z`)
            : null,
          peakCashRequirementBase: sc.peakCashRequirementBase,
          fundingGapBase: sc.fundingGapBase,
          isFeasible: sc.isFeasible,
        }))
      : evaluation.scenarios
          .filter((sc) => sc.scenarioType !== "CUSTOM")
          .map((sc) => ({
            name: sc.name,
            primaryDecision: sc.primaryDecision,
            totalOrderValueBase: sc.totalOrderValueBase?.toString() ?? null,
            actualMarginPct: sc.actualMarginPct?.toString() ?? null,
            feasibleCargoReadyDate: sc.feasibleCargoReadyDate,
            peakCashRequirementBase: sc.peakCashRequirementBase?.toString() ?? null,
            fundingGapBase: sc.fundingGapBase?.toString() ?? null,
            isFeasible: sc.isFeasible,
          }));

    const pdfBuffer = await generateEvaluationPdfBuffer({
      company: resolvedCompany,
      rfq: resolvedRfq,
      evaluation: {
        id: evaluation.id,
        versionNumber: evaluation.versionNumber,
        createdAt: evaluation.createdAt,
        primaryDecision: evaluation.primaryDecision,
        executiveRecommendation: evaluation.executiveRecommendation,
        mainBottleneck: evaluation.mainBottleneck,
        commercialStatus: evaluation.commercialStatus,
        productionStatus: evaluation.productionStatus,
        materialStatus: evaluation.materialStatus,
        deadlineStatus: evaluation.deadlineStatus,
        workingCapitalStatus: evaluation.workingCapitalStatus,
        paymentTermsStatus: evaluation.paymentTermsStatus,
      },
      snapshot: {
        pricing: calcSnap.pricing,
        keyAssumptions: calcSnap.keyAssumptions ?? [],
        schedule: scheduleSnap,
        cashFlow: cashFlowSnap,
      },
      reasons: evaluation.reasons.map((r) => ({
        domain: r.domain,
        severity: r.severity,
        title: r.title,
        explanation: r.explanation,
      })),
      scenarios: resolvedScenarios,
    });

    const filename = `Meridia_${resolvedRfq.rfqNumber}_v${evaluation.versionNumber}.pdf`;

    const disposition = isInline ? "inline" : "attachment";

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${filename}"`,
        "Cache-Control": "private, max-age=0, no-store",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
