import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { RfqUpsertSchema } from "@/lib/validation/rfq-schema";
import { recordAuditLog } from "@/modules/audit/audit-service";
import { assertRfqOwnershipAndPolicy } from "@/modules/rfqs/rfq-ownership";

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(request.url);
    const search = (searchParams.get("search") || "").trim();
    const status = searchParams.get("status") || "";
    const decision = searchParams.get("decision") || "";
    const page = Math.max(1, Number(searchParams.get("page") || 1));
    const pageSize = Math.min(50, Math.max(1, Number(searchParams.get("pageSize") || 20)));

    const where = {
      companyId: session.companyId,
      ...(status ? { status: status as never } : { status: { not: "ARCHIVED" as const } }),
      ...(decision ? { latestDecision: decision as never } : {}),
      ...(search
        ? {
            OR: [
              { rfqNumber: { contains: search, mode: "insensitive" as const } },
              { buyerName: { contains: search, mode: "insensitive" as const } },
              { buyerCountry: { contains: search, mode: "insensitive" as const } },
              { buyerReference: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    const [total, rfqs] = await Promise.all([
      prisma.rFQ.count({ where }),
      prisma.rFQ.findMany({
        where,
        include: {
          lineItems: {
            orderBy: { lineNumber: "asc" },
            include: { product: { select: { id: true, sku: true, name: true } } },
          },
          evaluations: {
            where: { isLatest: true },
            take: 1,
            select: {
              id: true,
              versionNumber: true,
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
        orderBy: [{ rfqDate: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return NextResponse.json({
      rfqs,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

async function generateNextRfqNumber(companyId: string, year: number): Promise<string> {
  const prefix = `RFQ-${year}-`;
  const last = await prisma.rFQ.findFirst({
    where: { companyId, rfqNumber: { startsWith: prefix } },
    orderBy: { rfqNumber: "desc" },
    select: { rfqNumber: true },
  });
  const lastSeq = last ? Number(last.rfqNumber.replace(prefix, "")) || 0 : 0;
  return `${prefix}${String(lastSeq + 1).padStart(4, "0")}`;
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const data = RfqUpsertSchema.parse(body);

    await assertRfqOwnershipAndPolicy(session.companyId, data);

    const year = Number(data.rfqDate.slice(0, 4)) || new Date().getUTCFullYear();
    const rfqNumber = await generateNextRfqNumber(session.companyId, year);

    const rfq = await prisma.$transaction(async (tx) => {
      const created = await tx.rFQ.create({
        data: {
          companyId: session.companyId,
          rfqNumber,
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
          freightDetails: { include: { expenses: true } },
          paymentTerms: { include: { milestones: true } },
        },
      });

      if (data.materials.length > 0) {
        await tx.materialRequirement.createMany({
          data: data.materials.map((m) => {
            const linkedLine =
              m.rfqLineIndex !== null &&
              m.rfqLineIndex !== undefined &&
              created.lineItems[m.rfqLineIndex]
                ? created.lineItems[m.rfqLineIndex]!.id
                : null;
            return {
              rfqId: created.id,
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

      const fullCreated = await tx.rFQ.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          lineItems: { orderBy: { lineNumber: "asc" } },
          materialRequirements: true,
          freightDetails: { include: { expenses: true } },
          paymentTerms: { include: { milestones: true } },
        },
      });

      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "RFQ",
        entityId: created.id,
        action: "CREATED",
        summary: `Created ${created.rfqNumber} for ${created.buyerName} (${created.orderCurrency})`,
        tx,
      });

      return fullCreated;
    });

    return NextResponse.json({ rfq }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
