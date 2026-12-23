import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { AppError, handleApiError } from "@/lib/errors/app-error";
import {
  createSessionForUser,
  hashPassword,
  requireSession,
  revokeAllUserSessions,
  verifyPassword,
} from "@/lib/security/auth";

export async function GET() {
  try {
    const session = await requireSession();
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        onboardingDismissed: true,
        company: {
          select: {
            id: true,
            name: true,
            registeredName: true,
            city: true,
            state: true,
            country: true,
            baseCurrency: true,
            isDemo: true,
          },
        },
      },
    });
    return NextResponse.json({ user });
  } catch (error) {
    return handleApiError(error);
  }
}

const UpdateProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  onboardingDismissed: z.boolean().optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8).max(128).optional(),
});

export async function PATCH(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const data = UpdateProfileSchema.parse(body);

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: session.userId },
    });

    const updates: {
      name?: string;
      onboardingDismissed?: boolean;
      passwordHash?: string;
    } = {};
    if (data.name) updates.name = data.name;
    if (data.onboardingDismissed !== undefined) {
      updates.onboardingDismissed = data.onboardingDismissed;
    }

    let passwordChanged = false;
    if (data.newPassword) {
      if (!data.currentPassword) {
        throw new AppError("Current password is required to set a new password.", 400);
      }
      const ok = await verifyPassword(data.currentPassword, user.passwordHash);
      if (!ok) {
        throw new AppError("Current password is incorrect.", 400);
      }
      updates.passwordHash = await hashPassword(data.newPassword);
      passwordChanged = true;
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: updates,
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        companyId: true,
        onboardingDismissed: true,
      },
    });

    if (passwordChanged) {
      await revokeAllUserSessions(user.id);
      await createSessionForUser(updated);
    }

    return NextResponse.json({ user: updated, passwordChanged });
  } catch (error) {
    return handleApiError(error);
  }
}
