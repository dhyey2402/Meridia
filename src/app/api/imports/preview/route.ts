import { NextResponse } from "next/server";
import { AppError, handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import {
  IMPORT_SCHEMAS,
  type ImportEntityType,
  parseSpreadsheetFile,
} from "@/modules/imports/import-service";

export async function POST(request: Request) {
  try {
    await requireSession();
    const formData = await request.formData();
    const file = formData.get("file");
    const entityType = formData.get("entityType") as ImportEntityType | null;

    if (!entityType || !(entityType in IMPORT_SCHEMAS)) {
      throw new AppError("Valid entityType is required.", 400);
    }
    if (!(file instanceof File)) {
      throw new AppError("Spreadsheet file (.csv or .xlsx) is required.", 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = await parseSpreadsheetFile(file.name, buffer);

    if (parsed.rows.length === 0) {
      throw new AppError("Uploaded spreadsheet contains no data rows.", 400);
    }

    const schema = IMPORT_SCHEMAS[entityType];
    const allSchemaFields = [...schema.requiredFields, ...schema.optionalFields];
    const autoMapping: Record<string, string> = {};

    for (const field of allSchemaFields) {
      const match = parsed.headers.find(
        (h) =>
          h.toLowerCase().replace(/[^a-z0-9]/g, "") ===
            field.key.toLowerCase().replace(/[^a-z0-9]/g, "") ||
          h.toLowerCase().replace(/[^a-z0-9]/g, "") ===
            field.label.toLowerCase().replace(/[^a-z0-9]/g, "")
      );
      if (match) {
        autoMapping[field.key] = match;
      }
    }

    return NextResponse.json({
      fileName: file.name,
      fileSizeBytes: buffer.byteLength,
      headers: parsed.headers,
      totalRows: parsed.rows.length,
      previewRows: parsed.rows.slice(0, 25),
      allRows: parsed.rows,
      autoMapping,
      schema,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
