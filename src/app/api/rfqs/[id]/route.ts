import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { ConflictError, handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";
import { RfqUpsertSchema } from "@/lib/validation/rfq-schema";
import { assertRfqOwnershipAndPolicy } from "@/modules/rfqs/rfq-ownership";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const rfq = await prisma.rFQ.findFirst({
      where: { id, companyId: session.companyId },
      include: {
        lineItems: {
          orderBy: { lineNumber: "asc" },
          include: {
            product: {
              include: {
                costHistories: {
                  orderBy: { effectiveDate: "desc" },
                  take: 5,
                },
              },
            },
          },
        },
        materialRequirements: true,
        freightDetails: { include: { expenses: true } },
        paymentTerms: { include: { milestones: { orderBy: { sequence: "asc" } } } },
        evaluations: {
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
        },
      },
    });

    if (!rfq) throw new NotFoundError("RFQ not found.");
    return NextResponse.json({ rfq });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();

    // Support simple status archive action or full RFQ update
    if (body && body.action === "ARCHIVE") {
      const existing = await prisma.rFQ.findFirst({
        where: { id, companyId: session.companyId },
      });
      if (!existing) throw new NotFoundError("RFQ not found.");
      const archived = await prisma.rFQ.update({
        where: { id },
        data: { status: "ARCHIVED" },
      });
      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "RFQ",
        entityId: id,
        action: "ARCHIVED",
        summary: `Archived ${existing.rfqNumber}`,
      });
      return NextResponse.json({ rfq: archived });
    }

    const expectedEditRevision =
      typeof body?.editRevision === "number" ? body.editRevision : undefined;
    const data = RfqUpsertSchema.parse(body);

    const existing = await prisma.rFQ.findFirst({
      where: { id, companyId: session.companyId },
      include: { lineItems: { orderBy: { lineNumber: "asc" } } },
    });
    if (!existing) throw new NotFoundError("RFQ not found.");

    if (
      expectedEditRevision !== undefined &&
      expectedEditRevision !== existing.editRevision
    ) {
      throw new ConflictError(
        "This RFQ has been updated elsewhere. Reload the page before saving."
      );
    }

    await assertRfqOwnershipAndPolicy(session.companyId, data);

    const oldLineIdToIndex = new Map<string, number>();
    existing.lineItems.forEach((li, idx) => oldLineIdToIndex.set(li.id, idx));

    const updated = await prisma.$transaction(async (tx) => {
      await tx.materialRequirement.deleteMany({ where: { rfqId: id } });
      await tx.rFQLineItem.deleteMany({ where: { rfqId: id } });
      await tx.freightDetails.deleteMany({ where: { rfqId: id } });
      await tx.paymentTerms.deleteMany({ where: { rfqId: id } });

      const rfq = await tx.rFQ.update({
        where: { id },
        data: {
          buyerName: data.buyerName,
          buyerCountry: data.buyerCountry,
          buyerReference: data.buyerReference || null,
          rfqDate: new Date(`${data.rfqDate}T00:00:00.000Z`),
          destinationPort: data.destinationPort || null,
          orderCurrency: data.orderCurrency,
          requestedCargoReadyDate: new Date(`${data.requestedCargoReadyDate}T00:00:00.000Z`),
          expectedOrderConfirmDate: data.expectedOrderConfirmDate
            ? new Date(`${data.expectedOrderConfirmDate}T00:00:00.000Z`)
            : null,
          incoterm: data.incoterm || null,
          namedPlace: data.namedPlace || null,
          targetMarginOverride:
            data.targetMarginOverride !== null && data.targetMarginOverride !== undefined
              ? data.targetMarginOverride.toFixed(4)
              : null,
          productionBufferDaysOverride: data.productionBufferDaysOverride ?? null,
          qaDurationDaysOverride: data.qaDurationDaysOverride ?? null,
          packagingDurationDaysOverride: data.packagingDurationDaysOverride ?? null,
          availableWorkingCapitalOverride:
            data.availableWorkingCapitalOverride !== null &&
            data.availableWorkingCapitalOverride !== undefined
              ? data.availableWorkingCapitalOverride.toFixed(2)
              : null,
          committedWorkingCapitalOverride:
            data.committedWorkingCapitalOverride !== null &&
            data.committedWorkingCapitalOverride !== undefined
              ? data.committedWorkingCapitalOverride.toFixed(2)
              : null,
          notes: data.notes || null,
          status: data.status,
          editRevision: { increment: 1 },
          lineItems: {
            create: data.lineItems.map((li, idx) => ({
              lineNumber: idx + 1,
              productId: li.productId,
              quantity: li.quantity.toFixed(3),
              unit: li.unit,
              buyerOfferedPrice:
                li.buyerOfferedPrice !== null && li.buyerOfferedPrice !== undefined
                  ? li.buyerOfferedPrice.toFixed(4)
                  : null,
              costSelectionMethod: li.costSelectionMethod,
              selectedCostHistoryId: li.selectedCostHistoryId || null,
              manualUnitCostOverride:
                li.manualUnitCostOverride !== null &&
                li.manualUnitCostOverride !== undefined
                  ? li.manualUnitCostOverride.toFixed(4)
                  : null,
              manualCostReason: li.manualCostReason || null,
              scrapPctOverride:
                li.scrapPctOverride !== null && li.scrapPctOverride !== undefined
                  ? li.scrapPctOverride.toFixed(2)
                  : null,
              fixedOrderExpense: li.fixedOrderExpense.toFixed(2),
              notes: li.notes || null,
            })),
          },
          freightDetails: {
            create: {
              responsibility: data.freight.responsibility,
              incotermReference: data.freight.incotermReference || null,
              namedLocation: data.freight.namedLocation || null,
              insuranceResponsibility: data.freight.insuranceResponsibility,
              confirmedZeroExporterFreight: data.freight.confirmedZeroExporterFreight,
              notes: data.freight.notes || null,
              expenses: {
                create: data.freight.expenses.map((e) => ({
                  expenseType: e.expenseType,
                  costBasis: e.costBasis,
                  amount: e.amount.toFixed(2),
                  currency: e.currency,
                  responsibleParty: e.responsibleParty,
                  paymentDate: e.paymentDate
                    ? new Date(`${e.paymentDate}T00:00:00.000Z`)
                    : null,
                })),
              },
            },
          },
          paymentTerms: {
            create: {
              structureType: data.paymentTerms.structureType,
              creditDays: data.paymentTerms.creditDays,
              triggerEvent: data.paymentTerms.triggerEvent,
              notes: data.paymentTerms.notes || null,
              milestones: {
                create: data.paymentTerms.milestones.map((m) => ({
                  sequence: m.sequence,
                  description: m.description,
                  percentage:
                    m.percentage !== null && m.percentage !== undefined
                      ? m.percentage.toFixed(3)
                      : null,
                  fixedAmount:
                    m.fixedAmount !== null && m.fixedAmount !== undefined
                      ? m.fixedAmount.toFixed(2)
                      : null,
                  expectedDate: m.expectedDate
                    ? new Date(`${m.expectedDate}T00:00:00.000Z`)
                    : null,
                  daysAfterTrigger: m.daysAfterTrigger ?? null,
                  triggerEvent: m.triggerEvent,
                  currency: m.currency,
                })),
              },
            },
          },
        },
        include: {
          lineItems: { orderBy: { lineNumber: "asc" } },
        },
      });

      if (data.materials.length > 0) {
        await tx.materialRequirement.createMany({
          data: data.materials.map((m) => {
            const idxFromId =
              m.rfqLineItemId !== null && m.rfqLineItemId !== undefined
                ? oldLineIdToIndex.get(m.rfqLineItemId)
                : undefined;
            const resolvedIndex =
              m.rfqLineIndex !== null && m.rfqLineIndex !== undefined
                ? m.rfqLineIndex
                : idxFromId;
            const linkedLine =
              resolvedIndex !== undefined && rfq.lineItems[resolvedIndex]
                ? rfq.lineItems[resolvedIndex]!.id
                : null;
            return {
              rfqId: id,
              rfqLineItemId: linkedLine,
              coversCostComponentCategory:
                m.coversCostComponentCategory ??
                (linkedLine ? "RAW_MATERIAL" : null),
              materialName: m.materialName,
              requiredQuantity: m.requiredQuantity.toFixed(3),
              availableQuantity: m.availableQuantity.toFixed(3),
              unit: m.unit,
              procurementLeadDays: m.procurementLeadDays,
              expectedArrivalDate: m.expectedArrivalDate
                ? new Date(`${m.expectedArrivalDate}T00:00:00.000Z`)
                : null,
              totalCost:
                m.totalCost !== null && m.totalCost !== undefined
                  ? m.totalCost.toFixed(2)
                  : null,
              currency: m.currency,
              supplierPaymentTerm: m.supplierPaymentTerm,
              supplierPaymentDate: m.supplierPaymentDate
                ? new Date(`${m.supplierPaymentDate}T00:00:00.000Z`)
                : null,
            };
          }),
        });
      }

      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "RFQ",
        entityId: id,
        action: "UPDATED",
        summary: `Updated ${existing.rfqNumber} (rev ${rfq.editRevision})`,
        tx,
      });

      return rfq;
    });

    return NextResponse.json({ rfq: updated });
  } catch (error) {
    return handleApiError(error);
  }
}
