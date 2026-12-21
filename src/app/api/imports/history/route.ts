import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";

export async function GET() {
  try {
    const session = await requireSession();
    const batches = await prisma.importBatch.findMany({
      where: { companyId: session.companyId },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({ batches });
  } catch (error) {
    return handleApiError(error);
  }
}
