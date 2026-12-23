import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const product = await prisma.product.findFirst({
      where: { id, companyId: session.companyId },
      include: {
        defaultResource: true,
        operations: {
          orderBy: { sequence: "asc" },
          include: { resource: true },
        },
        costComponents: true,
        costHistories: {
          orderBy: { effectiveDate: "desc" },
          include: { components: true },
        },
        rfqLineItems: {
          include: {
            rfq: {
              select: {
                id: true,
                rfqNumber: true,
                buyerName: true,
                rfqDate: true,
                status: true,
                latestDecision: true,
                orderCurrency: true,
              },
            },
          },
          orderBy: { rfq: { rfqDate: "desc" } },
          take: 20,
        },
      },
    });

    if (!product) throw new NotFoundError("Product not found.");
    return NextResponse.json({ product });
  } catch (error) {
    return handleApiError(error);
  }
}

const UpdateProductSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  category: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  materialType: z.string().trim().min(1).max(100).optional(),
  unit: z.string().trim().min(1).max(20).optional(),
  typicalBatchSize: z.coerce.number().int().positive().optional(),
  standardScrapPct: z.coerce.number().min(0).lt(100).optional(),
  defaultResourceId: z.string().nullable().optional(),
  cycleTimeMinutes: z.coerce.number().positive().optional(),
  setupTimeMinutes: z.coerce.number().min(0).optional(),
  defaultQaDays: z.coerce.number().int().min(0).max(60).optional(),
  defaultPackagingDays: z.coerce.number().int().min(0).max(60).optional(),
  isArchived: z.boolean().optional(),
  operations: z
    .array(
      z.object({
        sequence: z.coerce.number().int().positive(),
        operationName: z.string().trim().min(2).max(120),
        resourceId: z.string().min(1),
        cycleTimeMinutes: z.coerce.number().positive(),
        setupTimeMinutes: z.coerce.number().min(0).default(0),
      })
    )
    .optional(),
  costComponents: z
    .array(
      z.object({
        category: z.enum([
          "RAW_MATERIAL",
          "DIRECT_LABOUR",
          "MACHINE_OPERATION",
          "ELECTRICITY",
          "CONSUMABLES",
          "SUBCONTRACTING",
          "QUALITY_ASSURANCE",
          "PACKAGING",
          "OVERHEAD",
          "SCRAP_ALLOWANCE",
          "OTHER",
        ]),
        costBasis: z.enum(["PER_UNIT", "PER_BATCH", "FIXED_ORDER"]).default("PER_UNIT"),
        amount: z.coerce.number().min(0),
        currency: z.enum(["INR", "USD", "EUR"]).default("INR"),
        isCashOutflow: z.boolean().default(true),
      })
    )
    .optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const data = UpdateProductSchema.parse(body);

    const existing = await prisma.product.findFirst({
      where: { id, companyId: session.companyId },
    });
    if (!existing) throw new NotFoundError("Product not found.");

    const referencedResourceIds = Array.from(
      new Set(
        [
          data.defaultResourceId,
          ...(data.operations?.map((op) => op.resourceId) ?? []),
        ].filter((r): r is string => Boolean(r))
      )
    );
    if (referencedResourceIds.length > 0) {
      const ownedCount = await prisma.productionResource.count({
        where: {
          id: { in: referencedResourceIds },
          companyId: session.companyId,
        },
      });
      if (ownedCount !== referencedResourceIds.length) {
        throw new NotFoundError(
          "One or more referenced production resources were not found in your company."
        );
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (data.operations) {
        await tx.productOperation.deleteMany({ where: { productId: id } });
      }
      if (data.costComponents) {
        await tx.costComponent.deleteMany({ where: { productId: id } });
      }

      const prod = await tx.product.update({
        where: { id },
        data: {
          ...(data.name !== undefined && { name: data.name }),
          ...(data.category !== undefined && { category: data.category }),
          ...(data.description !== undefined && { description: data.description }),
          ...(data.materialType !== undefined && { materialType: data.materialType }),
          ...(data.unit !== undefined && { unit: data.unit }),
          ...(data.typicalBatchSize !== undefined && {
            typicalBatchSize: data.typicalBatchSize,
          }),
          ...(data.standardScrapPct !== undefined && {
            standardScrapPct: data.standardScrapPct.toFixed(2),
          }),
          ...(data.defaultResourceId !== undefined && {
            defaultResourceId: data.defaultResourceId,
          }),
          ...(data.cycleTimeMinutes !== undefined && {
            cycleTimeMinutes: data.cycleTimeMinutes.toFixed(2),
          }),
          ...(data.setupTimeMinutes !== undefined && {
            setupTimeMinutes: data.setupTimeMinutes.toFixed(2),
          }),
          ...(data.defaultQaDays !== undefined && { defaultQaDays: data.defaultQaDays }),
          ...(data.defaultPackagingDays !== undefined && {
            defaultPackagingDays: data.defaultPackagingDays,
          }),
          ...(data.isArchived !== undefined && { isArchived: data.isArchived }),
          ...(data.operations
            ? {
                operations: {
                  create: data.operations.map((op) => ({
                    sequence: op.sequence,
                    operationName: op.operationName,
                    resourceId: op.resourceId,
                    cycleTimeMinutes: op.cycleTimeMinutes.toFixed(2),
                    setupTimeMinutes: op.setupTimeMinutes.toFixed(2),
                  })),
                },
              }
            : {}),
          ...(data.costComponents
            ? {
                costComponents: {
                  create: data.costComponents.map((c) => ({
                    category: c.category,
                    costBasis: c.costBasis,
                    amount: c.amount.toFixed(4),
                    currency: c.currency,
                    isCashOutflow: c.isCashOutflow,
                  })),
                },
              }
            : {}),
        },
      });

      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "PRODUCT",
        entityId: id,
        action: data.isArchived ? "ARCHIVED" : "UPDATED",
        summary: `${data.isArchived ? "Archived" : "Updated"} product ${prod.sku}`,
        tx,
      });

      return prod;
    });

    return NextResponse.json({ product: updated });
  } catch (error) {
    return handleApiError(error);
  }
}
