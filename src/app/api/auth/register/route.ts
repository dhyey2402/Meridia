import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { ConflictError, handleApiError } from "@/lib/errors/app-error";
import { createSessionForUser, hashPassword } from "@/lib/security/auth";
import { enforceRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { recordAuditLog } from "@/modules/audit/audit-service";

const RegisterSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  registeredName: z.string().trim().min(2).max(150).optional(),
  industry: z.string().trim().min(2).max(100).default("Precision Engineering & Manufacturing"),
  city: z.string().trim().min(2).max(80).default("Rajkot"),
  state: z.string().trim().min(2).max(80).default("Gujarat"),
  country: z.string().trim().min(2).max(80).default("India"),
  gstin: z.string().trim().max(20).optional(),
  iec: z.string().trim().max(20).optional(),
  phone: z.string().trim().max(30).default(""),
  baseCurrency: z.enum(["INR", "USD", "EUR"]).default("INR"),
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
});

export async function POST(request: Request) {
  try {
    enforceRateLimit(`register:${getClientIp(request)}`, 10, 60_000);
    const body = await request.json();
    const data = RegisterSchema.parse(body);

    const existing = await prisma.user.findUnique({
      where: { email: data.email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictError("An account with this email already exists.");
    }

    const passwordHash = await hashPassword(data.password);

    const created = await prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: {
          name: data.companyName,
          registeredName: data.registeredName || data.companyName,
          industry: data.industry,
          city: data.city,
          state: data.state,
          country: data.country,
          gstin: data.gstin || null,
          iec: data.iec || null,
          contactPerson: data.name,
          email: data.email,
          phone: data.phone,
          baseCurrency: data.baseCurrency,
          timeZone: "Asia/Kolkata",
        },
      });

      await tx.companySettings.create({
        data: {
          companyId: company.id,
        },
      });

      // Seed baseline FX references (editable by company)
      const today = new Date();
      await tx.exchangeRate.createMany({
        data: [
          {
            companyId: company.id,
            sourceCurrency: "USD",
            targetCurrency: "INR",
            rate: "85.000000",
            effectiveDate: today,
            sourceNote: "Initial prototype FX reference (editable)",
          },
          {
            companyId: company.id,
            sourceCurrency: "EUR",
            targetCurrency: "INR",
            rate: "91.500000",
            effectiveDate: today,
            sourceNote: "Initial prototype FX reference (editable)",
          },
        ],
      });

      const user = await tx.user.create({
        data: {
          companyId: company.id,
          email: data.email,
          name: data.name,
          passwordHash,
          role: "ADMIN",
        },
      });

      await recordAuditLog({
        companyId: company.id,
        userId: user.id,
        entityType: "COMPANY",
        entityId: company.id,
        action: "REGISTERED",
        summary: `Registered company ${company.name} and primary administrator ${user.email}`,
        tx,
      });

      return { company, user };
    });

    await createSessionForUser(created.user);

    return NextResponse.json(
      {
        user: {
          id: created.user.id,
          email: created.user.email,
          name: created.user.name,
          role: created.user.role,
          companyId: created.company.id,
        },
        company: {
          id: created.company.id,
          name: created.company.name,
          baseCurrency: created.company.baseCurrency,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
