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
    try {
      const body = await request.json();
      if (typeof body?.expectedEditRevision === "number") {
        expectedEditRevision = body.expectedEditRevision;
      }
    } catch {
      // Optional JSON body
    }

    const output = await executeAndPersistEvaluation({
      companyId: session.companyId,
      userId: session.userId,
      rfqId: id,
      expectedEditRevision,
    });

    return NextResponse.json(output, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
