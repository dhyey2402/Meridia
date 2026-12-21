import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { AppError, handleApiError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";
import { IMPORT_SCHEMAS } from "@/modules/imports/import-service";

const CommitImportSchema = z.object({
  entityType: z.enum([
    "PRODUCTS",
    "HISTORICAL_COSTS",
    "PRODUCTION_RESOURCES",
    "PRODUCTION_COMMITMENTS",
  ]),
  fileName: z.string().min(1).max(255),
  fileSizeBytes: z.number().int().nonnegative(),
  columnMapping: z.record(z.string()),
  rows: z.array(z.record(z.string())).min(1).max(2000),
});

interface RowValidationError {
  rowNumber: number;
  message: string;
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const data = CommitImportSchema.parse(body);

    const schema = IMPORT_SCHEMAS[data.entityType];
    for (const reqField of schema.requiredFields) {
      if (!data.columnMapping[reqField.key]) {
        throw new AppError(
          `Required column mapping missing for "${reqField.label}".`,
          400
        );
      }
    }

    const getVal = (row: Record<string, string>, fieldKey: string): string => {
      const colName = data.columnMapping[fieldKey];
      return colName ? (row[colName] ?? "").trim() : "";
    };

    const errors: RowValidationError[] = [];
    let importedCount = 0;
    let skippedCount = 0;

    await prisma.$transaction(async (tx) => {
      if (data.entityType === "PRODUCTION_RESOURCES") {
        const existingCodes = new Set(
          (
            await tx.productionResource.findMany({
              where: { companyId: session.companyId },
              select: { code: true },
            })
          ).map((r) => r.code.toUpperCase())
        );

        for (let i = 0; i < data.rows.length; i++) {
          const row = data.rows[i]!;
          const rowNum = i + 2;
          const code = getVal(row, "code");
          const name = getVal(row, "name");
          if (!code || !name) {
            errors.push({ rowNumber: rowNum, message: "Missing code or name." });
            continue;
          }
          if (existingCodes.has(code.toUpperCase())) {
            skippedCount++;
            continue;
          }

          const machineCount = Number(getVal(row, "machineCount") || 1);
          const hours = Number(getVal(row, "workingHoursPerDay") || 8);
          const shifts = Number(getVal(row, "shifts") || 1);
          const eff = Number(getVal(row, "efficiencyPct") || 85);
          if (
            !Number.isFinite(machineCount) ||
            machineCount <= 0 ||
            !Number.isFinite(hours) ||
            hours <= 0 ||
            hours > 24
          ) {
            errors.push({ rowNumber: rowNum, message: "Invalid machineCount or hours." });
            continue;
          }

          const rTypeRaw = getVal(row, "resourceType").toUpperCase();
          const allowedTypes = [
            "CNC_MACHINE",
            "CASTING_LINE",
            "HEAT_TREATMENT",
            "FINISHING_LINE",
            "INSPECTION",
            "OTHER",
          ];
          const resourceType = allowedTypes.includes(rTypeRaw)
            ? rTypeRaw
            : "CNC_MACHINE";

          await tx.productionResource.create({
            data: {
              companyId: session.companyId,
              code,
              name,
              resourceType: resourceType as never,
              machineCount: Math.round(machineCount),
              workingHoursPerDay: hours.toFixed(2),
              shifts: Math.max(1, Math.min(3, Math.round(shifts))),
              efficiencyPct: Math.min(100, Math.max(1, eff)).toFixed(2),
            },
          });
          existingCodes.add(code.toUpperCase());
          importedCount++;
        }
      } else if (data.entityType === "PRODUCTS") {
        const [existingSkus, resources] = await Promise.all([
          tx.product.findMany({
            where: { companyId: session.companyId },
            select: { sku: true },
          }),
          tx.productionResource.findMany({
            where: { companyId: session.companyId },
            select: { id: true, code: true },
          }),
        ]);
        const skuSet = new Set(existingSkus.map((p) => p.sku.toUpperCase()));
        const resByCode = new Map(
          resources.map((r) => [r.code.toUpperCase(), r.id])
        );

        for (let i = 0; i < data.rows.length; i++) {
          const row = data.rows[i]!;
          const rowNum = i + 2;
          const sku = getVal(row, "sku");
          const name = getVal(row, "name");
          if (!sku || !name) {
            errors.push({ rowNumber: rowNum, message: "Missing SKU or product name." });
            continue;
          }
          if (skuSet.has(sku.toUpperCase())) {
            skippedCount++;
            continue;
          }

          const batchSize = Number(getVal(row, "typicalBatchSize") || 500);
          const scrap = Number(getVal(row, "standardScrapPct") || 2);
          const cycle = Number(getVal(row, "cycleTimeMinutes") || 12);
          const setup = Number(getVal(row, "setupTimeMinutes") || 60);
          const qaDays = Number(getVal(row, "defaultQaDays") || 2);
          const packDays = Number(getVal(row, "defaultPackagingDays") || 1);
          const resCode = getVal(row, "resourceCode").toUpperCase();
          const defaultResourceId = resCode ? resByCode.get(resCode) ?? null : null;

          if (!Number.isFinite(cycle) || cycle <= 0 || scrap < 0 || scrap >= 100) {
            errors.push({ rowNumber: rowNum, message: "Invalid cycle time or scrap %." });
            continue;
          }

          await tx.product.create({
            data: {
              companyId: session.companyId,
              sku,
              name,
              category: getVal(row, "category") || "Precision Components",
              materialType: getVal(row, "materialType") || "Stainless Steel SS316",
              unit: getVal(row, "unit") || "PCS",
              typicalBatchSize: Math.max(1, Math.round(batchSize)),
              standardScrapPct: scrap.toFixed(2),
              defaultResourceId,
              cycleTimeMinutes: cycle.toFixed(2),
              setupTimeMinutes: Math.max(0, setup).toFixed(2),
              defaultQaDays: Math.max(0, Math.round(qaDays)),
              defaultPackagingDays: Math.max(0, Math.round(packDays)),
            },
          });
          skuSet.add(sku.toUpperCase());
          importedCount++;
        }
      } else if (data.entityType === "HISTORICAL_COSTS") {
        const products = await tx.product.findMany({
          where: { companyId: session.companyId },
          select: { id: true, sku: true },
        });
        const prodBySku = new Map(products.map((p) => [p.sku.toUpperCase(), p.id]));
        const existingCosts = await tx.productCostHistory.findMany({
          where: { companyId: session.companyId },
          select: { productId: true, effectiveDate: true, batchQuantity: true, unitCost: true },
        });
        const dupSet = new Set(
          existingCosts.map(
            (c) =>
              `${c.productId}|${c.effectiveDate.toISOString().slice(0, 10)}|${c.batchQuantity}|${Number(c.unitCost).toFixed(4)}`
          )
        );

        for (let i = 0; i < data.rows.length; i++) {
          const row = data.rows[i]!;
          const rowNum = i + 2;
          const sku = getVal(row, "sku").toUpperCase();
          const effDate = getVal(row, "effectiveDate");
          const unitCostVal = Number(getVal(row, "unitCost"));
          const productId = prodBySku.get(sku);

          if (!productId) {
            errors.push({ rowNumber: rowNum, message: `Unknown product SKU "${sku}".` });
            continue;
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(effDate)) {
            errors.push({ rowNumber: rowNum, message: `Invalid date "${effDate}" (use YYYY-MM-DD).` });
            continue;
          }
          if (!Number.isFinite(unitCostVal) || unitCostVal < 0) {
            errors.push({ rowNumber: rowNum, message: "Unit cost must be a non-negative number." });
            continue;
          }

          const batchQty = Math.max(1, Math.round(Number(getVal(row, "batchQuantity") || 100)));
          const dupKey = `${productId}|${effDate}|${batchQty}|${unitCostVal.toFixed(4)}`;
          if (dupSet.has(dupKey)) {
            skippedCount++;
            continue;
          }

          const currRaw = getVal(row, "currency").toUpperCase();
          const currency = ["INR", "USD", "EUR"].includes(currRaw) ? currRaw : "INR";

          await tx.productCostHistory.create({
            data: {
              companyId: session.companyId,
              productId,
              effectiveDate: new Date(`${effDate}T00:00:00.000Z`),
              batchQuantity: batchQty,
              currency: currency as never,
              unitCost: unitCostVal.toFixed(4),
              totalBatchCost: (unitCostVal * batchQty).toFixed(2),
              costSource: "IMPORTED",
              notes: getVal(row, "notes") || "Imported via spreadsheet",
            },
          });
          dupSet.add(dupKey);
          importedCount++;
        }
      } else if (data.entityType === "PRODUCTION_COMMITMENTS") {
        const resources = await tx.productionResource.findMany({
          where: { companyId: session.companyId },
          select: { id: true, code: true },
        });
        const resByCode = new Map(resources.map((r) => [r.code.toUpperCase(), r.id]));
        const existingComms = await tx.productionCommitment.findMany({
          where: { companyId: session.companyId },
          select: { resourceId: true, title: true, startDate: true, endDate: true },
        });
        const dupSet = new Set(
          existingComms.map(
            (c) =>
              `${c.resourceId}|${c.title.toLowerCase()}|${c.startDate.toISOString().slice(0, 10)}|${c.endDate.toISOString().slice(0, 10)}`
          )
        );

        for (let i = 0; i < data.rows.length; i++) {
          const row = data.rows[i]!;
          const rowNum = i + 2;
          const resCode = getVal(row, "resourceCode").toUpperCase();
          const title = getVal(row, "title");
          const startDate = getVal(row, "startDate");
          const endDate = getVal(row, "endDate");
          const totalHrs = Number(getVal(row, "committedHoursTotal"));
          const resId = resByCode.get(resCode);

          if (!resId) {
            errors.push({ rowNumber: rowNum, message: `Unknown resource code "${resCode}".` });
            continue;
          }
          if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
            errors.push({ rowNumber: rowNum, message: "Missing title or invalid YYYY-MM-DD dates." });
            continue;
          }
          if (!Number.isFinite(totalHrs) || totalHrs <= 0) {
            errors.push({ rowNumber: rowNum, message: "Total committed hours must be positive." });
            continue;
          }

          const dupKey = `${resId}|${title.toLowerCase()}|${startDate}|${endDate}`;
          if (dupSet.has(dupKey)) {
            skippedCount++;
            continue;
          }

          const perDay = Number(getVal(row, "committedHoursPerDay") || 8);

          await tx.productionCommitment.create({
            data: {
              companyId: session.companyId,
              resourceId: resId,
              title,
              referenceCode: getVal(row, "referenceCode") || null,
              startDate: new Date(`${startDate}T00:00:00.000Z`),
              endDate: new Date(`${endDate}T00:00:00.000Z`),
              committedHoursTotal: totalHrs.toFixed(2),
              committedHoursPerDay: Math.max(0.5, perDay).toFixed(2),
              status: "CONFIRMED",
              notes: getVal(row, "notes") || null,
            },
          });
          dupSet.add(dupKey);
          importedCount++;
        }
      }

      if (errors.length > 0 && importedCount === 0) {
        // Record failed batch outside or throw after recording? Let's allow partial valid rows with full row error reporting OR throw if user chooses strict.
        // Requirement: "Avoid partial data corruption. Use database transactions for confirmed imports."
        // If there are ANY validation errors, rollback the transaction so no partial data corruption occurs, and return row-level errors!
        throw new AppError(
          `Import rolled back due to ${errors.length} validation error(s). Fix rows and retry.`,
          422,
          "IMPORT_VALIDATION_FAILED",
          errors
        );
      }

      if (errors.length > 0) {
        throw new AppError(
          `Import rolled back due to ${errors.length} validation error(s). Fix rows and retry.`,
          422,
          "IMPORT_VALIDATION_FAILED",
          errors
        );
      }

      await tx.importBatch.create({
        data: {
          companyId: session.companyId,
          userId: session.userId,
          entityType: data.entityType,
          fileName: data.fileName,
          fileSizeBytes: data.fileSizeBytes,
          status: "COMPLETED",
          totalRows: data.rows.length,
          importedRows: importedCount,
          skippedRows: skippedCount,
          errorCount: 0,
          columnMappingJson: data.columnMapping as Prisma.InputJsonValue,
        },
      });

      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "IMPORT_BATCH",
        entityId: data.entityType,
        action: "IMPORTED",
        summary: `Imported ${importedCount} ${data.entityType} row(s) (${skippedCount} duplicates skipped) from ${data.fileName}`,
        tx,
      });
    });

    return NextResponse.json({
      status: "COMPLETED",
      totalRows: data.rows.length,
      importedRows: importedCount,
      skippedRows: skippedCount,
      errors: [],
    });
  } catch (error) {
    return handleApiError(error);
  }
}
