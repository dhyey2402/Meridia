import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";

export async function GET() {
  try {
    const session = await requireSession();
    const evaluations = await prisma.evaluation.findMany({
      where: { companyId: session.companyId },
      include: {
        rfq: {
          select: {
            id: true,
            rfqNumber: true,
            buyerName: true,
            buyerCountry: true,
            orderCurrency: true,
            requestedCargoReadyDate: true,
          },
        },
        createdBy: { select: { name: true } },
        _count: { select: { scenarios: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return NextResponse.json({ evaluations });
  } catch (error) {
    return handleApiError(error);
  }
}
