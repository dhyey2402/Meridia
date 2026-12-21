import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, UnauthorizedError } from "@/lib/errors/app-error";
import { createSessionForUser, verifyPassword } from "@/lib/security/auth";
import { enforceRateLimit, getClientIp } from "@/lib/security/rate-limit";

const LoginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    enforceRateLimit(`login:${getClientIp(request)}`, 20, 60_000);
    const body = await request.json();
    const data = LoginSchema.parse(body);

    const user = await prisma.user.findUnique({
      where: { email: data.email },
      include: {
        company: {
          select: { id: true, name: true, baseCurrency: true },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedError("Invalid email or password.");
    }

    const valid = await verifyPassword(data.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedError("Invalid email or password.");
    }

    await createSessionForUser({
      id: user.id,
      companyId: user.companyId,
      email: user.email,
      name: user.name,
      role: user.role,
    });

    return NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        companyId: user.companyId,
      },
      company: user.company,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
