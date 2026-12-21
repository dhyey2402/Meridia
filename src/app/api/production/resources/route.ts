import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { ConflictError, handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";

export async function GET() {
  try {
    const session = await requireSession();
    const resources = await prisma.productionResource.findMany({
      where: { companyId: session.companyId },
      include: {
        commitments: {
          where: { status: "CONFIRMED" },
          orderBy: { startDate: "asc" },
        },
        _count: { select: { defaultProducts: true, operations: true } },
      },
      orderBy: { code: "asc" },
    });

    return NextResponse.json({ resources });
  } catch (error) {
    return handleApiError(error);
  }
}

const CreateResourceSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(120),
  resourceType: z
    .enum([
      "CNC_MACHINE",
      "CASTING_LINE",
      "HEAT_TREATMENT",
      "FINISHING_LINE",
      "INSPECTION",
      "OTHER",
    ])
    .default("CNC_MACHINE"),
  machineCount: z.coerce.number().int().positive().default(1),
  workingHoursPerDay: z.coerce.number().positive().max(24).default(8),
  shifts: z.coerce.number().int().min(1).max(3).default(1),
  workingDays: z
    .array(z.enum(["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]))
    .min(1)
    .default(["MON", "TUE", "WED", "THU", "FRI", "SAT"]),
  efficiencyPct: z.coerce.number().min(1).max(100).default(85),
  plannedDowntimeHoursPerDay: z.coerce.number().min(0).max(24).default(0),
  maintenanceDates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .default([]),
  notes: z.string().trim().max(300).optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const data = CreateResourceSchema.parse(body);

    const existing = await prisma.productionResource.findUnique({
      where: { companyId_code: { companyId: session.companyId, code: data.code } },
    });
    if (existing) {
      throw new ConflictError(`Resource code "${data.code}" already exists.`);
    }

    const resource = await prisma.productionResource.create({
      data: {
        companyId: session.companyId,
        code: data.code,
        name: data.name,
        resourceType: data.resourceType,
        machineCount: data.machineCount,
        workingHoursPerDay: data.workingHoursPerDay.toFixed(2),
        shifts: data.shifts,
        workingDays: data.workingDays,
        efficiencyPct: data.efficiencyPct.toFixed(2),
        plannedDowntimeHoursPerDay: data.plannedDowntimeHoursPerDay.toFixed(2),
        maintenanceDates: data.maintenanceDates,
        notes: data.notes || null,
      },
    });

    await recordAuditLog({
      companyId: session.companyId,
      userId: session.userId,
      entityType: "PRODUCTION_RESOURCE",
      entityId: resource.id,
      action: "CREATED",
      summary: `Created production resource ${resource.code} — ${resource.name}`,
    });

    return NextResponse.json({ resource }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
