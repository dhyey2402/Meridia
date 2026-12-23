import crypto from "crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/database/prisma";
import { UnauthorizedError } from "@/lib/errors/app-error";

export const SESSION_COOKIE_NAME = "meridia_session";
const SESSION_TTL_DAYS = 7;

function getSecretKey(): Uint8Array {
  const configured = process.env.AUTH_SECRET?.trim();
  if (process.env.NODE_ENV === "production") {
    if (!configured || configured.length < 32) {
      throw new Error(
        "AUTH_SECRET environment variable (minimum 32 characters) must be configured in production."
      );
    }
    return new TextEncoder().encode(configured);
  }
  const secret = configured || "meridia-local-dev-secret-change-in-production-32";
  return new TextEncoder().encode(secret);
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export interface AuthSession {
  sessionId: string;
  userId: string;
  companyId: string;
  email: string;
  name: string;
  role: string;
  companyName: string;
  baseCurrency: "INR" | "USD" | "EUR";
}

export async function createSessionForUser(user: {
  id: string;
  companyId: string;
  email: string;
  name: string;
  role: string;
}): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  const session = await prisma.session.create({
    data: {
      userId: user.id,
      companyId: user.companyId,
      tokenHash,
      expiresAt,
    },
  });

  const jwt = await new SignJWT({
    sid: session.id,
    uid: user.id,
    cid: user.companyId,
    tok: rawToken,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_DAYS}d`)
    .sign(getSecretKey());

  const headerStore = await headers();
  const isHttps =
    headerStore.get("x-forwarded-proto") === "https" ||
    process.env.COOKIE_SECURE === "true";

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, jwt, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    expires: expiresAt,
  });

  return session.id;
}

export async function getSession(): Promise<AuthSession | null> {
  const cookieStore = await cookies();
  const cookie = cookieStore.get(SESSION_COOKIE_NAME);
  if (!cookie?.value) return null;

  try {
    const verified = await jwtVerify(cookie.value, getSecretKey());
    const payload = verified.payload as {
      sid?: string;
      uid?: string;
      cid?: string;
      tok?: string;
    };

    if (!payload.sid || !payload.uid || !payload.cid || !payload.tok) {
      return null;
    }

    const session = await prisma.session.findUnique({
      where: { id: payload.sid },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            companyId: true,
          },
        },
        company: {
          select: {
            id: true,
            name: true,
            baseCurrency: true,
          },
        },
      },
    });

    if (!session) return null;
    if (session.expiresAt.getTime() < Date.now()) {
      await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
      return null;
    }

    if (session.tokenHash !== hashToken(payload.tok)) {
      return null;
    }

    return {
      sessionId: session.id,
      userId: session.user.id,
      companyId: session.company.id,
      email: session.user.email,
      name: session.user.name,
      role: session.user.role,
      companyName: session.company.name,
      baseCurrency: session.company.baseCurrency,
    };
  } catch {
    return null;
  }
}

export async function requireSession(): Promise<AuthSession> {
  const session = await getSession();
  if (!session) {
    throw new UnauthorizedError("Please sign in to continue.");
  }
  return session;
}

export async function destroyCurrentSession(): Promise<void> {
  const session = await getSession();
  if (session) {
    await prisma.session.delete({ where: { id: session.sessionId } }).catch(() => {});
  }
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  await prisma.session.deleteMany({ where: { userId } });
}
