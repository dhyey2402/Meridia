import ExcelJS from "exceljs";
import Papa from "papaparse";
import { AppError } from "@/lib/errors/app-error";

export type ImportEntityType =
  | "PRODUCTS"
  | "HISTORICAL_COSTS"
  | "PRODUCTION_RESOURCES"
  | "PRODUCTION_COMMITMENTS";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Record<string, string>[];
}

export const IMPORT_SCHEMAS: Record<
  ImportEntityType,
  {
    label: string;
    requiredFields: Array<{ key: string; label: string }>;
    optionalFields: Array<{ key: string; label: string }>;
    sampleRows: Record<string, string>[];
  }
> = {
  PRODUCTS: {
    label: "Products Master",
    requiredFields: [
      { key: "sku", label: "SKU / Product Code" },
      { key: "name", label: "Product Name" },
    ],
    optionalFields: [
      { key: "category", label: "Category" },
      { key: "materialType", label: "Material Type" },
      { key: "unit", label: "Unit (PCS/KG/SET)" },
      { key: "typicalBatchSize", label: "Typical Batch Size" },
      { key: "standardScrapPct", label: "Scrap %" },
      { key: "resourceCode", label: "Default Resource Code" },
      { key: "cycleTimeMinutes", label: "Cycle Time (min/unit)" },
      { key: "setupTimeMinutes", label: "Setup Time (min/batch)" },
      { key: "defaultQaDays", label: "QA Days" },
      { key: "defaultPackagingDays", label: "Packaging Days" },
    ],
    sampleRows: [
      {
        sku: "IMP-SS316-100",
        name: "SS316 Pump Impeller 100mm",
        category: "Investment Castings",
        materialType: "Stainless Steel SS316",
        unit: "PCS",
        typicalBatchSize: "500",
        standardScrapPct: "2.5",
        resourceCode: "CNC-01",
        cycleTimeMinutes: "14",
        setupTimeMinutes: "90",
        defaultQaDays: "2",
        defaultPackagingDays: "1",
      },
    ],
  },
  HISTORICAL_COSTS: {
    label: "Historical Product Costs",
    requiredFields: [
      { key: "sku", label: "Product SKU" },
      { key: "effectiveDate", label: "Effective Date (YYYY-MM-DD)" },
      { key: "unitCost", label: "Unit Cost" },
    ],
    optionalFields: [
      { key: "batchQuantity", label: "Batch Quantity" },
      { key: "currency", label: "Currency (INR/USD/EUR)" },
      { key: "costSource", label: "Source (ACTUAL_BATCH/SUPPLIER_QUOTE/IMPORTED)" },
      { key: "notes", label: "Notes" },
    ],
    sampleRows: [
      {
        sku: "MPC-IMP-001",
        effectiveDate: "2026-11-15",
        unitCost: "412.50",
        batchQuantity: "500",
        currency: "INR",
        costSource: "ACTUAL_BATCH",
        notes: "Batch #B2026-44 Rajkot foundry + CNC",
      },
    ],
  },
  PRODUCTION_RESOURCES: {
    label: "Production Resources",
    requiredFields: [
      { key: "code", label: "Resource Code" },
      { key: "name", label: "Resource Name" },
    ],
    optionalFields: [
      { key: "resourceType", label: "Type (CNC_MACHINE/CASTING_LINE/HEAT_TREATMENT/FINISHING_LINE/INSPECTION)" },
      { key: "machineCount", label: "Machine Count" },
      { key: "workingHoursPerDay", label: "Hours / Shift" },
      { key: "shifts", label: "Shifts" },
      { key: "efficiencyPct", label: "Efficiency %" },
    ],
    sampleRows: [
      {
        code: "CNC-05",
        name: "VMC 5-Axis Machining Center",
        resourceType: "CNC_MACHINE",
        machineCount: "2",
        workingHoursPerDay: "8",
        shifts: "2",
        efficiencyPct: "88",
      },
    ],
  },
  PRODUCTION_COMMITMENTS: {
    label: "Existing Production Commitments",
    requiredFields: [
      { key: "resourceCode", label: "Resource Code" },
      { key: "title", label: "Commitment Title" },
      { key: "startDate", label: "Start Date (YYYY-MM-DD)" },
      { key: "endDate", label: "End Date (YYYY-MM-DD)" },
      { key: "committedHoursTotal", label: "Total Committed Hours" },
    ],
    optionalFields: [
      { key: "referenceCode", label: "Order Reference" },
      { key: "committedHoursPerDay", label: "Hours Per Day" },
      { key: "notes", label: "Notes" },
    ],
    sampleRows: [
      {
        resourceCode: "CNC-01",
        title: "Confirmed Domestic OEM Lot #88",
        startDate: "2026-12-22",
        endDate: "2026-12-30",
        committedHoursTotal: "96",
        referenceCode: "SO-2026-881",
        committedHoursPerDay: "12",
        notes: "Priority confirmed customer order",
      },
    ],
  },
};

