import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { AppError, handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";

export async function GET() {
  try {
    const session = await requireSession();
    const commitments = await prisma.productionCommitment.findMany({
      where: { companyId: session.companyId },
      include: {
        resource: { select: { id: true, code: true, name: true, resourceType: true } },
      },
      orderBy: { startDate: "asc" },
    });
    return NextResponse.json({ commitments });
  } catch (error) {
    return handleApiError(error);
  }
}

const CreateCommitmentSchema = z.object({
  resourceId: z.string().min(1),
  title: z.string().trim().min(2).max(150),
  referenceCode: z.string().trim().max(60).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  committedHoursTotal: z.coerce.number().positive(),
  committedHoursPerDay: z.coerce.number().positive(),
  notes: z.string().trim().max(300).optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const data = CreateCommitmentSchema.parse(body);

    if (data.endDate < data.startDate) {
      throw new AppError("End date must be on or after start date.", 400);
    }

    const resource = await prisma.productionResource.findFirst({
      where: { id: data.resourceId, companyId: session.companyId },
    });
    if (!resource) throw new NotFoundError("Production resource not found.");

    const commitment = await prisma.productionCommitment.create({
      data: {
        companyId: session.companyId,
        resourceId: resource.id,
        title: data.title,
        referenceCode: data.referenceCode || null,
        startDate: new Date(`${data.startDate}T00:00:00.000Z`),
        endDate: new Date(`${data.endDate}T00:00:00.000Z`),
        committedHoursTotal: data.committedHoursTotal.toFixed(2),
        committedHoursPerDay: data.committedHoursPerDay.toFixed(2),
        status: "CONFIRMED",
        notes: data.notes || null,
      },
      include: { resource: true },
    });

    await recordAuditLog({
      companyId: session.companyId,
      userId: session.userId,
      entityType: "PRODUCTION_COMMITMENT",
      entityId: commitment.id,
      action: "CREATED",
      summary: `Booked ${data.committedHoursTotal} hrs on ${resource.code} (${data.title})`,
    });

    return NextResponse.json({ commitment }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
