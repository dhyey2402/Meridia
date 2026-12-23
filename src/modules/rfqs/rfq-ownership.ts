import Decimal from "decimal.js";
import { prisma } from "@/lib/database/prisma";
import { AppError, NotFoundError } from "@/lib/errors/app-error";
import type { RfqUpsertInput } from "@/lib/validation/rfq-schema";

/**
 * Validates company ownership of every referenced Product and ProductCostHistory record
 * and enforces the company's minimum acceptable margin floor on any RFQ target override.
 */
export async function assertRfqOwnershipAndPolicy(
  companyId: string,
  data: RfqUpsertInput
): Promise<void> {
  // 1. Validate product ownership
  const productIds = Array.from(new Set(data.lineItems.map((li) => li.productId)));
  const ownedProducts = await prisma.product.findMany({
    where: { id: { in: productIds }, companyId },
    select: { id: true },
  });
  const ownedProductSet = new Set(ownedProducts.map((p) => p.id));
  for (const pid of productIds) {
    if (!ownedProductSet.has(pid)) {
      throw new NotFoundError(
        "One or more selected products were not found in your company catalog."
      );
    }
  }

  // 2. Validate historical cost record ownership & product match
  const costLines = data.lineItems.filter((li) => Boolean(li.selectedCostHistoryId));
  if (costLines.length > 0) {
    const costIds = Array.from(
      new Set(costLines.map((li) => li.selectedCostHistoryId!))
    );
    const ownedCosts = await prisma.productCostHistory.findMany({
      where: { id: { in: costIds }, companyId },
      select: { id: true, productId: true },
    });
    const costMap = new Map(ownedCosts.map((c) => [c.id, c.productId]));
    for (const li of costLines) {
      const cid = li.selectedCostHistoryId!;
      const costProdId = costMap.get(cid);
      if (!costProdId) {
        throw new NotFoundError(
          "Selected historical cost record was not found in your company."
        );
      }
      if (costProdId !== li.productId) {
        throw new AppError(
          "Selected historical cost record does not belong to the chosen product on that RFQ line.",
          400
        );
      }
    }
  }

  // 3. Enforce targetMarginOverride >= companySettings.minAcceptableMargin
  if (
    data.targetMarginOverride !== null &&
    data.targetMarginOverride !== undefined
  ) {
    const settings = await prisma.companySettings.findUnique({
      where: { companyId },
      select: { minAcceptableMargin: true },
    });
    const floor = new Decimal(settings?.minAcceptableMargin?.toString() ?? "0.1200");
    const overrideDec = new Decimal(data.targetMarginOverride);
    if (overrideDec.lt(floor)) {
      throw new AppError(
        `Target margin override (${overrideDec.mul(100).toFixed(2)}%) cannot be below your company's minimum acceptable margin floor (${floor.mul(100).toFixed(2)}%). Increase the target margin or update Company Settings.`,
        400
      );
    }
  }
}
