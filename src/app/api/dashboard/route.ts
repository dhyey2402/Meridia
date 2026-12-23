import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import {
  addCalendarDays,
  isWorkingDay,
  toIsoDate,
  toUtcDate,
  type WeekdayCode,
} from "@/lib/dates/calendar";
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
          include: {
            reasons: {
              where: { severity: "BLOCKING" },
              take: 5,
            },
            snapshot: {
              select: { calculationsSnapshotJson: true },
            },
          },
        },
      },
      orderBy: { rfqDate: "desc" },
    });

    const [
      resources,
      commitments,
      products,
      settings,
      productsWithCostCount,
      unfilteredRfqs,
      settingsAudit,
    ] = await Promise.all([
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
        orderBy: { createdAt: "desc" },
      }),
      prisma.companySettings.findUnique({
        where: { companyId: session.companyId },
      }),
      prisma.product.count({
        where: {
          companyId: session.companyId,
          isArchived: false,
          costHistories: { some: {} },
        },
      }),
      prisma.rFQ.findMany({
        where: { companyId: session.companyId, status: { not: "ARCHIVED" } },
        select: {
          id: true,
          rfqNumber: true,
          buyerName: true,
          status: true,
          latestDecision: true,
          requestedCargoReadyDate: true,
          orderCurrency: true,
        },
      }),
      prisma.auditLog.findFirst({
        where: {
          companyId: session.companyId,
          entityType: "COMPANY_SETTINGS",
          action: "UPDATED",
        },
        select: { id: true },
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

    // Confirmed Production Commitments vs Hypothetical RFQ utilization over an actual 30-day working calendar
    const windowStart = toUtcDate(new Date());
    const windowDays = 30;
    const companyHolidays = Array.isArray(settings?.holidays)
      ? (settings.holidays as string[])
      : [];
    const dailyCapMap = new Map<string, Map<string, Decimal>>();
    let totalMonthlyEffectiveCapacityHrs = new Decimal(0);

    for (const res of resources) {
      const resWorkingDays = Array.isArray(res.workingDays)
        ? (res.workingDays as WeekdayCode[])
        : Array.isArray(settings?.workingDays)
        ? (settings.workingDays as WeekdayCode[])
        : (["MON", "TUE", "WED", "THU", "FRI", "SAT"] as WeekdayCode[]);
      const resMaintDates = Array.isArray(res.maintenanceDates)
        ? (res.maintenanceDates as string[])
        : [];
      const combinedNonWorking = Array.from(new Set([...companyHolidays, ...resMaintDates]));
      const dayMap = new Map<string, Decimal>();

      const perMachineGross = new Decimal(res.workingHoursPerDay.toString())
        .mul(res.shifts)
        .minus(new Decimal(res.plannedDowntimeHoursPerDay.toString()))
        .mul(new Decimal(res.efficiencyPct.toString()).div(100));
      const dailyNetTotal = Decimal.max(new Decimal(0), perMachineGross).mul(res.machineCount);

      for (let d = 0; d < windowDays; d++) {
        const dayUtc = addCalendarDays(windowStart, d);
        if (!isWorkingDay(dayUtc, resWorkingDays, combinedNonWorking)) continue;
        const iso = toIsoDate(dayUtc);
        dayMap.set(iso, dailyNetTotal);
        totalMonthlyEffectiveCapacityHrs = totalMonthlyEffectiveCapacityHrs.plus(dailyNetTotal);
      }
      dailyCapMap.set(res.id, dayMap);
    }

    let confirmedCommittedHours = new Decimal(0);
    for (const c of commitments) {
      const dayMap = dailyCapMap.get(c.resourceId);
      if (!dayMap) continue;
      let remaining = new Decimal(c.committedHoursTotal.toString());
      const perDayCap = new Decimal(c.committedHoursPerDay.toString());
      const startUtc = toUtcDate(c.startDate);
      const endUtc = toUtcDate(c.endDate);

      for (let d = 0; d < windowDays && remaining.gt(0); d++) {
        const dayUtc = addCalendarDays(windowStart, d);
        if (dayUtc.getTime() < startUtc.getTime() || dayUtc.getTime() > endUtc.getTime()) {
          continue;
        }
        const iso = toIsoDate(dayUtc);
        const avail = dayMap.get(iso);
        if (!avail || avail.lte(0)) continue;
        const alloc = Decimal.min(avail, perDayCap, remaining);
        dayMap.set(iso, avail.minus(alloc));
        remaining = remaining.minus(alloc);
        confirmedCommittedHours = confirmedCommittedHours.plus(alloc);
      }
    }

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

    // Build Attention Queue from filtered RFQs (non-ACCEPT evaluations + unfinished drafts)
    const attentionQueue = rfqs
      .filter((r) => {
        const latest = r.evaluations[0];
        if (!latest) return true; // Draft or ready without evaluation
        return latest.primaryDecision !== "ACCEPT";
      })
      .map((r) => {
        const latest = r.evaluations[0];
        if (!latest) {
          const estimatedOffer = r.lineItems.reduce((sum, li) => {
            if (!li.buyerOfferedPrice) return sum;
            return sum.plus(
              new Decimal(li.quantity.toString()).mul(li.buyerOfferedPrice.toString())
            );
          }, new Decimal(0));
          return {
            rfqId: r.id,
            evaluationId: null as string | null,
            rfqNumber: r.rfqNumber,
            buyerName: r.buyerName,
            orderCurrency: r.orderCurrency,
            orderValueOrder: estimatedOffer.gt(0) ? estimatedOffer.toFixed(2) : null,
            requestedCargoReadyDate: r.requestedCargoReadyDate,
            recommendation: "DRAFT",
            mainReason: "Draft order awaiting completion and evaluation.",
            nextActionLabel: "Resume draft",
            nextActionHref: `/rfqs/${r.id}`,
          };
        }

        const calcPricing = (
          latest.snapshot?.calculationsSnapshotJson as {
            pricing?: {
              offeredOrderValueOrder?: string | null;
              minimumSafeOrderValueOrder?: string | null;
            };
          } | null
        )?.pricing;
        const orderVal =
          calcPricing?.offeredOrderValueOrder ??
          calcPricing?.minimumSafeOrderValueOrder ??
          null;

        let nextActionLabel = "Review order";
        let nextActionHref = `/evaluations/${latest.id}`;
        if (latest.primaryDecision === "REPRICE") {
          nextActionLabel = "Review counteroffer";
        } else if (latest.primaryDecision === "CHANGE_DATE") {
          nextActionLabel = "Review revised date";
        } else if (latest.primaryDecision === "CHANGE_TERMS") {
          nextActionLabel = "Review funding gap";
        } else if (latest.primaryDecision === "NEED_INPUT") {
          nextActionHref = `/rfqs/${r.id}`;
          const blockingReasons = latest.reasons.filter(
            (rs) => rs.severity === "BLOCKING" || rs.severity === "WARNING"
          );
          const primaryText = `${latest.mainBottleneck} ${blockingReasons
            .map((rs) => `${rs.title} ${rs.explanation}`)
            .join(" ")}`.toLowerCase();
          if (
            primaryText.includes("historical cost") ||
            primaryText.includes("cost record") ||
            primaryText.includes("unit cost")
          ) {
            nextActionLabel = "Add product cost";
          } else if (
            primaryText.includes("arrival") ||
            primaryText.includes("lead time") ||
            primaryText.includes("material date") ||
            primaryText.includes("shortage")
          ) {
            nextActionLabel = "Add material date";
          } else if (primaryText.includes("exchange rate") || primaryText.includes("fx")) {
            nextActionLabel = "Add exchange rate";
          } else if (
            primaryText.includes("offered") ||
            primaryText.includes("offer")
          ) {
            nextActionLabel = "Add buyer offer";
          } else if (
            primaryText.includes("payment") ||
            primaryText.includes("shipment") ||
            primaryText.includes("bill of lading")
          ) {
            nextActionLabel = "Add payment date";
          } else {
            nextActionLabel = "Complete missing fields";
          }
        }

        return {
          rfqId: r.id,
          evaluationId: latest.id,
          rfqNumber: r.rfqNumber,
          buyerName: r.buyerName,
          orderCurrency: r.orderCurrency,
          orderValueOrder: orderVal,
          requestedCargoReadyDate: r.requestedCargoReadyDate,
          recommendation: latest.primaryDecision,
          mainReason: latest.mainBottleneck,
          nextActionLabel,
          nextActionHref,
        };
      })
      .slice(0, 12);

    const unfilteredTotalRfqs = unfilteredRfqs.length;
    const unfilteredDraftCount = unfilteredRfqs.filter(
      (r) => !r.latestDecision && (r.status === "DRAFT" || r.status === "READY_FOR_EVALUATION")
    ).length;
    const unfilteredEvaluatedCount = unfilteredRfqs.filter(
      (r) => r.status === "EVALUATED" || Boolean(r.latestDecision)
    ).length;

    const rulesConfigured = Boolean(settingsAudit) || Boolean(
      settings &&
        (Number(settings.defaultTargetMargin) !== 0.2 ||
          Number(settings.minAcceptableMargin) !== 0.12 ||
          Number(settings.marginTolerance) !== 0 ||
          settings.maxOrderConcessionBase !== null ||
          Number(settings.availableWorkingCapital) !== 1500000)
    );

    return NextResponse.json({
      metrics: {
        totalRfqs: rfqs.length,
        unfilteredTotalRfqs,
        unfilteredDraftCount,
        unfilteredEvaluatedCount,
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
      setupStatus: {
        rulesConfigured,
        machinesCount: resources.length,
        productsCount: products.length,
        productsWithCostCount,
        evaluatedCount: unfilteredEvaluatedCount,
        draftCount: unfilteredDraftCount,
        latestProductId: products[0]?.id ?? null,
      },
      attentionQueue,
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
