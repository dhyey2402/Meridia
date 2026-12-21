import { NextResponse } from "next/server";
import { AppError, handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import {
  generateCsvTemplate,
  type ImportEntityType,
  IMPORT_SCHEMAS,
} from "@/modules/imports/import-service";

export async function GET(request: Request) {
  try {
    await requireSession();
    const { searchParams } = new URL(request.url);
    const entityType = searchParams.get("entityType") as ImportEntityType | null;

    if (!entityType || !(entityType in IMPORT_SCHEMAS)) {
      throw new AppError("Invalid import entityType.", 400);
    }

    const csv = generateCsvTemplate(entityType);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="meridia_${entityType.toLowerCase()}_template.csv"`,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
