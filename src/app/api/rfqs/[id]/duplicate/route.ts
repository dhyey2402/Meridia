import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const source = await prisma.rFQ.findFirst({
      where: { id, companyId: session.companyId },
      include: {
        lineItems: true,
        materialRequirements: true,
        freightDetails: { include: { expenses: true } },
        paymentTerms: { include: { milestones: true } },
      },
    });
    if (!source) throw new NotFoundError("RFQ not found.");

    const year = new Date().getUTCFullYear();
    const prefix = `RFQ-${year}-`;
    const last = await prisma.rFQ.findFirst({
      where: { companyId: session.companyId, rfqNumber: { startsWith: prefix } },
      orderBy: { rfqNumber: "desc" },
      select: { rfqNumber: true },
    });
    const lastSeq = last ? Number(last.rfqNumber.replace(prefix, "")) || 0 : 0;
    const nextNumber = `${prefix}${String(lastSeq + 1).padStart(4, "0")}`;

    const copy = await prisma.$transaction(async (tx) => {
      const created = await tx.rFQ.create({
        data: {
          companyId: session.companyId,
          rfqNumber: nextNumber,
          buyerName: source.buyerName,
          buyerCountry: source.buyerCountry,
          buyerReference: source.buyerReference
            ? `${source.buyerReference}-COPY`
            : null,
          rfqDate: new Date(),
          destinationPort: source.destinationPort,
          orderCurrency: source.orderCurrency,
          requestedCargoReadyDate: source.requestedCargoReadyDate,
          expectedOrderConfirmDate: source.expectedOrderConfirmDate,
          incoterm: source.incoterm,
          namedPlace: source.namedPlace,
          targetMarginOverride: source.targetMarginOverride,
          productionBufferDaysOverride: source.productionBufferDaysOverride,
          qaDurationDaysOverride: source.qaDurationDaysOverride,
          packagingDurationDaysOverride: source.packagingDurationDaysOverride,
          availableWorkingCapitalOverride: source.availableWorkingCapitalOverride,
          committedWorkingCapitalOverride: source.committedWorkingCapitalOverride,
          notes: source.notes,
          status: "DRAFT",
          lineItems: {
            create: source.lineItems.map((li) => ({
              lineNumber: li.lineNumber,
              productId: li.productId,
              quantity: li.quantity,
              unit: li.unit,
              buyerOfferedPrice: li.buyerOfferedPrice,
              costSelectionMethod: li.costSelectionMethod,
              selectedCostHistoryId: li.selectedCostHistoryId,
              manualUnitCostOverride: li.manualUnitCostOverride,
              manualCostReason: li.manualCostReason,
              scrapPctOverride: li.scrapPctOverride,
              fixedOrderExpense: li.fixedOrderExpense,
              notes: li.notes,
            })),
          },
          materialRequirements: {
            create: source.materialRequirements.map((m) => ({
              materialName: m.materialName,
              requiredQuantity: m.requiredQuantity,
              availableQuantity: m.availableQuantity,
              unit: m.unit,
              procurementLeadDays: m.procurementLeadDays,
              expectedArrivalDate: m.expectedArrivalDate,
              totalCost: m.totalCost,
              currency: m.currency,
              supplierPaymentTerm: m.supplierPaymentTerm,
              supplierPaymentDate: m.supplierPaymentDate,
            })),
          },
          ...(source.freightDetails
            ? {
                freightDetails: {
                  create: {
                    responsibility: source.freightDetails.responsibility,
                    incotermReference: source.freightDetails.incotermReference,
                    namedLocation: source.freightDetails.namedLocation,
                    insuranceResponsibility:
                      source.freightDetails.insuranceResponsibility,
                    notes: source.freightDetails.notes,
                    expenses: {
                      create: source.freightDetails.expenses.map((e) => ({
                        expenseType: e.expenseType,
                        costBasis: e.costBasis,
                        amount: e.amount,
                        currency: e.currency,
                        responsibleParty: e.responsibleParty,
                        paymentDate: e.paymentDate,
                      })),
                    },
                  },
                },
              }
            : {}),
          ...(source.paymentTerms
            ? {
                paymentTerms: {
                  create: {
                    structureType: source.paymentTerms.structureType,
                    creditDays: source.paymentTerms.creditDays,
                    triggerEvent: source.paymentTerms.triggerEvent,
                    notes: source.paymentTerms.notes,
                    milestones: {
                      create: source.paymentTerms.milestones.map((m) => ({
                        sequence: m.sequence,
                        description: m.description,
                        percentage: m.percentage,
                        fixedAmount: m.fixedAmount,
                        expectedDate: m.expectedDate,
                        daysAfterTrigger: m.daysAfterTrigger,
                        triggerEvent: m.triggerEvent,
                        currency: m.currency,
                      })),
                    },
                  },
                },
              }
            : {}),
        },
      });

      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "RFQ",
        entityId: created.id,
        action: "DUPLICATED",
        summary: `Duplicated ${source.rfqNumber} -> ${created.rfqNumber}`,
        tx,
      });

      return created;
    });

    return NextResponse.json({ rfq: copy }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