function sanitizeCellString(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "object" && raw !== null) {
    // Reject ExcelJS formula objects cleanly by taking evaluated result if safe, never execute formulas
    const obj = raw as { result?: unknown; text?: unknown };
    if (obj.text !== undefined) return String(obj.text).trim();
    if (obj.result !== undefined) return String(obj.result).trim();
    return "";
  }
  const str = String(raw).trim();
  // Strip dangerous spreadsheet formula injection prefixes
  if (/^[=+\-@]/.test(str) && isNaN(Number(str))) {
    return str.replace(/^[=+\-@]+/, "").trim();
  }
  return str;
}

export async function parseSpreadsheetFile(
  fileName: string,
  buffer: Buffer
): Promise<ParsedSpreadsheet> {
  if (buffer.byteLength > MAX_IMPORT_BYTES) {
    throw new AppError("File exceeds maximum allowed size of 5 MB.", 413, "FILE_TOO_LARGE");
  }

  const ext = fileName.toLowerCase().split(".").pop();

  if (ext === "csv") {
    const text = buffer.toString("utf-8");
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: true,
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new AppError("Invalid CSV format.", 400, "INVALID_CSV");
    }
    const headers = parsed.meta.fields ?? [];
    const rows = parsed.data.map((r) => {
      const clean: Record<string, string> = {};
      for (const h of headers) {
        clean[h] = sanitizeCellString(r[h]);
      }
      return clean;
    });
    return { headers, rows };
  }

  if (ext === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await workbook.xlsx.load(buffer as any);
    const sheet = workbook.worksheets[0];
    if (!sheet) {
      throw new AppError("Excel workbook contains no worksheets.", 400, "EMPTY_XLSX");
    }

    const headers: string[] = [];
    const rows: Record<string, string>[] = [];

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) {
        row.eachCell((cell, colNum) => {
          headers[colNum - 1] = sanitizeCellString(cell.value);
        });
        return;
      }
      const record: Record<string, string> = {};
      let hasAnyValue = false;
      headers.forEach((h, idx) => {
        if (!h) return;
        const val = sanitizeCellString(row.getCell(idx + 1).value);
        if (val !== "") hasAnyValue = true;
        record[h] = val;
      });
      if (hasAnyValue) rows.push(record);
    });

    return { headers: headers.filter(Boolean), rows };
  }

  throw new AppError(
    "Unsupported file format. Only .csv and .xlsx files are accepted.",
    400,
    "UNSUPPORTED_FORMAT"
  );
}

export function generateCsvTemplate(entityType: ImportEntityType): string {
  const schema = IMPORT_SCHEMAS[entityType];
  const cols = [
    ...schema.requiredFields.map((f) => f.key),
    ...schema.optionalFields.map((f) => f.key),
  ];
  return Papa.unparse({
    fields: cols,
    data: schema.sampleRows.map((row) => cols.map((c) => row[c] ?? "")),
  });
}
