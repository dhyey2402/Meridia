import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/prisma";
import { handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") || "").trim();
    if (!q || q.length < 2) {
      return NextResponse.json({ results: [] });
    }

    const [rfqs, products, resources] = await Promise.all([
      prisma.rFQ.findMany({
        where: {
          companyId: session.companyId,
          OR: [
            { rfqNumber: { contains: q, mode: "insensitive" } },
            { buyerName: { contains: q, mode: "insensitive" } },
            { buyerCountry: { contains: q, mode: "insensitive" } },
          ],
        },
        select: {
          id: true,
          rfqNumber: true,
          buyerName: true,
          latestDecision: true,
          evaluations: { where: { isLatest: true }, take: 1, select: { id: true } },
        },
        take: 6,
      }),
      prisma.product.findMany({
        where: {
          companyId: session.companyId,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { sku: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id: true, sku: true, name: true, category: true },
        take: 5,
      }),
      prisma.productionResource.findMany({
        where: {
          companyId: session.companyId,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { code: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id: true, code: true, name: true, resourceType: true },
        take: 4,
      }),
    ]);

    const results = [
      ...rfqs.map((r) => ({
        type: "RFQ" as const,
        id: r.id,
        title: `${r.rfqNumber} — ${r.buyerName}`,
        subtitle: r.latestDecision ? `Decision: ${r.latestDecision}` : "Draft / Awaiting Evaluation",
        href: r.evaluations[0]?.id ? `/evaluations/${r.evaluations[0].id}` : `/rfqs/${r.id}`,
      })),
      ...products.map((p) => ({
        type: "PRODUCT" as const,
        id: p.id,
        title: `${p.sku} — ${p.name}`,
        subtitle: p.category,
        href: `/products/${p.id}`,
      })),
      ...resources.map((res) => ({
        type: "RESOURCE" as const,
        id: res.id,
        title: `${res.code} — ${res.name}`,
        subtitle: res.resourceType,
        href: `/capacity`,
      })),
    ];

    return NextResponse.json({ results });
  } catch (error) {
    return handleApiError(error);
  }
}
