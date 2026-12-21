import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/database/prisma";
import { handleApiError, NotFoundError } from "@/lib/errors/app-error";
import { requireSession } from "@/lib/security/auth";
import { recordAuditLog } from "@/modules/audit/audit-service";
import { evaluateRfqPipeline } from "@/modules/decisions/decision-engine";
import type { EvaluationPipelineInput } from "@/modules/decisions/types";

const CustomScenarioSchema = z.object({
  name: z.string().trim().min(2).max(120),
  unitPriceMultiplierPct: z.coerce.number().min(-80).max(300).optional(),
  customUnitPrices: z
    .array(
      z.object({
        lineItemId: z.string(),
        unitPriceOrder: z.coerce.number().positive(),
      })
    )
    .optional(),
  revisedCargoReadyDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  advancePct: z.coerce.number().min(0).max(100).optional(),
  creditDays: z.coerce.number().int().min(0).max(365).optional(),
  freightResponsibility: z
    .enum(["BUYER_PAID", "EXPORTER_PAID", "SPLIT"])
    .optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const data = CustomScenarioSchema.parse(body);

    const evaluation = await prisma.evaluation.findFirst({
      where: { id, companyId: session.companyId },
      include: { snapshot: true, rfq: true },
    });
    if (!evaluation || !evaluation.snapshot) {
      throw new NotFoundError("Evaluation snapshot not found.");
    }

    const inputClone = JSON.parse(
      JSON.stringify(evaluation.snapshot.inputSnapshotJson)
    ) as EvaluationPipelineInput;

    if (data.customUnitPrices && data.customUnitPrices.length > 0) {
      for (const line of inputClone.lineItems) {
        const override = data.customUnitPrices.find(
          (u) => u.lineItemId === line.id
        );
        if (override) {
          line.buyerOfferedPrice = override.unitPriceOrder.toFixed(2);
        }
      }
    } else if (data.unitPriceMultiplierPct !== undefined) {
      const factor = 1 + data.unitPriceMultiplierPct / 100;
      for (const line of inputClone.lineItems) {
        if (line.buyerOfferedPrice) {
          line.buyerOfferedPrice = (
            Number(line.buyerOfferedPrice) * factor
          ).toFixed(2);
        }
      }
    }

    if (data.revisedCargoReadyDate) {
      inputClone.requestedCargoReadyDate = data.revisedCargoReadyDate;
    }

    if (data.freightResponsibility) {
      inputClone.freight.responsibility = data.freightResponsibility;
    }

    if (data.advancePct !== undefined) {
      const adv = data.advancePct;
      const bal = Math.max(0, 100 - adv);
      const creditDays = data.creditDays ?? inputClone.paymentTerms.creditDays;
      inputClone.paymentTerms = {
        structureType: adv >= 100 ? "FULL_ADVANCE" : "PARTIAL_ADVANCE",
        creditDays: bal === 0 ? 0 : creditDays,
        triggerEvent: inputClone.paymentTerms.triggerEvent,
        milestones:
          adv >= 100
            ? [
                {
                  id: "custom-adv",
                  sequence: 1,
                  description: "100% Advance on Order Confirmation",
                  percentage: "100",
                  fixedAmount: null,
                  expectedDate: null,
                  daysAfterTrigger: 0,
                  triggerEvent: "ORDER_CONFIRMATION",
                  currency: inputClone.orderCurrency,
                },
              ]
            : [
                {
                  id: "custom-adv",
                  sequence: 1,
                  description: `${adv}% Advance on Order Confirmation`,
                  percentage: String(adv),
                  fixedAmount: null,
                  expectedDate: null,
                  daysAfterTrigger: 0,
                  triggerEvent: "ORDER_CONFIRMATION",
                  currency: inputClone.orderCurrency,
                },
                {
                  id: "custom-bal",
                  sequence: 2,
                  description: `${bal}% Balance (${creditDays > 0 ? `Net ${creditDays}d` : "on Dispatch"})`,
                  percentage: String(bal),
                  fixedAmount: null,
                  expectedDate: null,
                  daysAfterTrigger: creditDays,
                  triggerEvent: "SHIPMENT_DATE",
                  currency: inputClone.orderCurrency,
                },
              ],
      };
    }

    const result = evaluateRfqPipeline(inputClone);

    const scenario = await prisma.$transaction(async (tx) => {
      const sc = await tx.scenario.create({
        data: {
          companyId: session.companyId,
          rfqId: evaluation.rfqId,
          evaluationId: evaluation.id,
          name: data.name,
          scenarioType: "CUSTOM",
          isRecommended: result.primaryDecision === "ACCEPT",
          isFeasible: result.primaryDecision === "ACCEPT",
          parametersJson: data as unknown as Prisma.InputJsonValue,
          primaryDecision: result.primaryDecision,
          totalOrderValueBase: result.pricing.offeredOrderValueBase,
          totalProfitBase: result.pricing.estimatedProfitBase,
          actualMarginPct: result.pricing.actualMarginPct,
          feasibleCargoReadyDate: result.schedule.feasibleCargoReadyDate
            ? new Date(`${result.schedule.feasibleCargoReadyDate}T00:00:00.000Z`)
            : null,
          advancePct: result.cashFlow.advancePct,
          peakCashRequirementBase: result.cashFlow.peakCashRequirementBase,
          fundingGapBase: result.cashFlow.fundingGapBase,
          mainBottleneck: result.mainBottleneck,
          fullResultJson: result as unknown as Prisma.InputJsonValue,
          createdByUserId: session.userId,
        },
      });

      await recordAuditLog({
        companyId: session.companyId,
        userId: session.userId,
        entityType: "SCENARIO",
        entityId: sc.id,
        action: "CREATED",
        summary: `Created custom scenario "${data.name}" for ${evaluation.rfq.rfqNumber} -> ${result.primaryDecision}`,
        tx,
      });

      return sc;
    });

    return NextResponse.json({ scenario }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
