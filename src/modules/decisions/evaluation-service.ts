import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/database/prisma";
import type { CurrencyCode } from "@/lib/currency/decimal";
import { toIsoDate, type WeekdayCode } from "@/lib/dates/calendar";
import { ConflictError, NotFoundError } from "@/lib/errors/app-error";
import { buildDeterministicExplanation } from "@/modules/ai/ai-service";
import { recordAuditLog } from "@/modules/audit/audit-service";
import { evaluateRfqPipeline } from "@/modules/decisions/decision-engine";
import type {
  CashFlowOutput,
  CompanyRulesInput,
  DecisionType,
  EvaluationPipelineInput,
  FullEvaluationResult,
  PricingEngineOutput,
  ProductionScheduleOutput,
  RfqLineItemInput,
} from "@/modules/decisions/types";
import { generateAlternativeScenarios } from "@/modules/scenarios/scenario-engine";

export interface CompanySnapshotData {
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
}

export interface RfqMetadataSnapshotData {
  rfqNumber: string;
  buyerName: string;
  buyerCountry: string;
  buyerReference: string | null;
  rfqDate: string;
  destinationPort: string | null;
  orderCurrency: CurrencyCode;
  requestedCargoReadyDate: string;
  incoterm: string | null;
  editRevision: number;
}

