import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { AppError, handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";

export async function GET() {
  try {
    const session = await requireSession();
    const [company, settings, exchangeRates] = await Promise.all([
      prisma.company.findUniqueOrThrow({ where: { id: session.companyId } }),
      prisma.companySettings.findUnique({ where: { companyId: session.companyId } }),
      prisma.exchangeRate.findMany({
        where: { companyId: session.companyId },
        orderBy: [{ sourceCurrency: "asc" }, { effectiveDate: "desc" }],
      }),
    ]);

    return NextResponse.json({ company, settings, exchangeRates });
  } catch (error) {
    return handleApiError(error);
  }
}

const UpdateCompanySchema = z.object({
  company: z
    .object({
      name: z.string().trim().min(2).max(120),
      registeredName: z.string().trim().min(2).max(150),
      industry: z.string().trim().min(2).max(100),
      address: z.string().trim().max(300),
      city: z.string().trim().min(1).max(80),
      state: z.string().trim().min(1).max(80),
      country: z.string().trim().min(1).max(80),
      gstin: z.string().trim().max(20).nullable().optional(),
      iec: z.string().trim().max(20).nullable().optional(),
      contactPerson: z.string().trim().min(2).max(100),
      email: z.string().trim().email(),
      phone: z.string().trim().max(30),
      baseCurrency: z.enum(["INR", "USD", "EUR"]),
      timeZone: z.string().trim().min(2).max(60),
    })
    .partial()
    .optional(),
  settings: z
    .object({
      defaultTargetMargin: z.coerce.number().min(0).lt(1),
      minAcceptableMargin: z.coerce.number().min(0).lt(1),
      marginTolerance: z.coerce.number().min(0).max(1),
      maxOrderConcessionBase: z.coerce.number().min(0).nullable(),
      availableWorkingCapital: z.coerce.number().min(0),
      committedWorkingCapital: z.coerce.number().min(0),
      defaultEfficiencyPct: z.coerce.number().min(1).max(100),
      dailyWorkingHours: z.coerce.number().min(1).max(24),
      workingDays: z.array(z.enum(["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"])).min(1),
      holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
      defaultProductionBufferDays: z.coerce.number().int().min(0).max(60),
      defaultMaterialLeadDays: z.coerce.number().int().min(0).max(180),
      defaultQaDurationDays: z.coerce.number().int().min(0).max(60),
      defaultPackagingDurationDays: z.coerce.number().int().min(0).max(60),
      costStalenessDays: z.coerce.number().int().min(1).max(730),
      fxStalenessDays: z.coerce.number().int().min(1).max(365),
      defaultFreightResponsibility: z.enum(["BUYER_PAID", "EXPORTER_PAID", "SPLIT"]),
      defaultPaymentTerms: z.record(z.unknown()),
      decisionPriority: z.array(
        z.enum(["NEED_INPUT", "CHANGE_DATE", "CHANGE_TERMS", "REPRICE", "ACCEPT"])
      ),
      planningHorizonDays: z.coerce.number().int().min(30).max(365),
    })
    .partial()
    .optional(),
});

export async function PATCH(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const data = UpdateCompanySchema.parse(body);

    const updated = await prisma.$transaction(async (tx) => {
      const company = data.company
        ? await tx.company.update({
            where: { id: session.companyId },
            data: data.company,
          })
        : await tx.company.findUniqueOrThrow({ where: { id: session.companyId } });

      if (data.settings) {
        const currentSettings = await tx.companySettings.findUnique({
          where: { companyId: session.companyId },
        });
        const effTarget =
          data.settings.defaultTargetMargin ??
          Number(currentSettings?.defaultTargetMargin ?? 0.2);
        const effFloor =
          data.settings.minAcceptableMargin ??
          Number(currentSettings?.minAcceptableMargin ?? 0.12);
        if (effFloor < 0 || effFloor > effTarget || effTarget >= 1) {
          throw new AppError(
            "Margin policy invalid: ensure 0% <= minimum acceptable floor <= target selling margin < 100%.",
            400
          );
        }
      }

      const settings = data.settings
        ? await tx.companySettings.upsert({
            where: { companyId: session.companyId },
            update: {
              ...(data.settings.defaultTargetMargin !== undefined && {
                defaultTargetMargin: data.settings.defaultTargetMargin.toFixed(4),
              }),
              ...(data.settings.minAcceptableMargin !== undefined && {
                minAcceptableMargin: data.settings.minAcceptableMargin.toFixed(4),
              }),
              ...(data.settings.marginTolerance !== undefined && {
                marginTolerance: data.settings.marginTolerance.toFixed(4),
              }),
              ...(data.settings.maxOrderConcessionBase !== undefined && {
                maxOrderConcessionBase:
                  data.settings.maxOrderConcessionBase === null
                    ? null
                    : data.settings.maxOrderConcessionBase.toFixed(2),
              }),
              ...(data.settings.availableWorkingCapital !== undefined && {
                availableWorkingCapital: data.settings.availableWorkingCapital.toFixed(2),
              }),
              ...(data.settings.committedWorkingCapital !== undefined && {
                committedWorkingCapital: data.settings.committedWorkingCapital.toFixed(2),
              }),
              ...(data.settings.defaultEfficiencyPct !== undefined && {
                defaultEfficiencyPct: data.settings.defaultEfficiencyPct.toFixed(2),
              }),
              ...(data.settings.dailyWorkingHours !== undefined && {
                dailyWorkingHours: data.settings.dailyWorkingHours.toFixed(2),
              }),
              ...(data.settings.workingDays !== undefined && {
                workingDays: data.settings.workingDays,
              }),
              ...(data.settings.holidays !== undefined && {
                holidays: data.settings.holidays,
              }),
              ...(data.settings.defaultProductionBufferDays !== undefined && {
                defaultProductionBufferDays: data.settings.defaultProductionBufferDays,
              }),
              ...(data.settings.defaultMaterialLeadDays !== undefined && {
                defaultMaterialLeadDays: data.settings.defaultMaterialLeadDays,
              }),
              ...(data.settings.defaultQaDurationDays !== undefined && {
                defaultQaDurationDays: data.settings.defaultQaDurationDays,
              }),
              ...(data.settings.defaultPackagingDurationDays !== undefined && {
                defaultPackagingDurationDays: data.settings.defaultPackagingDurationDays,
              }),
              ...(data.settings.costStalenessDays !== undefined && {
                costStalenessDays: data.settings.costStalenessDays,
              }),
              ...(data.settings.fxStalenessDays !== undefined && {
                fxStalenessDays: data.settings.fxStalenessDays,
              }),
              ...(data.settings.defaultFreightResponsibility !== undefined && {
                defaultFreightResponsibility: data.settings.defaultFreightResponsibility,
              }),
              ...(data.settings.defaultPaymentTerms !== undefined && {
                defaultPaymentTerms: data.settings.defaultPaymentTerms as object,
              }),
              ...(data.settings.decisionPriority !== undefined && {
                decisionPriority: data.settings.decisionPriority,
              }),
              ...(data.settings.planningHorizonDays !== undefined && {
                planningHorizonDays: data.settings.planningHorizonDays,
              }),
            },
            create: {
              companyId: session.companyId,
            },
          })
        : await tx.companySettings.findUnique({ where: { companyId: session.companyId } });

      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "COMPANY_SETTINGS",
        entityId: session.companyId,
        action: "UPDATED",
        summary: "Updated company profile and configurable business rules",
        tx,
      });

      return { company, settings };
    });

    return NextResponse.json(updated);
  } catch (error) {
    return handleApiError(error);
  }
}
