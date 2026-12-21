import { AppError } from "@/lib/errors/app-error";

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/**
 * Simple sliding-window in-memory rate limiter suitable for single-instance Prototype 0.
 */
export function enforceRateLimit(
  key: string,
  maxRequests = 30,
  windowMs = 60_000
): void {
  const now = Date.now();
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }

  if (existing.count >= maxRequests) {
    throw new AppError(
      "Too many requests. Please wait a moment before retrying.",
      429,
      "RATE_LIMITED"
    );
  }

  existing.count += 1;
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return request.headers.get("x-real-ip") ?? "local";
}
