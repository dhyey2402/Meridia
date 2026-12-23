import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";

export async function GET() {
  try {
    const session = await requireSession();
    const rows = await prisma.evaluation.findMany({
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
        snapshot: {
          select: {
            rfqMetadataSnapshotJson: true,
          },
        },
        createdBy: { select: { name: true } },
        _count: { select: { scenarios: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    const evaluations = rows.map((ev) => {
      const snap = ev.snapshot?.rfqMetadataSnapshotJson as {
        rfqNumber?: string;
        buyerName?: string;
        buyerCountry?: string;
        orderCurrency?: string;
        requestedCargoReadyDate?: string;
      } | null;
      return {
        ...ev,
        rfq: snap
          ? {
              ...ev.rfq,
              rfqNumber: snap.rfqNumber ?? ev.rfq.rfqNumber,
              buyerName: snap.buyerName ?? ev.rfq.buyerName,
              buyerCountry: snap.buyerCountry ?? ev.rfq.buyerCountry,
              orderCurrency: snap.orderCurrency ?? ev.rfq.orderCurrency,
              requestedCargoReadyDate:
                snap.requestedCargoReadyDate ?? ev.rfq.requestedCargoReadyDate,
            }
          : ev.rfq,
      };
    });
    return NextResponse.json({ evaluations });
  } catch (error) {
    return handleApiError(error);
  }
}