export async function loadEvaluationInputFromDb(args: {
  companyId: string;
  rfqId: string;
  referenceDateOverride?: string;
}): Promise<{
  input: EvaluationPipelineInput;
  companySnapshot: CompanySnapshotData;
  rfqMetadataSnapshot: RfqMetadataSnapshotData;
  rfqRecord: {
    id: string;
    rfqNumber: string;
    buyerName: string;
    editRevision: number;
    currentVersion: number;
    status: string;
  };
}> {
  const { companyId, rfqId, referenceDateOverride } = args;

  const [company, settings, exchangeRates, resources, commitments, rfq] =
    await Promise.all([
      prisma.company.findUnique({ where: { id: companyId } }),
      prisma.companySettings.findUnique({ where: { companyId } }),
      prisma.exchangeRate.findMany({
        where: { companyId },
        orderBy: { effectiveDate: "desc" },
      }),
      prisma.productionResource.findMany({
        where: { companyId, isActive: true },
        orderBy: { code: "asc" },
      }),
      prisma.productionCommitment.findMany({
        where: { companyId, status: "CONFIRMED" },
        orderBy: { startDate: "asc" },
      }),
      prisma.rFQ.findFirst({
        where: { id: rfqId, companyId },
        include: {
          lineItems: {
            orderBy: { lineNumber: "asc" },
            include: {
              product: {
                include: {
                  defaultResource: true,
                  operations: {
                    orderBy: { sequence: "asc" },
                    include: { resource: true },
                  },
                  costHistories: {
                    orderBy: { effectiveDate: "desc" },
                    include: { components: true },
                  },
                  costComponents: true,
                },
              },
            },
          },
          materialRequirements: true,
          freightDetails: {
            include: { expenses: true },
          },
          paymentTerms: {
            include: {
              milestones: { orderBy: { sequence: "asc" } },
            },
          },
        },
      }),
    ]);

  if (!rfq || !company) {
    throw new NotFoundError("RFQ not found for this company.");
  }

  const rules: CompanyRulesInput = {
    baseCurrency: company.baseCurrency as CurrencyCode,
    defaultTargetMargin: settings?.defaultTargetMargin.toString() ?? "0.2000",
    minAcceptableMargin: settings?.minAcceptableMargin.toString() ?? "0.1200",
    marginTolerance: settings?.marginTolerance?.toString() ?? "0.0000",
    maxOrderConcessionBase: settings?.maxOrderConcessionBase?.toString() ?? null,
    availableWorkingCapital: settings?.availableWorkingCapital.toString() ?? "1500000.00",
    committedWorkingCapital: settings?.committedWorkingCapital.toString() ?? "0.00",
    defaultEfficiencyPct: settings?.defaultEfficiencyPct.toString() ?? "85.00",
    dailyWorkingHours: settings?.dailyWorkingHours.toString() ?? "8.00",
    workingDays: Array.isArray(settings?.workingDays)
      ? (settings.workingDays as WeekdayCode[])
      : ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
    holidays: Array.isArray(settings?.holidays) ? (settings.holidays as string[]) : [],
    defaultProductionBufferDays: settings?.defaultProductionBufferDays ?? 2,
    defaultMaterialLeadDays: settings?.defaultMaterialLeadDays ?? 7,
    defaultQaDurationDays: settings?.defaultQaDurationDays ?? 2,
    defaultPackagingDurationDays: settings?.defaultPackagingDurationDays ?? 1,
    costStalenessDays: settings?.costStalenessDays ?? 90,
    fxStalenessDays: settings?.fxStalenessDays ?? 30,
    decisionPriority: Array.isArray(settings?.decisionPriority)
      ? (settings.decisionPriority as DecisionType[])
      : ["NEED_INPUT", "CHANGE_DATE", "CHANGE_TERMS", "REPRICE", "ACCEPT"],
    planningHorizonDays: settings?.planningHorizonDays ?? 180,
  };

  const lineItems: RfqLineItemInput[] = rfq.lineItems.map((li) => {
    const prod = li.product;
    const ops =
      prod.operations.length > 0
        ? prod.operations.map((op) => ({
            sequence: op.sequence,
            operationName: op.operationName,
            resourceId: op.resourceId,
            resourceName: op.resource.name,
            cycleTimeMinutes: op.cycleTimeMinutes.toString(),
            setupTimeMinutes: op.setupTimeMinutes.toString(),
          }))
        : prod.defaultResourceId && prod.defaultResource
        ? [
            {
              sequence: 1,
              operationName: "Primary Manufacturing",
              resourceId: prod.defaultResourceId,
              resourceName: prod.defaultResource.name,
              cycleTimeMinutes: prod.cycleTimeMinutes.toString(),
              setupTimeMinutes: prod.setupTimeMinutes.toString(),
            },
          ]
        : [];

    return {
      id: li.id,
      lineNumber: li.lineNumber,
      productId: prod.id,
      productSku: prod.sku,
      productName: prod.name,
      typicalBatchSize: prod.typicalBatchSize,
      standardScrapPct: prod.standardScrapPct.toString(),
      defaultQaDays: prod.defaultQaDays,
      defaultPackagingDays: prod.defaultPackagingDays,
      quantity: li.quantity.toString(),
      unit: li.unit,
      buyerOfferedPrice: li.buyerOfferedPrice?.toString() ?? null,
      costSelectionMethod: li.costSelectionMethod,
      selectedCostHistoryId: li.selectedCostHistoryId,
      manualUnitCostOverride: li.manualUnitCostOverride?.toString() ?? null,
      manualCostReason: li.manualCostReason,
      scrapPctOverride: li.scrapPctOverride?.toString() ?? null,
      fixedOrderExpense: li.fixedOrderExpense.toString(),
      historicalRecords: prod.costHistories.map((h) => ({
        id: h.id,
        effectiveDate: toIsoDate(h.effectiveDate),
        batchQuantity: h.batchQuantity,
        currency: h.currency as CurrencyCode,
        unitCost: h.unitCost.toString(),
        totalBatchCost: h.totalBatchCost?.toString() ?? null,
        costSource: h.costSource,
        notes: h.notes,
        components: h.components.map((c) => ({
          category: c.category,
          costBasis: c.costBasis,
          amount: c.amount.toString(),
          currency: c.currency as CurrencyCode,
          isCashOutflow: c.isCashOutflow,
        })),
      })),
      defaultComponents: prod.costComponents.map((c) => ({
        category: c.category,
        costBasis: c.costBasis,
        amount: c.amount.toString(),
        currency: c.currency as CurrencyCode,
        isCashOutflow: c.isCashOutflow,
      })),
      operations: ops,
    };
  });

  const input: EvaluationPipelineInput = {
    rfqId: rfq.id,
    rfqNumber: rfq.rfqNumber,
    buyerName: rfq.buyerName,
    buyerCountry: rfq.buyerCountry,
    rfqDate: toIsoDate(rfq.rfqDate),
    orderCurrency: rfq.orderCurrency as CurrencyCode,
    requestedCargoReadyDate: toIsoDate(rfq.requestedCargoReadyDate),
    expectedOrderConfirmDate: rfq.expectedOrderConfirmDate
      ? toIsoDate(rfq.expectedOrderConfirmDate)
      : null,
    evaluationReferenceDate: referenceDateOverride ?? toIsoDate(new Date()),
    targetMarginOverride: rfq.targetMarginOverride?.toString() ?? null,
    productionBufferDaysOverride: rfq.productionBufferDaysOverride ?? null,
    qaDurationDaysOverride: rfq.qaDurationDaysOverride ?? null,
    packagingDurationDaysOverride: rfq.packagingDurationDaysOverride ?? null,
    availableWorkingCapitalOverride:
      rfq.availableWorkingCapitalOverride?.toString() ?? null,
    committedWorkingCapitalOverride:
      rfq.committedWorkingCapitalOverride?.toString() ?? null,
    rules,
    exchangeRates: exchangeRates.map((fx) => ({
      id: fx.id,
      sourceCurrency: fx.sourceCurrency as CurrencyCode,
      targetCurrency: fx.targetCurrency as CurrencyCode,
      rate: fx.rate.toString(),
      effectiveDate: toIsoDate(fx.effectiveDate),
      sourceNote: fx.sourceNote,
    })),
    resources: resources.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      resourceType: r.resourceType,
      machineCount: r.machineCount,
      workingHoursPerDay: r.workingHoursPerDay.toString(),
      shifts: r.shifts,
      workingDays: Array.isArray(r.workingDays)
        ? (r.workingDays as WeekdayCode[])
        : ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
      efficiencyPct: r.efficiencyPct.toString(),
      plannedDowntimeHoursPerDay: r.plannedDowntimeHoursPerDay.toString(),
      maintenanceDates: Array.isArray(r.maintenanceDates)
        ? (r.maintenanceDates as string[])
        : [],
      isActive: r.isActive,
    })),
    commitments: commitments.map((c) => ({
      id: c.id,
      resourceId: c.resourceId,
      title: c.title,
      startDate: toIsoDate(c.startDate),
      endDate: toIsoDate(c.endDate),
      committedHoursTotal: c.committedHoursTotal.toString(),
      committedHoursPerDay: c.committedHoursPerDay.toString(),
      status: c.status,
    })),
    lineItems,
    materials: rfq.materialRequirements.map((m) => ({
      id: m.id,
      rfqLineItemId: m.rfqLineItemId,
      coversCostComponentCategory: m.coversCostComponentCategory ?? null,
      materialName: m.materialName,
      requiredQuantity: m.requiredQuantity.toString(),
      availableQuantity: m.availableQuantity.toString(),
      unit: m.unit,
      procurementLeadDays: m.procurementLeadDays,
      expectedArrivalDate: m.expectedArrivalDate
        ? toIsoDate(m.expectedArrivalDate)
        : null,
      totalCost: m.totalCost?.toString() ?? null,
      currency: m.currency as CurrencyCode,
      supplierPaymentTerm: m.supplierPaymentTerm,
      supplierPaymentDate: m.supplierPaymentDate
        ? toIsoDate(m.supplierPaymentDate)
        : null,
    })),
    freight: rfq.freightDetails
      ? {
          responsibility: rfq.freightDetails.responsibility,
          incotermReference: rfq.freightDetails.incotermReference,
          namedLocation: rfq.freightDetails.namedLocation,
          insuranceResponsibility: rfq.freightDetails.insuranceResponsibility,
          confirmedZeroExporterFreight: rfq.freightDetails.confirmedZeroExporterFreight,
          expenses: rfq.freightDetails.expenses.map((e) => ({
            id: e.id,
            expenseType: e.expenseType,
            costBasis: e.costBasis,
            amount: e.amount.toString(),
            currency: e.currency as CurrencyCode,
            responsibleParty: e.responsibleParty,
            paymentDate: e.paymentDate ? toIsoDate(e.paymentDate) : null,
          })),
        }
      : {
          responsibility: "BUYER_PAID",
          insuranceResponsibility: "BUYER",
          expenses: [],
        },
    paymentTerms: rfq.paymentTerms
      ? {
          structureType: rfq.paymentTerms.structureType,
          creditDays: rfq.paymentTerms.creditDays,
          triggerEvent: rfq.paymentTerms.triggerEvent,
          milestones: rfq.paymentTerms.milestones.map((m) => ({
            id: m.id,
            sequence: m.sequence,
            description: m.description,
            percentage: m.percentage?.toString() ?? null,
            fixedAmount: m.fixedAmount?.toString() ?? null,
            expectedDate: m.expectedDate ? toIsoDate(m.expectedDate) : null,
            daysAfterTrigger: m.daysAfterTrigger ?? null,
            triggerEvent: m.triggerEvent,
            currency: m.currency as CurrencyCode,
          })),
        }
      : {
          structureType: "PARTIAL_ADVANCE",
          creditDays: 30,
          triggerEvent: "SHIPMENT_DATE",
          milestones: [],
        },
  };

  return {
    input,
    companySnapshot: {
      name: company.name,
      registeredName: company.registeredName,
      city: company.city,
      state: company.state,
      country: company.country,
      gstin: company.gstin,
      iec: company.iec,
      email: company.email,
      phone: company.phone,
      baseCurrency: company.baseCurrency,
    },
    rfqMetadataSnapshot: {
      rfqNumber: rfq.rfqNumber,
      buyerName: rfq.buyerName,
      buyerCountry: rfq.buyerCountry,
      buyerReference: rfq.buyerReference,
      rfqDate: toIsoDate(rfq.rfqDate),
      destinationPort: rfq.destinationPort,
      orderCurrency: rfq.orderCurrency as CurrencyCode,
      requestedCargoReadyDate: toIsoDate(rfq.requestedCargoReadyDate),
      incoterm: rfq.incoterm,
      editRevision: rfq.editRevision,
    },
    rfqRecord: {
      id: rfq.id,
      rfqNumber: rfq.rfqNumber,
      buyerName: rfq.buyerName,
      editRevision: rfq.editRevision,
      currentVersion: rfq.currentVersion,
      status: rfq.status,
    },
  };
}

