import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(request.url);
    const entityType = searchParams.get("entityType") || undefined;
    const entityId = searchParams.get("entityId") || undefined;

    const logs = await prisma.auditLog.findMany({
      where: {
        companyId: session.companyId,
        ...(entityType ? { entityType } : {}),
        ...(entityId ? { entityId } : {}),
      },
      include: {
        user: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return NextResponse.json({ logs });
  } catch (error) {
    return handleApiError(error);
  }
}
