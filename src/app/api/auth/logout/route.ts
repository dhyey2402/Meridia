import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors/app-error";
import { destroyCurrentSession } from "@/lib/security/auth";

export async function POST() {
  try {
    await destroyCurrentSession();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
