import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";

const UpdateCommitmentSchema = z.object({
  status: z.enum(["CONFIRMED", "COMPLETED", "CANCELLED"]).optional(),
  title: z.string().trim().min(2).max(150).optional(),
  committedHoursTotal: z.coerce.number().positive().optional(),
  committedHoursPerDay: z.coerce.number().positive().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const data = UpdateCommitmentSchema.parse(body);

    const existing = await prisma.productionCommitment.findFirst({
      where: { id, companyId: session.companyId },
    });
    if (!existing) throw new NotFoundError("Commitment not found.");

    const commitment = await prisma.productionCommitment.update({
      where: { id },
      data: {
        ...(data.status !== undefined && { status: data.status }),
        ...(data.title !== undefined && { title: data.title }),
        ...(data.committedHoursTotal !== undefined && {
          committedHoursTotal: data.committedHoursTotal.toFixed(2),
        }),
        ...(data.committedHoursPerDay !== undefined && {
          committedHoursPerDay: data.committedHoursPerDay.toFixed(2),
        }),
      },
    });
    return NextResponse.json({ commitment });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const existing = await prisma.productionCommitment.findFirst({
      where: { id, companyId: session.companyId },
    });
    if (!existing) throw new NotFoundError("Commitment not found.");

    await prisma.productionCommitment.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
