import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const existing = await prisma.productCostHistory.findFirst({
      where: { id, companyId: session.companyId },
    });
    if (!existing) throw new NotFoundError("Historical cost record not found.");

    await prisma.productCostHistory.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
