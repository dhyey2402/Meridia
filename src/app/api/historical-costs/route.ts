import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(request.url);
    const productId = searchParams.get("productId") || undefined;

    const [records, settings] = await Promise.all([
      prisma.productCostHistory.findMany({
        where: {
          companyId: session.companyId,
          ...(productId ? { productId } : {}),
        },
        include: {
          product: { select: { id: true, sku: true, name: true, unit: true } },
          components: true,
        },
        orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
      }),
      prisma.companySettings.findUnique({
        where: { companyId: session.companyId },
        select: { costStalenessDays: true },
      }),
    ]);

    return NextResponse.json({
      records,
      costStalenessDays: settings?.costStalenessDays ?? 90,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

const CreateCostSchema = z.object({
  productId: z.string().min(1),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  batchQuantity: z.coerce.number().int().positive(),
  currency: z.enum(["INR", "USD", "EUR"]).default("INR"),
  unitCost: z.coerce.number().min(0),
  totalBatchCost: z.coerce.number().min(0).optional(),
  costSource: z
    .enum(["ACTUAL_BATCH", "SUPPLIER_QUOTE", "COSTING_SHEET", "IMPORTED", "ESTIMATED"])
    .default("ACTUAL_BATCH"),
  notes: z.string().trim().max(400).optional(),
  components: z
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

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const data = CreateCostSchema.parse(body);

    const product = await prisma.product.findFirst({
      where: { id: data.productId, companyId: session.companyId },
    });
    if (!product) throw new NotFoundError("Product not found.");

    const computedTotal =
      data.totalBatchCost !== undefined
        ? data.totalBatchCost
        : data.unitCost * data.batchQuantity;

    const record = await prisma.$transaction(async (tx) => {
      const rec = await tx.productCostHistory.create({
        data: {
          companyId: session.companyId,
          productId: product.id,
          effectiveDate: new Date(`${data.effectiveDate}T00:00:00.000Z`),
          batchQuantity: data.batchQuantity,
          currency: data.currency,
          unitCost: data.unitCost.toFixed(4),
          totalBatchCost: computedTotal.toFixed(2),
          costSource: data.costSource,
          notes: data.notes || null,
          ...(data.components && data.components.length > 0
            ? {
                components: {
                  create: data.components.map((c) => ({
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
        include: { components: true, product: true },
      });

      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "HISTORICAL_COST",
        entityId: rec.id,
        action: "CREATED",
        summary: `Added cost record for ${product.sku}: ${data.unitCost} ${data.currency}/unit (effective ${data.effectiveDate})`,
        tx,
      });

      return rec;
    });

    return NextResponse.json({ record }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
