import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { AppError, handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";

const CreateRateSchema = z.object({
  sourceCurrency: z.enum(["INR", "USD", "EUR"]),
  targetCurrency: z.enum(["INR", "USD", "EUR"]),
  rate: z.coerce.number().positive(),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceNote: z.string().trim().max(200).optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const data = CreateRateSchema.parse(body);

    if (data.sourceCurrency === data.targetCurrency) {
      throw new AppError("Source and target currencies must be different.", 400);
    }

    const created = await prisma.exchangeRate.create({
      data: {
        companyId: session.companyId,
        sourceCurrency: data.sourceCurrency,
        targetCurrency: data.targetCurrency,
        rate: data.rate.toFixed(6),
        effectiveDate: new Date(`${data.effectiveDate}T00:00:00.000Z`),
        sourceNote: data.sourceNote || null,
      },
    });

    await recordAuditLog({
      companyId: session.companyId,
      userId: session.userId,
      entityType: "EXCHANGE_RATE",
      entityId: created.id,
      action: "CREATED",
      summary: `Set FX rate 1 ${data.sourceCurrency} = ${data.rate} ${data.targetCurrency} (effective ${data.effectiveDate})`,
    });

    return NextResponse.json({ exchangeRate: created }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) throw new AppError("Rate ID is required.", 400);

    const existing = await prisma.exchangeRate.findFirst({
      where: { id, companyId: session.companyId },
    });
    if (!existing) throw new NotFoundError("Exchange rate not found.");

    await prisma.exchangeRate.delete({ where: { id: existing.id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
