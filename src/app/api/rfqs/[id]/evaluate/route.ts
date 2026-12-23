import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { executeAndPersistEvaluation } from "@/modules/decisions/evaluation-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    enforceRateLimit(`evaluate:${session.companyId}`, 30, 60_000);
    const { id } = await context.params;

    let expectedEditRevision: number | undefined;
    let idempotencyKey: string | undefined;
    const headerKey = request.headers.get("x-idempotency-key")?.trim();
    if (headerKey) {
      idempotencyKey = headerKey.slice(0, 128);
    }
    try {
      const body = await request.json();
      if (typeof body?.expectedEditRevision === "number") {
        expectedEditRevision = body.expectedEditRevision;
      }
      if (typeof body?.idempotencyKey === "string" && body.idempotencyKey.trim().length > 0) {
        idempotencyKey = body.idempotencyKey.trim().slice(0, 128);
      }
    } catch {
      // Optional JSON body
    }

    const output = await executeAndPersistEvaluation({
      companyId: session.companyId,
      userId: session.userId,
      rfqId: id,
      expectedEditRevision,
      idempotencyKey,
    });

    return NextResponse.json(output, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