async function findExistingIdempotentEvaluation(
  companyId: string,
  rfqId: string,
  idempotencyKey: string
) {
  const existing = await prisma.evaluation.findFirst({
    where: { companyId, rfqId, idempotencyKey },
    include: {
      snapshot: true,
      reasons: true,
      scenarios: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!existing || !existing.snapshot) return null;

  const calcSnap = existing.snapshot.calculationsSnapshotJson as unknown as {
    pricing: PricingEngineOutput;
    keyAssumptions: string[];
  };
  const reconstructedResult: FullEvaluationResult = {
    primaryDecision: existing.primaryDecision,
    dataCompletenessStatus: existing.dataCompletenessStatus,
    commercialStatus: existing.commercialStatus,
    productionStatus: existing.productionStatus,
    materialStatus: existing.materialStatus,
    deadlineStatus: existing.deadlineStatus,
    workingCapitalStatus: existing.workingCapitalStatus,
    paymentTermsStatus: existing.paymentTermsStatus,
    mainBottleneck: existing.mainBottleneck,
    bottleneckCategory: existing.bottleneckCategory,
    executiveRecommendation: existing.executiveRecommendation,
    keyAssumptions: calcSnap.keyAssumptions,
    reasons: existing.reasons.map((r) => ({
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
    schedule: existing.snapshot.timelineSnapshotJson as unknown as ProductionScheduleOutput,
    cashFlow: existing.snapshot.cashFlowSnapshotJson as unknown as CashFlowOutput,
    appliedRatesSnapshot: existing.snapshot.exchangeRatesSnapshotJson as never,
    appliedRulesSnapshot: existing.snapshot.rulesSnapshotJson as never,
  };

  return {
    evaluationId: existing.id,
    versionNumber: existing.versionNumber,
    result: reconstructedResult,
    scenarios: existing.scenarios,
    deduplicated: true,
  };
}

/**
 * Runs the authoritative evaluation pipeline + alternative scenario generation
 * and atomically saves an immutable EvaluationSnapshot, reasons, cash flow events, and scenarios.
 */
export async function executeAndPersistEvaluation(args: {
  companyId: string;
  userId: string;
  rfqId: string;
  expectedEditRevision?: number;
  referenceDateOverride?: string;
  idempotencyKey?: string;
}) {
  const cleanIdempotencyKey =
    args.idempotencyKey && args.idempotencyKey.trim().length > 0
      ? args.idempotencyKey.trim().slice(0, 128)
      : undefined;

  if (cleanIdempotencyKey) {
    const existing = await findExistingIdempotentEvaluation(
      args.companyId,
      args.rfqId,
      cleanIdempotencyKey
    );
    if (existing) return existing;
  }

  const { input, companySnapshot, rfqMetadataSnapshot, rfqRecord } =
    await loadEvaluationInputFromDb({
      companyId: args.companyId,
      rfqId: args.rfqId,
      referenceDateOverride: args.referenceDateOverride,
    });

  if (
    args.expectedEditRevision !== undefined &&
    args.expectedEditRevision !== rfqRecord.editRevision
  ) {
    throw new ConflictError(
      "This RFQ was modified in another session. Refresh before evaluating."
    );
  }

  const result = evaluateRfqPipeline(input);
  const scenarios = generateAlternativeScenarios(input, result);
  const deterministicAi = buildDeterministicExplanation({
    rfqNumber: rfqRecord.rfqNumber,
    buyerName: rfqRecord.buyerName,
    result,
  });

  const scenariosSnapshotPayload = scenarios.map((sc) => ({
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
    parameters: sc.parameters,
  }));

  try {
    const saved = await prisma.$transaction(async (tx) => {
      if (cleanIdempotencyKey) {
        const insideExisting = await tx.evaluation.findFirst({
          where: {
            companyId: args.companyId,
            rfqId: rfqRecord.id,
            idempotencyKey: cleanIdempotencyKey,
          },
        });
        if (insideExisting) {
          return { deduplicated: insideExisting };
        }
      }

      // Enforce transactional revision lock against concurrent edits
      const currentRfq = await tx.rFQ.findFirst({
        where: { id: rfqRecord.id, companyId: args.companyId },
        select: { editRevision: true },
      });
      if (!currentRfq) {
        throw new NotFoundError("RFQ not found for this company.");
      }
      if (
        args.expectedEditRevision !== undefined &&
        args.expectedEditRevision !== currentRfq.editRevision
      ) {
        throw new ConflictError(
          "This RFQ was modified in another session. Refresh before evaluating."
        );
      }

      const latestVersionRow = await tx.evaluation.findFirst({
        where: { rfqId: rfqRecord.id },
        orderBy: { versionNumber: "desc" },
        select: { versionNumber: true },
      });
      const nextVersion = (latestVersionRow?.versionNumber ?? 0) + 1;

      // Mark previous versions non-latest inside transaction
      if (nextVersion > 1) {
        await tx.evaluation.updateMany({
          where: { rfqId: rfqRecord.id, isLatest: true },
          data: { isLatest: false },
        });
      }

      const evaluation = await tx.evaluation.create({
        data: {
          companyId: args.companyId,
          rfqId: rfqRecord.id,
          versionNumber: nextVersion,
          idempotencyKey: cleanIdempotencyKey ?? null,
          isLatest: true,
        primaryDecision: result.primaryDecision,
        dataCompletenessStatus: result.dataCompletenessStatus,
        commercialStatus: result.commercialStatus,
        productionStatus: result.productionStatus,
        materialStatus: result.materialStatus,
        deadlineStatus: result.deadlineStatus,
        workingCapitalStatus: result.workingCapitalStatus,
        paymentTermsStatus: result.paymentTermsStatus,
        mainBottleneck: result.mainBottleneck,
        bottleneckCategory: result.bottleneckCategory,
        offeredOrderValueBase: result.pricing.offeredOrderValueBase,
        totalExporterCostBase: result.pricing.totalExporterCostBase,
        minimumSafeOrderValueBase: result.pricing.minimumSafeOrderValueBase,
        actualMarginPct: result.pricing.actualMarginPct,
        targetMarginPct: result.pricing.targetMarginPct,
        feasibleCargoReadyDate: result.schedule.feasibleCargoReadyDate
          ? new Date(`${result.schedule.feasibleCargoReadyDate}T00:00:00.000Z`)
          : null,
        requestedCargoReadyDate: new Date(
          `${result.schedule.requestedCargoReadyDate}T00:00:00.000Z`
        ),
        delayDays: result.schedule.delayDays,
        peakCashRequirementBase: result.cashFlow.peakCashRequirementBase,
        peakCashDate: result.cashFlow.peakCashDate
          ? new Date(`${result.cashFlow.peakCashDate}T00:00:00.000Z`)
          : null,
        fundingGapBase: result.cashFlow.fundingGapBase,
        availableUncommittedWcBase: result.cashFlow.availableUncommittedWcBase,
        executiveRecommendation: result.executiveRecommendation,
        aiExplanationJson: deterministicAi as unknown as Prisma.InputJsonValue,
        createdByUserId: args.userId,
      },
    });

      await tx.evaluationSnapshot.create({
        data: {
          evaluationId: evaluation.id,
          companySnapshotJson: companySnapshot as unknown as Prisma.InputJsonValue,
          rfqMetadataSnapshotJson: rfqMetadataSnapshot as unknown as Prisma.InputJsonValue,
          inputSnapshotJson: input as unknown as Prisma.InputJsonValue,
          rulesSnapshotJson:
            result.appliedRulesSnapshot as unknown as Prisma.InputJsonValue,
          exchangeRatesSnapshotJson:
            result.appliedRatesSnapshot as unknown as Prisma.InputJsonValue,
          costRecordsSnapshotJson:
            result.pricing.costResolutions as unknown as Prisma.InputJsonValue,
          calculationsSnapshotJson: {
            pricing: result.pricing,
            keyAssumptions: result.keyAssumptions,
          } as unknown as Prisma.InputJsonValue,
          timelineSnapshotJson: result.schedule as unknown as Prisma.InputJsonValue,
          cashFlowSnapshotJson: result.cashFlow as unknown as Prisma.InputJsonValue,
          scenariosSnapshotJson: scenariosSnapshotPayload as unknown as Prisma.InputJsonValue,
        },
      });

    if (result.reasons.length > 0) {
      await tx.decisionReason.createMany({
        data: result.reasons.map((r) => ({
          evaluationId: evaluation.id,
          domain: r.domain,
          severity: r.severity,
          reasonCode: r.reasonCode,
          title: r.title,
          explanation: r.explanation,
          actualValue: r.actualValue ?? null,
          thresholdValue: r.thresholdValue ?? null,
          correctiveAction: r.correctiveAction ?? null,
        })),
      });
    }

    if (result.cashFlow.events.length > 0) {
      await tx.cashFlowEvent.createMany({
        data: result.cashFlow.events.map((e) => ({
          evaluationId: evaluation.id,
          eventDate: new Date(`${e.eventDate}T00:00:00.000Z`),
          direction: e.direction,
          category: e.category,
          description: e.description,
          amountOrderCurrency: e.amountOrderCurrency,
          currency: e.currency,
          amountBaseCurrency: e.amountBaseCurrency,
          runningBalanceBase: e.runningBalanceBase,
          isConfirmed: e.isConfirmed,
        })),
      });
    }

    for (const sc of scenarios) {
      await tx.scenario.create({
        data: {
          companyId: args.companyId,
          rfqId: rfqRecord.id,
          evaluationId: evaluation.id,
          name: sc.name,
          scenarioType: sc.scenarioType,
          isRecommended: sc.isRecommended,
          isFeasible: sc.isFeasible,
          parametersJson: sc.parameters as unknown as Prisma.InputJsonValue,
          primaryDecision: sc.result.primaryDecision,
          totalOrderValueBase: sc.result.pricing.offeredOrderValueBase,
          totalProfitBase: sc.result.pricing.estimatedProfitBase,
          actualMarginPct: sc.result.pricing.actualMarginPct,
          feasibleCargoReadyDate: sc.result.schedule.feasibleCargoReadyDate
            ? new Date(`${sc.result.schedule.feasibleCargoReadyDate}T00:00:00.000Z`)
            : null,
          advancePct: sc.result.cashFlow.advancePct,
          peakCashRequirementBase: sc.result.cashFlow.peakCashRequirementBase,
          fundingGapBase: sc.result.cashFlow.fundingGapBase,
          mainBottleneck: sc.result.mainBottleneck,
          fullResultJson: sc.result as unknown as Prisma.InputJsonValue,
          createdByUserId: args.userId,
        },
      });
    }

    await tx.rFQ.update({
      where: { id: rfqRecord.id },
      data: {
        status: "EVALUATED",
        latestDecision: result.primaryDecision,
        currentVersion: nextVersion,
      },
    });

    await recordAuditLog({
      companyId: args.companyId,
      userId: args.userId,
      entityType: "EVALUATION",
      entityId: evaluation.id,
      action: nextVersion === 1 ? "EVALUATED" : "RE_EVALUATED",
      summary: `Evaluated ${rfqRecord.rfqNumber} (v${nextVersion}) -> ${result.primaryDecision}`,
      metadata: {
        rfqId: rfqRecord.id,
        rfqNumber: rfqRecord.rfqNumber,
        versionNumber: nextVersion,
        primaryDecision: result.primaryDecision,
        mainBottleneck: result.mainBottleneck,
      },
      tx,
    });

      return { created: evaluation };
    });

    if ("deduplicated" in saved && saved.deduplicated) {
      const winner = await findExistingIdempotentEvaluation(
        args.companyId,
        args.rfqId,
        cleanIdempotencyKey!
      );
      if (winner) return winner;
    }

    const evaluation = saved.created!;
    return {
      evaluationId: evaluation.id,
      versionNumber: evaluation.versionNumber,
      result,
      scenarios,
      deduplicated: false,
    };
  } catch (err) {
    if (
      cleanIdempotencyKey &&
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const winner = await findExistingIdempotentEvaluation(
        args.companyId,
        args.rfqId,
        cleanIdempotencyKey
      );
      if (winner) return winner;
    }
    throw err;
  }
}
