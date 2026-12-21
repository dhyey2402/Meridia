import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(request.url);
    const decisionFilter = searchParams.get("decision") || "";
    const buyerFilter = (searchParams.get("buyer") || "").trim();
    const productIdFilter = searchParams.get("productId") || "";
    const statusFilter = searchParams.get("status") || "";
    const fromDate = searchParams.get("from") || "";
    const toDate = searchParams.get("to") || "";

    const rfqs = await prisma.rFQ.findMany({
      where: {
        companyId: session.companyId,
        status: statusFilter ? (statusFilter as never) : { not: "ARCHIVED" },
        ...(decisionFilter ? { latestDecision: decisionFilter as never } : {}),
        ...(buyerFilter
          ? { buyerName: { contains: buyerFilter, mode: "insensitive" } }
          : {}),
        ...(productIdFilter
          ? { lineItems: { some: { productId: productIdFilter } } }
          : {}),
        ...(fromDate || toDate
          ? {
              rfqDate: {
                ...(fromDate ? { gte: new Date(`${fromDate}T00:00:00.000Z`) } : {}),
                ...(toDate ? { lte: new Date(`${toDate}T23:59:59.999Z`) } : {}),
              },
            }
          : {}),
      },
      include: {
        lineItems: {
          include: { product: { select: { id: true, name: true, sku: true } } },
        },
        evaluations: {
          where: { isLatest: true },
          take: 1,
        },
      },
      orderBy: { rfqDate: "desc" },
    });

    const [resources, commitments, products, settings] = await Promise.all([
      prisma.productionResource.findMany({
        where: { companyId: session.companyId, isActive: true },
      }),
      prisma.productionCommitment.findMany({
        where: { companyId: session.companyId, status: "CONFIRMED" },
        include: { resource: { select: { id: true, name: true, code: true } } },
      }),
      prisma.product.findMany({
        where: { companyId: session.companyId, isArchived: false },
        select: { id: true, name: true, sku: true },
        orderBy: { name: "asc" },
      }),
      prisma.companySettings.findUnique({
        where: { companyId: session.companyId },
      }),
    ]);

    // Aggregate ONLY latest evaluations per RFQ (zero double-counting!)
    const decisionCounts: Record<string, number> = {
      ACCEPT: 0,
      REPRICE: 0,
      CHANGE_DATE: 0,
      CHANGE_TERMS: 0,
      NEED_INPUT: 0,
    };

    let evaluatedCount = 0;
    let awaitingCount = 0;
    let totalEvaluatedValueBase = new Decimal(0);
    let totalPeakWcExposureBase = new Decimal(0);
    let marginSum = new Decimal(0);
    let marginCount = 0;

    const bottleneckCounts = new Map<string, number>();
    const monthlyTrendMap = new Map<string, { month: string; valueBase: number; count: number }>();

    const recentEvaluations: Array<{
      evaluationId: string;
      rfqId: string;
      rfqNumber: string;
      buyerName: string;
      buyerCountry: string;
      orderCurrency: string;
      versionNumber: number;
      primaryDecision: string;
      offeredOrderValueBase: string | null;
      actualMarginPct: string | null;
      feasibleCargoReadyDate: Date | null;
      requestedCargoReadyDate: Date;
      peakCashRequirementBase: string | null;
      fundingGapBase: string | null;
      mainBottleneck: string;
      createdAt: Date;
    }> = [];

    for (const rfq of rfqs) {
      const latestEval = rfq.evaluations[0];
      if (!latestEval) {
        awaitingCount++;
        continue;
      }
      evaluatedCount++;
      decisionCounts[latestEval.primaryDecision] =
        (decisionCounts[latestEval.primaryDecision] ?? 0) + 1;

      const val = latestEval.offeredOrderValueBase
        ? new Decimal(latestEval.offeredOrderValueBase.toString())
        : latestEval.minimumSafeOrderValueBase
        ? new Decimal(latestEval.minimumSafeOrderValueBase.toString())
        : new Decimal(0);
      totalEvaluatedValueBase = totalEvaluatedValueBase.plus(val);

      if (latestEval.peakCashRequirementBase) {
        totalPeakWcExposureBase = totalPeakWcExposureBase.plus(
          new Decimal(latestEval.peakCashRequirementBase.toString())
        );
      }

      if (latestEval.actualMarginPct !== null) {
        marginSum = marginSum.plus(new Decimal(latestEval.actualMarginPct.toString()));
        marginCount++;
      }

      if (latestEval.bottleneckCategory && latestEval.bottleneckCategory !== "NONE") {
        bottleneckCounts.set(
          latestEval.bottleneckCategory,
          (bottleneckCounts.get(latestEval.bottleneckCategory) ?? 0) + 1
        );
      }

      const monthKey = rfq.rfqDate.toISOString().slice(0, 7);
      const prevMonth = monthlyTrendMap.get(monthKey) ?? {
        month: monthKey,
        valueBase: 0,
        count: 0,
      };
      prevMonth.valueBase += val.toNumber();
      prevMonth.count += 1;
      monthlyTrendMap.set(monthKey, prevMonth);

      recentEvaluations.push({
        evaluationId: latestEval.id,
        rfqId: rfq.id,
        rfqNumber: rfq.rfqNumber,
        buyerName: rfq.buyerName,
        buyerCountry: rfq.buyerCountry,
        orderCurrency: rfq.orderCurrency,
        versionNumber: latestEval.versionNumber,
        primaryDecision: latestEval.primaryDecision,
        offeredOrderValueBase: latestEval.offeredOrderValueBase?.toString() ?? null,
        actualMarginPct: latestEval.actualMarginPct?.toString() ?? null,
        feasibleCargoReadyDate: latestEval.feasibleCargoReadyDate,
        requestedCargoReadyDate: rfq.requestedCargoReadyDate,
        peakCashRequirementBase: latestEval.peakCashRequirementBase?.toString() ?? null,
        fundingGapBase: latestEval.fundingGapBase?.toString() ?? null,
        mainBottleneck: latestEval.mainBottleneck,
        createdAt: latestEval.createdAt,
      });
    }

    // Confirmed Production Commitments vs Hypothetical RFQ utilization
    let totalMonthlyEffectiveCapacityHrs = new Decimal(0);
    for (const res of resources) {
      const dailyNet = new Decimal(res.machineCount)
        .mul(new Decimal(res.workingHoursPerDay.toString()))
        .mul(res.shifts)
        .minus(
          new Decimal(res.plannedDowntimeHoursPerDay.toString()).mul(res.machineCount)
        )
        .mul(new Decimal(res.efficiencyPct.toString()).div(100));
      totalMonthlyEffectiveCapacityHrs = totalMonthlyEffectiveCapacityHrs.plus(
        Decimal.max(new Decimal(0), dailyNet).mul(26)
      );
    }

    const confirmedCommittedHours = commitments.reduce(
      (acc, c) => acc.plus(new Decimal(c.committedHoursTotal.toString())),
      new Decimal(0)
    );
    const confirmedUtilizationPct = totalMonthlyEffectiveCapacityHrs.gt(0)
      ? Decimal.min(
          new Decimal(100),
          confirmedCommittedHours.div(totalMonthlyEffectiveCapacityHrs).mul(100)
        )
      : new Decimal(0);

    const upcomingDeadlines = rfqs
      .filter((r) => r.requestedCargoReadyDate.getTime() >= Date.now() - 86_400_000)
      .sort(
        (a, b) =>
          a.requestedCargoReadyDate.getTime() - b.requestedCargoReadyDate.getTime()
      )
      .slice(0, 8)
      .map((r) => ({
        rfqId: r.id,
        rfqNumber: r.rfqNumber,
        buyerName: r.buyerName,
        requestedCargoReadyDate: r.requestedCargoReadyDate,
        feasibleCargoReadyDate: r.evaluations[0]?.feasibleCargoReadyDate ?? null,
        decision: r.latestDecision ?? "PENDING",
        evaluationId: r.evaluations[0]?.id ?? null,
      }));

    const uniqueBuyers = Array.from(new Set(rfqs.map((r) => r.buyerName))).sort();

    return NextResponse.json({
      metrics: {
        totalRfqs: rfqs.length,
        evaluatedCount,
        awaitingCount,
        decisionCounts,
        totalEvaluatedValueBase: totalEvaluatedValueBase.toFixed(2),
        avgMarginPct:
          marginCount > 0 ? marginSum.div(marginCount).toFixed(4) : null,
        totalHypotheticalPeakWcBase: totalPeakWcExposureBase.toFixed(2),
        availableWorkingCapitalBase:
          settings?.availableWorkingCapital.toString() ?? "0.00",
        confirmedCommittedHours: confirmedCommittedHours.toFixed(1),
        monthlyEffectiveCapacityHours: totalMonthlyEffectiveCapacityHrs.toFixed(1),
        confirmedUtilizationPct: confirmedUtilizationPct.toFixed(1),
      },
      charts: {
        decisionDistribution: Object.entries(decisionCounts).map(
          ([decision, count]) => ({ decision, count })
        ),
        valueTrend: Array.from(monthlyTrendMap.values()).sort((a, b) =>
          a.month.localeCompare(b.month)
        ),
        bottleneckSummary: Array.from(bottleneckCounts.entries()).map(
          ([category, count]) => ({ category, count })
        ),
      },
      recentEvaluations: recentEvaluations.slice(0, 12),
      upcomingDeadlines,
      filterOptions: {
        products,
        buyers: uniqueBuyers,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
