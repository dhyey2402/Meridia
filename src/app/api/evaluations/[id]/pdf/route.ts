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
        company: true,
        rfq: true,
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

    const pdfBuffer = await generateEvaluationPdfBuffer({
      company: {
        name: evaluation.company.name,
        registeredName: evaluation.company.registeredName,
        city: evaluation.company.city,
        state: evaluation.company.state,
        country: evaluation.company.country,
        gstin: evaluation.company.gstin,
        iec: evaluation.company.iec,
        email: evaluation.company.email,
        phone: evaluation.company.phone,
      },
      rfq: {
        rfqNumber: evaluation.rfq.rfqNumber,
        buyerName: evaluation.rfq.buyerName,
        buyerCountry: evaluation.rfq.buyerCountry,
        buyerReference: evaluation.rfq.buyerReference,
        rfqDate: evaluation.rfq.rfqDate,
        destinationPort: evaluation.rfq.destinationPort,
        orderCurrency: evaluation.rfq.orderCurrency as CurrencyCode,
        requestedCargoReadyDate: evaluation.rfq.requestedCargoReadyDate,
        incoterm: evaluation.rfq.incoterm,
      },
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
      scenarios: evaluation.scenarios.map((sc) => ({
        name: sc.name,
        primaryDecision: sc.primaryDecision,
        totalOrderValueBase: sc.totalOrderValueBase?.toString() ?? null,
        actualMarginPct: sc.actualMarginPct?.toString() ?? null,
        feasibleCargoReadyDate: sc.feasibleCargoReadyDate,
        peakCashRequirementBase: sc.peakCashRequirementBase?.toString() ?? null,
        fundingGapBase: sc.fundingGapBase?.toString() ?? null,
        isFeasible: sc.isFeasible,
      })),
    });

    const filename = `Meridia_${evaluation.rfq.rfqNumber}_v${evaluation.versionNumber}.pdf`;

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
