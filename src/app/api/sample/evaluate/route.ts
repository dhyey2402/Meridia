import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError, handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { evaluateSampleOrder } from "@/modules/sample/sample-order";

const SampleRequestSchema = z.object({
  offeredPricePerUnit: z.coerce
    .number()
    .finite("Offered price must be a finite number.")
    .positive("Offered price must be greater than zero.")
    .max(10_000_000, "Sample price override is out of range.")
    .optional(),
});

export async function GET(request: Request) {
  try {
    await requireSession();
    const { searchParams } = new URL(request.url);
    const offerParam = searchParams.get("offer");
    const parsed = SampleRequestSchema.parse({
      ...(offerParam !== null && offerParam !== ""
        ? { offeredPricePerUnit: offerParam }
        : {}),
    });

    const payload = evaluateSampleOrder(parsed.offeredPricePerUnit);
    return NextResponse.json(payload);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    await requireSession();
    let body: unknown = {};
    try {
      body = await request.json();
    } catch {
      throw new AppError("Invalid JSON request body.", 400);
    }
    const parsed = SampleRequestSchema.parse(body);
    const payload = evaluateSampleOrder(parsed.offeredPricePerUnit);
    return NextResponse.json(payload);
  } catch (error) {
    return handleApiError(error);
  }
}
