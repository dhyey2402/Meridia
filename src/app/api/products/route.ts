import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { ConflictError, handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(request.url);
    const search = (searchParams.get("search") || "").trim();
    const category = (searchParams.get("category") || "").trim();
    const includeArchived = searchParams.get("includeArchived") === "true";

    const products = await prisma.product.findMany({
      where: {
        companyId: session.companyId,
        ...(includeArchived ? {} : { isArchived: false }),
        ...(category ? { category } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { sku: { contains: search, mode: "insensitive" } },
                { materialType: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: {
        defaultResource: { select: { id: true, code: true, name: true } },
        operations: {
          orderBy: { sequence: "asc" },
          include: { resource: { select: { id: true, code: true, name: true } } },
        },
        costHistories: {
          orderBy: { effectiveDate: "desc" },
          take: 1,
          select: { id: true, unitCost: true, currency: true, effectiveDate: true },
        },
        costComponents: true,
        _count: { select: { rfqLineItems: true, costHistories: true } },
      },
      orderBy: { updatedAt: "desc" },
    });

    return NextResponse.json({ products });
  } catch (error) {
    return handleApiError(error);
  }
}

const CostComponentSchema = z.object({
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
});

const OperationSchema = z.object({
  sequence: z.coerce.number().int().positive(),
  operationName: z.string().trim().min(2).max(120),
  resourceId: z.string().min(1),
  cycleTimeMinutes: z.coerce.number().positive(),
  setupTimeMinutes: z.coerce.number().min(0).default(0),
  notes: z.string().trim().max(300).optional(),
});

const CreateProductSchema = z.object({
  sku: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(150),
  category: z.string().trim().min(2).max(80).default("Precision Components"),
  description: z.string().trim().max(500).optional(),
  materialType: z.string().trim().min(1).max(100).default("Stainless Steel SS316"),
  unit: z.string().trim().min(1).max(20).default("PCS"),
  typicalBatchSize: z.coerce.number().int().positive().default(500),
  standardScrapPct: z.coerce.number().min(0).lt(100).default(2),
  defaultResourceId: z.string().nullable().optional(),
  cycleTimeMinutes: z.coerce.number().positive().default(12),
  setupTimeMinutes: z.coerce.number().min(0).default(60),
  defaultQaDays: z.coerce.number().int().min(0).max(60).default(2),
  defaultPackagingDays: z.coerce.number().int().min(0).max(60).default(1),
  operations: z.array(OperationSchema).optional(),
  costComponents: z.array(CostComponentSchema).optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const data = CreateProductSchema.parse(body);

    const existing = await prisma.product.findUnique({
      where: { companyId_sku: { companyId: session.companyId, sku: data.sku } },
    });
    if (existing) {
      throw new ConflictError(`A product with SKU "${data.sku}" already exists.`);
    }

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

    const created = await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          companyId: session.companyId,
          sku: data.sku,
          name: data.name,
          category: data.category,
          description: data.description || null,
          materialType: data.materialType,
          unit: data.unit,
          typicalBatchSize: data.typicalBatchSize,
          standardScrapPct: data.standardScrapPct.toFixed(2),
          defaultResourceId: data.defaultResourceId || null,
          cycleTimeMinutes: data.cycleTimeMinutes.toFixed(2),
          setupTimeMinutes: data.setupTimeMinutes.toFixed(2),
          defaultQaDays: data.defaultQaDays,
          defaultPackagingDays: data.defaultPackagingDays,
          ...(data.operations && data.operations.length > 0
            ? {
                operations: {
                  create: data.operations.map((op) => ({
                    sequence: op.sequence,
                    operationName: op.operationName,
                    resourceId: op.resourceId,
                    cycleTimeMinutes: op.cycleTimeMinutes.toFixed(2),
                    setupTimeMinutes: op.setupTimeMinutes.toFixed(2),
                    notes: op.notes || null,
                  })),
                },
              }
            : {}),
          ...(data.costComponents && data.costComponents.length > 0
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
        include: {
          operations: true,
          costComponents: true,
        },
      });

      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "PRODUCT",
        entityId: product.id,
        action: "CREATED",
        summary: `Created product ${product.sku} — ${product.name}`,
        tx,
      });

      return product;
    });

    return NextResponse.json({ product: created }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
