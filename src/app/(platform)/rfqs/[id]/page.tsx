import Link from "next/link";
import { notFound } from "next/navigation";
import { Eye } from "lucide-react";
import { RfqWizard, type RfqWizardInitialData } from "@/components/forms/rfq-wizard";
import { DecisionBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CurrencyCode } from "@/lib/currency/decimal";
import { toIsoDate, formatDisplayDate } from "@/lib/dates/calendar";
import { prisma } from "@/lib/database/prisma";
import { requireSession } from "@/lib/security/auth";

export default async function EditRfqPage(props: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSession();
  const { id } = await props.params;

  const rfq = await prisma.rFQ.findFirst({
    where: { id, companyId: session.companyId },
    include: {
      lineItems: { orderBy: { lineNumber: "asc" } },
      materialRequirements: true,
      freightDetails: { include: { expenses: true } },
      paymentTerms: { include: { milestones: { orderBy: { sequence: "asc" } } } },
      evaluations: {
        orderBy: { versionNumber: "desc" },
        select: {
          id: true,
          versionNumber: true,
          primaryDecision: true,
          createdAt: true,
        },
      },
    },
  });

  if (!rfq) notFound();

  const initialData: RfqWizardInitialData = {
    id: rfq.id,
    rfqNumber: rfq.rfqNumber,
    editRevision: rfq.editRevision,
    buyerName: rfq.buyerName,
    buyerCountry: rfq.buyerCountry,
    buyerReference: rfq.buyerReference ?? "",
    rfqDate: toIsoDate(rfq.rfqDate),
    destinationPort: rfq.destinationPort ?? "",
    orderCurrency: rfq.orderCurrency as CurrencyCode,
    requestedCargoReadyDate: toIsoDate(rfq.requestedCargoReadyDate),
    expectedOrderConfirmDate: rfq.expectedOrderConfirmDate
      ? toIsoDate(rfq.expectedOrderConfirmDate)
      : toIsoDate(rfq.rfqDate),
    incoterm: rfq.incoterm ?? "",
    namedPlace: rfq.namedPlace ?? "",
    targetMarginOverride: rfq.targetMarginOverride
      ? String(Number(rfq.targetMarginOverride) * 100)
      : "",
    productionBufferDaysOverride:
      rfq.productionBufferDaysOverride !== null
        ? String(rfq.productionBufferDaysOverride)
        : "",
    qaDurationDaysOverride:
      rfq.qaDurationDaysOverride !== null ? String(rfq.qaDurationDaysOverride) : "",
    packagingDurationDaysOverride:
      rfq.packagingDurationDaysOverride !== null
        ? String(rfq.packagingDurationDaysOverride)
        : "",
    availableWorkingCapitalOverride: rfq.availableWorkingCapitalOverride
      ? rfq.availableWorkingCapitalOverride.toString()
      : "",
    committedWorkingCapitalOverride: rfq.committedWorkingCapitalOverride
      ? rfq.committedWorkingCapitalOverride.toString()
      : "",
    notes: rfq.notes ?? "",
    lineItems: rfq.lineItems.map((li) => ({
      productId: li.productId,
      quantity: li.quantity.toString(),
      unit: li.unit,
      buyerOfferedPrice: li.buyerOfferedPrice?.toString() ?? "",
      costSelectionMethod: li.costSelectionMethod,
      selectedCostHistoryId: li.selectedCostHistoryId ?? "",
      manualUnitCostOverride: li.manualUnitCostOverride?.toString() ?? "",
      manualCostReason: li.manualCostReason ?? "",
      scrapPctOverride: li.scrapPctOverride?.toString() ?? "",
      fixedOrderExpense: li.fixedOrderExpense.toString(),
    })),
    materials: rfq.materialRequirements.map((m) => {
      const linkedIdx = m.rfqLineItemId
        ? rfq.lineItems.findIndex((li) => li.id === m.rfqLineItemId)
        : -1;
      return {
        rfqLineItemId: m.rfqLineItemId ?? null,
        rfqLineIndex: linkedIdx >= 0 ? linkedIdx : null,
        coversCostComponentCategory: m.coversCostComponentCategory ?? "RAW_MATERIAL",
        materialName: m.materialName,
        requiredQuantity: m.requiredQuantity.toString(),
        availableQuantity: m.availableQuantity.toString(),
        unit: m.unit,
        procurementLeadDays: String(m.procurementLeadDays),
        expectedArrivalDate: m.expectedArrivalDate ? toIsoDate(m.expectedArrivalDate) : "",
        totalCost: m.totalCost?.toString() ?? "",
        currency: m.currency as CurrencyCode,
        supplierPaymentTerm: m.supplierPaymentTerm,
        supplierPaymentDate: m.supplierPaymentDate ? toIsoDate(m.supplierPaymentDate) : "",
      };
    }),
    freight: {
      responsibility: rfq.freightDetails?.responsibility ?? "BUYER_PAID",
      incotermReference: rfq.freightDetails?.incotermReference ?? "",
      namedLocation: rfq.freightDetails?.namedLocation ?? "",
      insuranceResponsibility: rfq.freightDetails?.insuranceResponsibility ?? "BUYER",
      confirmedZeroExporterFreight:
        rfq.freightDetails?.confirmedZeroExporterFreight ?? false,
      expenses: (rfq.freightDetails?.expenses ?? []).map((e) => ({
        expenseType: e.expenseType,
        costBasis: (e.costBasis === "PER_UNIT" ? "PER_UNIT" : "FIXED_ORDER") as
          | "FIXED_ORDER"
          | "PER_UNIT",
        amount: e.amount.toString(),
        currency: e.currency as CurrencyCode,
        responsibleParty: e.responsibleParty,
        paymentDate: e.paymentDate ? toIsoDate(e.paymentDate) : "",
      })),
    },
    paymentTerms: {
      structureType: rfq.paymentTerms?.structureType ?? "PARTIAL_ADVANCE",
      creditDays: String(rfq.paymentTerms?.creditDays ?? 30),
      triggerEvent: rfq.paymentTerms?.triggerEvent ?? "SHIPMENT_DATE",
      milestones: (rfq.paymentTerms?.milestones ?? []).map((m) => ({
        sequence: m.sequence,
        description: m.description,
        percentage: m.percentage?.toString() ?? "",
        fixedAmount: m.fixedAmount?.toString() ?? "",
        expectedDate: m.expectedDate ? toIsoDate(m.expectedDate) : "",
        daysAfterTrigger:
          m.daysAfterTrigger !== null ? String(m.daysAfterTrigger) : "",
        triggerEvent: m.triggerEvent,
        currency: m.currency as CurrencyCode,
      })),
    },
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            {rfq.rfqNumber} — {rfq.buyerName}
          </h1>
          <p className="text-xs text-slate-500">
            Modify commercial, production, freight, or payment parameters and re-evaluate to create a new version.
          </p>
        </div>
        {rfq.evaluations[0] && (
          <Button variant="outline" size="sm" asChild>
            <Link href={`/evaluations/${rfq.evaluations[0].id}`}>
              <Eye className="h-3.5 w-3.5" />
              Latest Result (v{rfq.evaluations[0].versionNumber})
            </Link>
          </Button>
        )}
      </div>

      {rfq.evaluations.length > 0 && (
        <Card>
          <CardHeader className="py-2.5">
            <CardTitle className="text-xs">Evaluation Version History</CardTitle>
          </CardHeader>
          <CardContent className="py-2.5 flex flex-wrap gap-2">
            {rfq.evaluations.map((ev) => (
              <Link
                key={ev.id}
                href={`/evaluations/${ev.id}`}
                className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs hover:bg-slate-100"
              >
                <span className="font-semibold">v{ev.versionNumber}</span>
                <DecisionBadge decision={ev.primaryDecision} />
                <span className="text-[11px] text-slate-500">
                  {formatDisplayDate(ev.createdAt)}
                </span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      <RfqWizard initialData={initialData} />
    </div>
  );
}
