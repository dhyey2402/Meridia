import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";

const UpdateResourceSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  resourceType: z
    .enum([
      "CNC_MACHINE",
      "CASTING_LINE",
      "HEAT_TREATMENT",
      "FINISHING_LINE",
      "INSPECTION",
      "OTHER",
    ])
    .optional(),
  machineCount: z.coerce.number().int().positive().optional(),
  workingHoursPerDay: z.coerce.number().positive().max(24).optional(),
  shifts: z.coerce.number().int().min(1).max(3).optional(),
  workingDays: z
    .array(z.enum(["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]))
    .min(1)
    .optional(),
  efficiencyPct: z.coerce.number().min(1).max(100).optional(),
  plannedDowntimeHoursPerDay: z.coerce.number().min(0).max(24).optional(),
  maintenanceDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  isActive: z.boolean().optional(),
  notes: z.string().trim().max(300).nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const data = UpdateResourceSchema.parse(body);

    const existing = await prisma.productionResource.findFirst({
      where: { id, companyId: session.companyId },
    });
    if (!existing) throw new NotFoundError("Production resource not found.");

    const updated = await prisma.productionResource.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.resourceType !== undefined && { resourceType: data.resourceType }),
        ...(data.machineCount !== undefined && { machineCount: data.machineCount }),
        ...(data.workingHoursPerDay !== undefined && {
          workingHoursPerDay: data.workingHoursPerDay.toFixed(2),
        }),
        ...(data.shifts !== undefined && { shifts: data.shifts }),
        ...(data.workingDays !== undefined && { workingDays: data.workingDays }),
        ...(data.efficiencyPct !== undefined && {
          efficiencyPct: data.efficiencyPct.toFixed(2),
        }),
        ...(data.plannedDowntimeHoursPerDay !== undefined && {
          plannedDowntimeHoursPerDay: data.plannedDowntimeHoursPerDay.toFixed(2),
        }),
        ...(data.maintenanceDates !== undefined && {
          maintenanceDates: data.maintenanceDates,
        }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
        ...(data.notes !== undefined && { notes: data.notes }),
      },
    });

    return NextResponse.json({ resource: updated });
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
    const existing = await prisma.productionResource.findFirst({
      where: { id, companyId: session.companyId },
    });
    if (!existing) throw new NotFoundError("Production resource not found.");

    await prisma.productionResource.update({
      where: { id },
      data: { isActive: false },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
