"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  RfqSummaryRail,
  type WizardIssue,
} from "@/components/forms/rfq-summary-rail";
import { useBreadcrumbContext } from "@/components/layout/breadcrumb-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { InfoTip } from "@/components/ui/tooltip";
import { addCalendarDays, toIsoDate } from "@/lib/dates/calendar";
import { formatMoney, type CurrencyCode } from "@/lib/currency/decimal";
import { cn } from "@/lib/utils";

export interface RfqWizardInitialData {
  id?: string;
  rfqNumber?: string;
  editRevision?: number;
  buyerName: string;
  buyerCountry: string;
  buyerReference: string;
  rfqDate: string;
  destinationPort: string;
  orderCurrency: CurrencyCode;
  requestedCargoReadyDate: string;
  expectedOrderConfirmDate: string;
  incoterm: string;
  namedPlace: string;
  targetMarginOverride: string;
  productionBufferDaysOverride: string;
  qaDurationDaysOverride: string;
  packagingDurationDaysOverride: string;
  availableWorkingCapitalOverride: string;
  committedWorkingCapitalOverride: string;
  notes: string;
  lineItems: Array<{
    productId: string;
    quantity: string;
    unit: string;
    buyerOfferedPrice: string;
    costSelectionMethod: "LATEST" | "SELECTED_RECORD" | "RECENT_AVG" | "WEIGHTED_AVG" | "MANUAL";
    selectedCostHistoryId: string;
    manualUnitCostOverride: string;
    manualCostReason: string;
    scrapPctOverride: string;
    fixedOrderExpense: string;
  }>;
  materials: Array<{
    rfqLineIndex?: number | null;
    rfqLineItemId?: string | null;
    coversCostComponentCategory?: string | null;
    materialName: string;
    requiredQuantity: string;
    availableQuantity: string;
    unit: string;
    procurementLeadDays: string;
    expectedArrivalDate: string;
    totalCost: string;
    currency: CurrencyCode;
    supplierPaymentTerm: "ADVANCE_ON_ORDER" | "ON_ARRIVAL" | "NET_30" | "SPLIT_50_50";
    supplierPaymentDate: string;
  }>;
  freight: {
    responsibility: "BUYER_PAID" | "EXPORTER_PAID" | "SPLIT";
    incotermReference: string;
    namedLocation: string;
    insuranceResponsibility: "BUYER" | "EXPORTER";
    confirmedZeroExporterFreight?: boolean;
    expenses: Array<{
      expenseType: "INLAND_TRANSPORT" | "MAIN_FREIGHT" | "INSURANCE" | "HANDLING" | "OTHER";
      costBasis: "FIXED_ORDER" | "PER_UNIT";
      amount: string;
      currency: CurrencyCode;
      responsibleParty: "EXPORTER" | "BUYER";
      paymentDate: string;
    }>;
  };
  paymentTerms: {
    structureType:
      | "FULL_ADVANCE"
      | "PARTIAL_ADVANCE"
      | "BEFORE_DISPATCH"
      | "ON_DOCUMENT"
      | "CREDIT_PERIOD"
      | "MILESTONES";
    creditDays: string;
    triggerEvent:
      | "ORDER_CONFIRMATION"
      | "MATERIAL_ARRIVAL"
      | "CARGO_READY"
      | "SHIPMENT_DATE"
      | "BILL_OF_LADING"
      | "FIXED_DATE";
    milestones: Array<{
      sequence: number;
      description: string;
      percentage: string;
      fixedAmount: string;
      expectedDate: string;
      daysAfterTrigger: string;
      triggerEvent:
        | "ORDER_CONFIRMATION"
        | "MATERIAL_ARRIVAL"
        | "CARGO_READY"
        | "SHIPMENT_DATE"
        | "BILL_OF_LADING"
        | "FIXED_DATE";
      currency: CurrencyCode;
    }>;
  };
}

const STEPS = [
  { num: 1, title: "What does the buyer want?" },
  { num: 2, title: "What will it cost you?" },
  { num: 3, title: "Can you have it ready on time?" },
  { num: 4, title: "Who pays for shipping?" },
  { num: 5, title: "When does money move?" },
  { num: 6, title: "Review the order" },
];

export function RfqWizard({
  initialData,
  initialProductId,
}: {
  initialData?: RfqWizardInitialData;
  initialProductId?: string;
}) {
  const router = useRouter();
  const { setBreadcrumbOverride, resetBreadcrumbOverride } = useBreadcrumbContext();
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveStatus, setSaveStatus] = useState<
    "IDLE" | "UNSAVED" | "SAVING" | "SAVED" | "FAILED" | "CONFLICT"
  >("IDLE");
  const [lastSavedLabel, setLastSavedLabel] = useState<string | null>(null);
  const [currencyChangedWarning, setCurrencyChangedWarning] = useState(false);
  const [pendingEvalKey, setPendingEvalKey] = useState<string | null>(null);
  const [appliedCompanyDefaults, setAppliedCompanyDefaults] = useState(false);
  const [appliedInitialProduct, setAppliedInitialProduct] = useState(false);
  const [restoredDraftNotice, setRestoredDraftNotice] = useState(false);
  const DRAFT_KEY = "meridia:new-rfq-draft-v1";

  const todayIso = toIsoDate(new Date());
  const defaultCargoIso = toIsoDate(addCalendarDays(new Date(), 30));

  const { data: productsData } = useQuery({
    queryKey: ["products-wizard"],
    queryFn: async () => (await fetch("/api/products")).json(),
  });
  const { data: companyData } = useQuery({
    queryKey: ["company-wizard"],
    queryFn: async () => (await fetch("/api/company")).json(),
  });
  const { data: resourcesData } = useQuery({
    queryKey: ["resources-wizard"],
    queryFn: async () => (await fetch("/api/production/resources")).json(),
  });

  const products = useMemo(
    () =>
      (productsData?.products || []) as Array<{
        id: string;
        sku: string;
        name: string;
        unit: string;
        materialType: string;
        typicalBatchSize: number;
        standardScrapPct: string;
        defaultQaDays: number;
        defaultPackagingDays: number;
        costHistories: Array<{
          id: string;
          effectiveDate: string;
          batchQuantity: number;
          unitCost: string;
          currency: CurrencyCode;
          costSource: string;
        }>;
        operations: Array<{
          sequence: number;
          operationName: string;
          resource: { code: string; name: string };
          cycleTimeMinutes: string;
          setupTimeMinutes: string;
        }>;
        defaultResource?: { code: string; name: string } | null;
      }>,
    [productsData?.products]
  );

  const settings = companyData?.settings;
  const baseCurrency: CurrencyCode = companyData?.company?.baseCurrency || "INR";

  const [form, setForm] = useState<RfqWizardInitialData>(() => {
    if (initialData) return initialData;
    return {
      buyerName: "",
      buyerCountry: "",
      buyerReference: "",
      rfqDate: todayIso,
      destinationPort: "",
      orderCurrency: "USD",
      requestedCargoReadyDate: defaultCargoIso,
      expectedOrderConfirmDate: todayIso,
      incoterm: "FOB",
      namedPlace: "Mundra Port",
      targetMarginOverride: "",
      productionBufferDaysOverride: "",
      qaDurationDaysOverride: "",
      packagingDurationDaysOverride: "",
      availableWorkingCapitalOverride: "",
      committedWorkingCapitalOverride: "",
      notes: "",
      lineItems: [
        {
          productId: "",
          quantity: "500",
          unit: "PCS",
          buyerOfferedPrice: "",
          costSelectionMethod: "LATEST",
          selectedCostHistoryId: "",
          manualUnitCostOverride: "",
          manualCostReason: "",
          scrapPctOverride: "",
          fixedOrderExpense: "0",
        },
      ],
      materials: [],
      freight: {
        responsibility: "BUYER_PAID",
        incotermReference: "FOB",
        namedLocation: "Mundra Port",
        insuranceResponsibility: "BUYER",
        confirmedZeroExporterFreight: false,
        expenses: [],
      },
      paymentTerms: {
        structureType: "PARTIAL_ADVANCE",
        creditDays: "30",
        triggerEvent: "CARGO_READY",
        milestones: [
          {
            sequence: 1,
            description: "30% Advance on Order Confirmation",
            percentage: "30",
            fixedAmount: "",
            expectedDate: "",
            daysAfterTrigger: "0",
            triggerEvent: "ORDER_CONFIRMATION",
            currency: "USD",
          },
          {
            sequence: 2,
            description: "70% Balance Net 30 Days from Cargo Ready",
            percentage: "70",
            fixedAmount: "",
            expectedDate: "",
            daysAfterTrigger: "30",
            triggerEvent: "CARGO_READY",
            currency: "USD",
          },
        ],
      },
    };
  });

  // Restore incomplete draft for new RFQs on mount (prevents accidental loss)
  useEffect(() => {
    if (initialData) return;
    try {
      const raw = sessionStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as RfqWizardInitialData;
      if (parsed && parsed.buyerName !== undefined && Array.isArray(parsed.lineItems)) {
        setForm(parsed);
        setDirty(true);
        setRestoredDraftNotice(true);
      }
    } catch {
      // Ignore invalid stored draft
    }
  }, [initialData]);

  // Apply company settings defaults cleanly to fresh evaluations before edits
  useEffect(() => {
    if (initialData || appliedCompanyDefaults || dirty || !settings) return;
    setAppliedCompanyDefaults(true);
    setForm((prev) => {
      const defFreight = settings.defaultFreightResponsibility as
        | "BUYER_PAID"
        | "EXPORTER_PAID"
        | "SPLIT"
        | undefined;
      const defTerms = settings.defaultPaymentTerms as
        | {
            advancePct?: number;
            creditDays?: number;
            triggerEvent?: string;
          }
        | null
        | undefined;
      const adv =
        typeof defTerms?.advancePct === "number" ? defTerms.advancePct : 30;
      const cred =
        typeof defTerms?.creditDays === "number" ? defTerms.creditDays : 30;
      const trig =
        defTerms?.triggerEvent === "CARGO_READY" ||
        defTerms?.triggerEvent === "ORDER_CONFIRMATION" ||
        defTerms?.triggerEvent === "MATERIAL_ARRIVAL"
          ? defTerms.triggerEvent
          : "CARGO_READY";
      const bal = Math.max(0, 100 - adv);
      return {
        ...prev,
        freight: {
          ...prev.freight,
          responsibility: defFreight ?? prev.freight.responsibility,
        },
        paymentTerms: {
          structureType: adv >= 100 ? "FULL_ADVANCE" : "PARTIAL_ADVANCE",
          creditDays: String(cred),
          triggerEvent: trig as never,
          milestones:
            adv >= 100
              ? [
                  {
                    sequence: 1,
                    description: "100% Advance on Order Confirmation",
                    percentage: "100",
                    fixedAmount: "",
                    expectedDate: "",
                    daysAfterTrigger: "0",
                    triggerEvent: "ORDER_CONFIRMATION",
                    currency: prev.orderCurrency,
                  },
                ]
              : [
                  {
                    sequence: 1,
                    description: `${adv}% Advance on Order Confirmation`,
                    percentage: String(adv),
                    fixedAmount: "",
                    expectedDate: "",
                    daysAfterTrigger: "0",
                    triggerEvent: "ORDER_CONFIRMATION",
                    currency: prev.orderCurrency,
                  },
                  {
                    sequence: 2,
                    description: `${bal}% Balance (${cred > 0 ? `Net ${cred}d` : "on Dispatch"})`,
                    percentage: String(bal),
                    fixedAmount: "",
                    expectedDate: "",
                    daysAfterTrigger: String(cred),
                    triggerEvent: trig as never,
                    currency: prev.orderCurrency,
                  },
                ],
        },
      };
    });
  }, [initialData, appliedCompanyDefaults, dirty, settings]);

  // Persist incomplete new RFQ draft to sessionStorage
  useEffect(() => {
    if (initialData || !dirty) return;
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(form));
    } catch {
      // Ignore storage errors
    }
  }, [form, dirty, initialData]);

  // Set human-readable breadcrumb on existing RFQ edit page
  useEffect(() => {
    if (initialData?.rfqNumber) {
      setBreadcrumbOverride({ entityLabel: initialData.rfqNumber });
    }
    return () => resetBreadcrumbOverride();
  }, [initialData?.rfqNumber]); // eslint-disable-line react-hooks/exhaustive-deps

  // Preselect newly created product when navigated from Setup step 4
  useEffect(() => {
    if (initialData || appliedInitialProduct || !initialProductId || products.length === 0) {
      return;
    }
    const found = products.find((p) => p.id === initialProductId);
    if (!found) return;
    setAppliedInitialProduct(true);
    setForm((prev) => {
      if (prev.lineItems[0]?.productId) return prev;
      const nextLines = [...prev.lineItems];
      nextLines[0] = {
        ...nextLines[0]!,
        productId: found.id,
        unit: found.unit,
        quantity: String(found.typicalBatchSize),
      };
      return { ...prev, lineItems: nextLines };
    });
  }, [initialData, appliedInitialProduct, initialProductId, products]);

  // Unsaved-change browser guard
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const updateForm = (updater: (prev: RfqWizardInitialData) => RfqWizardInitialData) => {
    setDirty(true);
    setSaveStatus("UNSAVED");
    setPendingEvalKey(null);
    setForm(updater);
  };

  const applyPaymentPreset = (
    type: RfqWizardInitialData["paymentTerms"]["structureType"]
  ) => {
    const cur = form.orderCurrency;
    let milestones: RfqWizardInitialData["paymentTerms"]["milestones"] = [];
    let creditDays = "0";
    if (type === "FULL_ADVANCE") {
      milestones = [
        {
          sequence: 1,
          description: "100% Advance on Order Confirmation",
          percentage: "100",
          fixedAmount: "",
          expectedDate: "",
          daysAfterTrigger: "0",
          triggerEvent: "ORDER_CONFIRMATION",
          currency: cur,
        },
      ];
    } else if (type === "PARTIAL_ADVANCE") {
      creditDays = "30";
      milestones = [
        {
          sequence: 1,
          description: "30% Advance on Order Confirmation",
          percentage: "30",
          fixedAmount: "",
          expectedDate: "",
          daysAfterTrigger: "0",
          triggerEvent: "ORDER_CONFIRMATION",
          currency: cur,
        },
        {
          sequence: 2,
          description: "70% Balance Net 30 from Cargo Ready",
          percentage: "70",
          fixedAmount: "",
          expectedDate: "",
          daysAfterTrigger: "30",
          triggerEvent: "CARGO_READY",
          currency: cur,
        },
      ];
    } else if (type === "BEFORE_DISPATCH") {
      milestones = [
        {
          sequence: 1,
          description: "20% Advance on Order Confirmation",
          percentage: "20",
          fixedAmount: "",
          expectedDate: "",
          daysAfterTrigger: "0",
          triggerEvent: "ORDER_CONFIRMATION",
          currency: cur,
        },
        {
          sequence: 2,
          description: "80% Prior to Dispatch (Cargo Ready)",
          percentage: "80",
          fixedAmount: "",
          expectedDate: "",
          daysAfterTrigger: "0",
          triggerEvent: "CARGO_READY",
          currency: cur,
        },
      ];
    } else if (type === "CREDIT_PERIOD") {
      creditDays = "60";
      milestones = [
        {
          sequence: 1,
          description: "100% Open Account Net 60 Days from BL",
          percentage: "100",
          fixedAmount: "",
          expectedDate: "",
          daysAfterTrigger: "60",
          triggerEvent: "BILL_OF_LADING",
          currency: cur,
        },
      ];
    } else {
      milestones = form.paymentTerms.milestones;
    }

    updateForm((p) => ({
      ...p,
      paymentTerms: {
        ...p.paymentTerms,
        structureType: type,
        creditDays,
        milestones,
      },
    }));
  };

  const buildApiPayload = (status: "DRAFT" | "READY_FOR_EVALUATION") => ({
    ...(form.editRevision !== undefined ? { editRevision: form.editRevision } : {}),
    buyerName: form.buyerName,
    buyerCountry: form.buyerCountry,
    buyerReference: form.buyerReference || null,
    rfqDate: form.rfqDate,
    destinationPort: form.destinationPort || null,
    orderCurrency: form.orderCurrency,
    requestedCargoReadyDate: form.requestedCargoReadyDate,
    expectedOrderConfirmDate: form.expectedOrderConfirmDate || null,
    incoterm: form.incoterm || null,
    namedPlace: form.namedPlace || null,
    targetMarginOverride:
      form.targetMarginOverride !== "" ? Number(form.targetMarginOverride) / 100 : null,
    productionBufferDaysOverride:
      form.productionBufferDaysOverride !== ""
        ? Number(form.productionBufferDaysOverride)
        : null,
    qaDurationDaysOverride:
      form.qaDurationDaysOverride !== "" ? Number(form.qaDurationDaysOverride) : null,
    packagingDurationDaysOverride:
      form.packagingDurationDaysOverride !== ""
        ? Number(form.packagingDurationDaysOverride)
        : null,
    availableWorkingCapitalOverride:
      form.availableWorkingCapitalOverride !== ""
        ? Number(form.availableWorkingCapitalOverride)
        : null,
    committedWorkingCapitalOverride:
      form.committedWorkingCapitalOverride !== ""
        ? Number(form.committedWorkingCapitalOverride)
        : null,
    notes: form.notes || null,
    status,
    lineItems: form.lineItems.map((li) => ({
      productId: li.productId,
      quantity: Number(li.quantity),
      unit: li.unit,
      buyerOfferedPrice:
        li.buyerOfferedPrice !== "" ? Number(li.buyerOfferedPrice) : null,
      costSelectionMethod: li.costSelectionMethod,
      selectedCostHistoryId: li.selectedCostHistoryId || null,
      manualUnitCostOverride:
        li.manualUnitCostOverride !== "" ? Number(li.manualUnitCostOverride) : null,
      manualCostReason: li.manualCostReason || null,
      scrapPctOverride:
        li.scrapPctOverride !== "" ? Number(li.scrapPctOverride) : null,
      fixedOrderExpense: Number(li.fixedOrderExpense || 0),
    })),
    materials: form.materials.map((m) => ({
      rfqLineIndex:
        m.rfqLineIndex !== null && m.rfqLineIndex !== undefined
          ? m.rfqLineIndex
          : null,
      rfqLineItemId: m.rfqLineItemId || null,
      coversCostComponentCategory:
        m.coversCostComponentCategory === "RAW_MATERIAL" ? "RAW_MATERIAL" : null,
      materialName: m.materialName,
      requiredQuantity: Number(m.requiredQuantity || 0),
      availableQuantity: Number(m.availableQuantity || 0),
      unit: m.unit,
      procurementLeadDays: Number(m.procurementLeadDays || 0),
      expectedArrivalDate: m.expectedArrivalDate || null,
      totalCost: m.totalCost !== "" ? Number(m.totalCost) : null,
      currency: m.currency,
      supplierPaymentTerm: m.supplierPaymentTerm,
      supplierPaymentDate: m.supplierPaymentDate || null,
    })),
    freight: {
      responsibility: form.freight.responsibility,
      incotermReference: form.freight.incotermReference || null,
      namedLocation: form.freight.namedLocation || null,
      insuranceResponsibility: form.freight.insuranceResponsibility,
      confirmedZeroExporterFreight: Boolean(form.freight.confirmedZeroExporterFreight),
      expenses: form.freight.expenses.map((e) => ({
        expenseType: e.expenseType,
        costBasis: e.costBasis,
        amount: Number(e.amount || 0),
        currency: e.currency,
        responsibleParty: e.responsibleParty,
        paymentDate: e.paymentDate || null,
      })),
    },
    paymentTerms: {
      structureType: form.paymentTerms.structureType,
      creditDays: Number(form.paymentTerms.creditDays || 0),
      triggerEvent: form.paymentTerms.triggerEvent,
      milestones: form.paymentTerms.milestones.map((m, idx) => ({
        sequence: idx + 1,
        description: m.description,
        percentage: m.percentage !== "" ? Number(m.percentage) : null,
        fixedAmount: m.fixedAmount !== "" ? Number(m.fixedAmount) : null,
        expectedDate: m.expectedDate || null,
        daysAfterTrigger:
          m.daysAfterTrigger !== "" ? Number(m.daysAfterTrigger) : null,
        triggerEvent: m.triggerEvent,
        currency: m.currency,
      })),
    },
  });

  const validateMinimumFields = (): boolean => {
    if (!form.buyerName.trim() || !form.buyerCountry.trim()) {
      toast.error("Buyer name and buyer country are required (Step 1).");
      setStep(1);
      return false;
    }
    if (form.lineItems.some((l) => !l.productId || Number(l.quantity) <= 0)) {
      toast.error("Every line item must select a product with a positive quantity (Step 1).");
      setStep(1);
      return false;
    }
    return true;
  };

  const handleSave = async (andEvaluate: boolean) => {
    if (!validateMinimumFields()) return;
    if (andEvaluate) setEvaluating(true);
    else setSaving(true);
    setSaveStatus("SAVING");

    try {
      const payload = buildApiPayload(
        andEvaluate ? "READY_FOR_EVALUATION" : "DRAFT"
      );
      const url = form.id ? `/api/rfqs/${form.id}` : "/api/rfqs";
      const method = form.id ? "PATCH" : "POST";

      const saveRes = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const saveJson = await saveRes.json();
      if (!saveRes.ok) {
        setSaveStatus(saveRes.status === 409 ? "CONFLICT" : "FAILED");
        toast.error(saveJson.error?.message || "Failed to save RFQ");
        return;
      }

      const savedRfqId = saveJson.rfq.id as string;
      setDirty(false);
      setSaveStatus("SAVED");
      setLastSavedLabel(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      );
      setForm((prev) => ({
        ...prev,
        id: savedRfqId,
        rfqNumber: saveJson.rfq.rfqNumber ?? prev.rfqNumber,
        editRevision: saveJson.rfq.editRevision ?? prev.editRevision,
      }));
      if (!initialData) {
        try {
          sessionStorage.removeItem(DRAFT_KEY);
        } catch {
          // Ignore storage error
        }
      }

      if (!andEvaluate) {
        toast.success(`Saved draft ${saveJson.rfq.rfqNumber}`);
        router.push(`/rfqs/${savedRfqId}`);
        router.refresh();
        return;
      }

      const evalKey = pendingEvalKey ?? crypto.randomUUID();
      setPendingEvalKey(evalKey);
      const evalRes = await fetch(`/api/rfqs/${savedRfqId}/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedEditRevision: saveJson.rfq.editRevision,
          idempotencyKey: evalKey,
        }),
      });
      const evalJson = await evalRes.json();
      if (!evalRes.ok) {
        setSaveStatus(evalRes.status === 409 ? "CONFLICT" : "FAILED");
        toast.error(evalJson.error?.message || "Evaluation failed");
        return;
      }

      setPendingEvalKey(null);
      toast.success(
        `Evaluated ${saveJson.rfq.rfqNumber} -> ${evalJson.result.primaryDecision}`
      );
      router.push(`/evaluations/${evalJson.evaluationId}`);
    } catch {
      setSaveStatus("FAILED");
      toast.error("Network error while saving/evaluating RFQ");
    } finally {
      setSaving(false);
      setEvaluating(false);
    }
  };

  const milestonePctSum = form.paymentTerms.milestones.reduce(
    (acc, m) => acc + (Number(m.percentage) || 0),
    0
  );

  // Live pre-evaluation completeness checks linked directly to fields
  const wizardIssues: WizardIssue[] = [];
  if (!form.buyerName.trim() || !form.buyerCountry.trim()) {
    wizardIssues.push({
      step: 1,
      label: "Buyer identity missing",
      detail: "Enter buyer name and country before saving.",
    });
  }
  if (form.lineItems.some((l) => !l.productId || Number(l.quantity) <= 0)) {
    wizardIssues.push({
      step: 1,
      label: "Product selection incomplete",
      detail: "Choose a product and positive quantity for every line.",
    });
  }
  if (form.lineItems.some((l) => !l.buyerOfferedPrice.trim())) {
    wizardIssues.push({
      step: 1,
      label: "Buyer offer omitted",
      detail: "Meridia will calculate a target quote and return NEED INPUT.",
    });
  }
  for (let i = 0; i < form.lineItems.length; i++) {
    const li = form.lineItems[i]!;
    const prod = products.find((p) => p.id === li.productId);
    if (li.costSelectionMethod === "MANUAL" && !li.manualUnitCostOverride.trim()) {
      wizardIssues.push({
        step: 2,
        label: `Line ${i + 1}: Manual unit cost blank`,
        detail: "Enter manual cost override or switch to a historical cost method.",
      });
    } else if (
      li.costSelectionMethod !== "MANUAL" &&
      prod &&
      prod.costHistories.length === 0
    ) {
      wizardIssues.push({
        step: 2,
        label: `Line ${i + 1}: No cost history on ${prod.sku}`,
        detail: "Add historical costs or switch to Manual Unit Cost Override.",
      });
    }
  }
  if (
    form.freight.responsibility !== "BUYER_PAID" &&
    !form.freight.expenses.some((e) => e.responsibleParty === "EXPORTER") &&
    !form.freight.confirmedZeroExporterFreight
  ) {
    wizardIssues.push({
      step: 4,
      label: "Exporter freight unpriced",
      detail: "Add exporter shipping expense(s) or explicitly confirm ₹0.",
    });
  }
  for (const ms of form.paymentTerms.milestones) {
    if (
      (ms.triggerEvent === "SHIPMENT_DATE" ||
        ms.triggerEvent === "BILL_OF_LADING" ||
        ms.triggerEvent === "FIXED_DATE") &&
      !ms.expectedDate.trim()
    ) {
      wizardIssues.push({
        step: 5,
        label: `Payment date missing (${ms.triggerEvent.replace(/_/g, " ")})`,
        detail: `Enter an explicit expected receipt date for "${ms.description}".`,
      });
    }
  }
  const hasFixedMs = form.paymentTerms.milestones.some((m) => m.fixedAmount.trim() !== "");
  const hasPctMs = form.paymentTerms.milestones.some((m) => m.percentage.trim() !== "");
  if (hasFixedMs && hasPctMs) {
    wizardIssues.push({
      step: 5,
      label: "Mixed percentage and fixed milestones",
      detail: "Use all percentages summing to 100% or all fixed amounts.",
    });
  } else if (hasPctMs && Math.abs(milestonePctSum - 100) > 0.01) {
    wizardIssues.push({
      step: 5,
      label: `Milestones sum to ${milestonePctSum.toFixed(1)}%`,
      detail: "Adjust percentages so they total 100%.",
    });
  }

  return (
    <div className="space-y-4">
      {saveStatus === "CONFLICT" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
          <span>
            This order was modified in another session. Reload the latest saved version before saving or evaluating.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => window.location.reload()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reload latest
          </Button>
        </div>
      )}

      {restoredDraftNotice && !initialData && (
        <div className="flex items-center justify-between rounded-md border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs text-teal-900">
          <span>Restored your unsaved draft from this browser session.</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              try {
                sessionStorage.removeItem(DRAFT_KEY);
              } catch {
                // Ignore
              }
              setRestoredDraftNotice(false);
              setDirty(false);
              setSaveStatus("IDLE");
              window.location.reload();
            }}
          >
            Discard Draft
          </Button>
        </div>
      )}

      {/* Step Indicator + Live Save State */}
      <Card>
        <CardContent className="p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-500">
              Step {step} of 6 · {STEPS[step - 1]?.title}
            </span>
            <span className="font-medium text-slate-600">
              {saveStatus === "SAVING" && "Saving draft..."}
              {saveStatus === "SAVED" && `Saved${lastSavedLabel ? ` at ${lastSavedLabel}` : ""}`}
              {saveStatus === "UNSAVED" && "Unsaved changes"}
              {saveStatus === "FAILED" && "Save failed — retry"}
              {saveStatus === "CONFLICT" && "Version conflict detected"}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {STEPS.map((s) => {
              const active = step === s.num;
              const completed = step > s.num;
              return (
                <button
                  key={s.num}
                  type="button"
                  onClick={() => setStep(s.num)}
                  className={cn(
                    "flex items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-colors",
                    active
                      ? "border-teal-600 bg-teal-50/70 text-teal-900"
                      : completed
                      ? "border-emerald-200 bg-emerald-50/40 text-emerald-800"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  )}
                >
                  <span
                    className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                      active
                        ? "bg-teal-700 text-white"
                        : completed
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-200 text-slate-700"
                    )}
                  >
                    {s.num}
                  </span>
                  <span className="text-xs font-medium leading-tight">{s.title}</span>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-5">
          {/* STEP 1: WHAT DOES THE BUYER WANT? */}
          {step === 1 && (
            <Card>
              <CardHeader>
                <CardTitle>Step 1 — What does the buyer want?</CardTitle>
                <p className="text-xs text-slate-500">
                  An RFQ (Request for Quotation) records what the buyer wants, their offered price (if shared), order currency, and when the order must leave your factory.
                </p>
              </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <Label>Buyer / Importer Name *</Label>
                <Input
                  value={form.buyerName}
                  onChange={(e) =>
                    updateForm((p) => ({ ...p, buyerName: e.target.value }))
                  }
                  placeholder="e.g. Müller Industrietechnik GmbH"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Buyer Country *</Label>
                <Input
                  value={form.buyerCountry}
                  onChange={(e) =>
                    updateForm((p) => ({ ...p, buyerCountry: e.target.value }))
                  }
                  placeholder="e.g. Germany"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Buyer RFQ Reference</Label>
                <Input
                  value={form.buyerReference}
                  onChange={(e) =>
                    updateForm((p) => ({ ...p, buyerReference: e.target.value }))
                  }
                  placeholder="e.g. DE-2026-RFQ-88"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Destination Port / City</Label>
                <Input
                  value={form.destinationPort}
                  onChange={(e) =>
                    updateForm((p) => ({ ...p, destinationPort: e.target.value }))
                  }
                  placeholder="e.g. Hamburg Port"
                />
              </div>
              <div className="space-y-1.5">
                <Label>RFQ Date *</Label>
                <Input
                  type="date"
                  value={form.rfqDate}
                  onChange={(e) =>
                    updateForm((p) => ({ ...p, rfqDate: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Order Currency *</Label>
                <Select
                  value={form.orderCurrency}
                  onChange={(e) => {
                    const nextCur = e.target.value as CurrencyCode;
                    if (nextCur !== form.orderCurrency) {
                      setCurrencyChangedWarning(true);
                    }
                    updateForm((p) => ({
                      ...p,
                      orderCurrency: nextCur,
                      paymentTerms: {
                        ...p.paymentTerms,
                        milestones: p.paymentTerms.milestones.map((m) => ({
                          ...m,
                          currency: nextCur,
                        })),
                      },
                    }));
                  }}
                >
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="INR">INR (₹)</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1">
                  Requested Cargo-Ready Date *
                  <InfoTip text="Date goods must be ready at factory/dispatch point (distinct from vessel departure)." />
                </Label>
                <Input
                  type="date"
                  value={form.requestedCargoReadyDate}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      requestedCargoReadyDate: e.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Expected Order Confirmation Date</Label>
                <Input
                  type="date"
                  value={form.expectedOrderConfirmDate}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      expectedOrderConfirmDate: e.target.value,
                    }))
                  }
                />
              </div>
            </div>

            {/* Line Items */}
            <div className="border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Ordered Products (Single or Multi-Line)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Leave buyer offered price blank if this is an open pricing enquiry.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateForm((p) => ({
                      ...p,
                      lineItems: [
                        ...p.lineItems,
                        {
                          productId: "",
                          quantity: "250",
                          unit: "PCS",
                          buyerOfferedPrice: "",
                          costSelectionMethod: "LATEST",
                          selectedCostHistoryId: "",
                          manualUnitCostOverride: "",
                          manualCostReason: "",
                          scrapPctOverride: "",
                          fixedOrderExpense: "0",
                        },
                      ],
                    }))
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Product Line
                </Button>
              </div>

              <div className="space-y-3">
                {form.lineItems.map((li, idx) => {
                  const selectedProd = products.find((p) => p.id === li.productId);
                  return (
                    <div
                      key={idx}
                      className="rounded-md border border-slate-200 bg-slate-50/50 p-3.5"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                        <div className="sm:col-span-5 space-y-1">
                          <Label>Product *</Label>
                          <Select
                            value={li.productId}
                            onChange={(e) => {
                              const pid = e.target.value;
                              const prod = products.find((pr) => pr.id === pid);
                              updateForm((p) => {
                                const next = [...p.lineItems];
                                next[idx] = {
                                  ...next[idx]!,
                                  productId: pid,
                                  unit: prod?.unit || next[idx]!.unit,
                                  quantity: prod
                                    ? String(prod.typicalBatchSize)
                                    : next[idx]!.quantity,
                                };
                                return { ...p, lineItems: next };
                              });
                            }}
                          >
                            <option value="">Select product from master...</option>
                            {products.map((prod) => (
                              <option key={prod.id} value={prod.id}>
                                {prod.sku} — {prod.name}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className="sm:col-span-2 space-y-1">
                          <Label>Quantity *</Label>
                          <Input
                            type="number"
                            min="1"
                            step="1"
                            value={li.quantity}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.lineItems];
                                next[idx] = { ...next[idx]!, quantity: e.target.value };
                                return { ...p, lineItems: next };
                              })
                            }
                          />
                        </div>
                        <div className="sm:col-span-1 space-y-1">
                          <Label>Unit</Label>
                          <Input
                            value={li.unit}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.lineItems];
                                next[idx] = { ...next[idx]!, unit: e.target.value };
                                return { ...p, lineItems: next };
                              })
                            }
                          />
                        </div>
                        <div className="sm:col-span-3 space-y-1">
                          <Label>
                            Buyer Offered Price / Unit ({form.orderCurrency})
                          </Label>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="Optional"
                            value={li.buyerOfferedPrice}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.lineItems];
                                next[idx] = {
                                  ...next[idx]!,
                                  buyerOfferedPrice: e.target.value,
                                };
                                return { ...p, lineItems: next };
                              })
                            }
                          />
                        </div>
                        <div className="sm:col-span-1 flex justify-end">
                          {form.lineItems.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() =>
                                updateForm((p) => ({
                                  ...p,
                                  lineItems: p.lineItems.filter((_, i) => i !== idx),
                                }))
                              }
                            >
                              <Trash2 className="h-4 w-4 text-red-500" />
                            </Button>
                          )}
                        </div>
                      </div>
                      {selectedProd && (
                        <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-500">
                          <span>Material: {selectedProd.materialType}</span>
                          <span>
                            Latest Cost:{" "}
                            {selectedProd.costHistories[0]
                              ? formatMoney(
                                  selectedProd.costHistories[0].unitCost,
                                  selectedProd.costHistories[0].currency
                                )
                              : "No historical record"}
                          </span>
                          <span>
                            Routing:{" "}
                            {selectedProd.operations.length > 0
                              ? selectedProd.operations
                                  .map((o) => o.resource.code)
                                  .join(" -> ")
                              : selectedProd.defaultResource?.code || "Unassigned"}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Buyer Requirements & Commercial Notes</Label>
              <Textarea
                value={form.notes}
                onChange={(e) => updateForm((p) => ({ ...p, notes: e.target.value }))}
                placeholder="Inspection certificates (EN 10204 3.1), special export seaworthy crate specs, tolerance notes..."
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* STEP 2: WHAT WILL IT COST YOU? */}
      {step === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 2 — What will it cost you?</CardTitle>
            <p className="text-xs text-slate-500">
              Review the source, date, and currency of historical costs, add per-order expenses, and set your target margin. Missing cost records never default to zero.
            </p>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-md border border-slate-200 bg-slate-50/70 p-4">
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1">
                  Target Selling Margin % Override
                  <InfoTip text="Margin = (Selling Price - Cost) / Selling Price. Leave blank to use company default." />
                </Label>
                <Input
                  type="number"
                  min="0"
                  max="99"
                  step="0.5"
                  placeholder={
                    settings
                      ? `Default: ${(Number(settings.defaultTargetMargin) * 100).toFixed(1)}%`
                      : "Default: 20%"
                  }
                  value={form.targetMarginOverride}
                  onChange={(e) =>
                    updateForm((p) => ({ ...p, targetMarginOverride: e.target.value }))
                  }
                />
              </div>
              <div className="sm:col-span-2 flex items-center text-xs text-slate-600">
                Missing historical cost records will never be assumed as zero — if no valid cost record exists for a product, enter a manual unit cost override with a reason or the engine will return NEED INPUT.
              </div>
            </div>

            {form.lineItems.map((li, idx) => {
              const prod = products.find((p) => p.id === li.productId);
              return (
                <div
                  key={idx}
                  className="rounded-md border border-slate-200 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold text-slate-900">
                      Line {idx + 1}: {prod ? `${prod.sku} — ${prod.name}` : "Unselected Product"}
                    </div>
                    <div className="text-xs text-slate-500">
                      Qty: {li.quantity} {li.unit}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="space-y-1">
                      <Label>Historical Cost Method</Label>
                      <Select
                        value={li.costSelectionMethod}
                        onChange={(e) =>
                          updateForm((p) => {
                            const next = [...p.lineItems];
                            next[idx] = {
                              ...next[idx]!,
                              costSelectionMethod: e.target.value as never,
                            };
                            return { ...p, lineItems: next };
                          })
                        }
                      >
                        <option value="LATEST">Latest Valid Record</option>
                        <option value="SELECTED_RECORD">Specific Cost Record</option>
                        <option value="RECENT_AVG">Recent Average (Last 3)</option>
                        <option value="WEIGHTED_AVG">Qty-Weighted Average</option>
                        <option value="MANUAL">Manual Unit Cost Override</option>
                      </Select>
                    </div>

                    {li.costSelectionMethod === "SELECTED_RECORD" && (
                      <div className="space-y-1">
                        <Label>Select Historical Record</Label>
                        <Select
                          value={li.selectedCostHistoryId}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.lineItems];
                              next[idx] = {
                                ...next[idx]!,
                                selectedCostHistoryId: e.target.value,
                              };
                              return { ...p, lineItems: next };
                            })
                          }
                        >
                          <option value="">Select batch cost...</option>
                          {(prod?.costHistories || []).map((ch) => (
                            <option key={ch.id} value={ch.id}>
                              {toIsoDate(ch.effectiveDate)} —{" "}
                              {formatMoney(ch.unitCost, ch.currency)} ({ch.costSource}, {ch.batchQuantity} batch)
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}

                    {li.costSelectionMethod === "MANUAL" && (
                      <>
                        <div className="space-y-1">
                          <Label>Manual Unit Cost ({baseCurrency})</Label>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={li.manualUnitCostOverride}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.lineItems];
                                next[idx] = {
                                  ...next[idx]!,
                                  manualUnitCostOverride: e.target.value,
                                };
                                return { ...p, lineItems: next };
                              })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Override Reason</Label>
                          <Input
                            value={li.manualCostReason}
                            placeholder="e.g. New die tooling supplier quote"
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.lineItems];
                                next[idx] = {
                                  ...next[idx]!,
                                  manualCostReason: e.target.value,
                                };
                                return { ...p, lineItems: next };
                              })
                            }
                          />
                        </div>
                      </>
                    )}

                    <div className="space-y-1">
                      <Label>Fixed Order Expense ({baseCurrency})</Label>
                      <Input
                        type="number"
                        min="0"
                        step="1"
                        value={li.fixedOrderExpense}
                        placeholder="Tooling / inspection fee"
                        onChange={(e) =>
                          updateForm((p) => {
                            const next = [...p.lineItems];
                            next[idx] = {
                              ...next[idx]!,
                              fixedOrderExpense: e.target.value,
                            };
                            return { ...p, lineItems: next };
                          })
                        }
                      />
                    </div>

                    <div className="space-y-1">
                      <Label>Scrap / Rejection % Override</Label>
                      <Input
                        type="number"
                        min="0"
                        max="99"
                        step="0.5"
                        placeholder={
                          prod ? `Default: ${prod.standardScrapPct}%` : "Default: 2%"
                        }
                        value={li.scrapPctOverride}
                        onChange={(e) =>
                          updateForm((p) => {
                            const next = [...p.lineItems];
                            next[idx] = {
                              ...next[idx]!,
                              scrapPctOverride: e.target.value,
                            };
                            return { ...p, lineItems: next };
                          })
                        }
                      />
                    </div>
                  </div>
                  {prod && li.costSelectionMethod !== "MANUAL" && (
                    <div className="rounded bg-slate-50 border border-slate-100 px-3 py-2 text-[11px] text-slate-600 flex flex-wrap gap-3">
                      {prod.costHistories.length > 0 ? (
                        <>
                          <span>
                            Latest record:{" "}
                            <strong className="text-slate-800">
                              {formatMoney(
                                prod.costHistories[0]!.unitCost,
                                prod.costHistories[0]!.currency
                              )}
                            </strong>
                          </span>
                          <span>Date: {toIsoDate(prod.costHistories[0]!.effectiveDate)}</span>
                          <span>Source: {prod.costHistories[0]!.costSource}</span>
                          <span>Batch size: {prod.costHistories[0]!.batchQuantity} {prod.unit}</span>
                        </>
                      ) : (
                        <span className="text-amber-700 font-medium">
                          No historical cost records found for {prod.sku}. Enter a Manual Unit Cost Override or add historical costs before expecting an ACCEPT/REPRICE decision.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* STEP 3: CAN YOU HAVE IT READY ON TIME? */}
      {step === 3 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 3 — Can you have it ready on time?</CardTitle>
            <p className="text-xs text-slate-500">
              Cargo-ready means finished manufacturing, QA inspection, and export packing are complete and goods are ready for dispatch from your factory.
            </p>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-md border border-slate-200 bg-slate-50/70 p-4">
              <div className="space-y-1.5">
                <Label>QA Duration Override (Working Days)</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder={`Default: ${settings?.defaultQaDurationDays ?? 2}d`}
                  value={form.qaDurationDaysOverride}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      qaDurationDaysOverride: e.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Export Packaging Override (Days)</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder={`Default: ${settings?.defaultPackagingDurationDays ?? 1}d`}
                  value={form.packagingDurationDaysOverride}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      packagingDurationDaysOverride: e.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Production Buffer Override (Days)</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder={`Default: ${settings?.defaultProductionBufferDays ?? 2}d`}
                  value={form.productionBufferDaysOverride}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      productionBufferDaysOverride: e.target.value,
                    }))
                  }
                />
              </div>
            </div>

            <div className="text-xs text-slate-600">
              Active shop-floor resources configured:{" "}
              <span className="font-semibold text-slate-900">
                {(resourcesData?.resources || []).length}
              </span>
              . Hypothetical RFQ evaluation respects existing confirmed commitments without reserving capacity permanently.
            </div>

            <div className="border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Raw Material Availability & Procurement Schedule
                  </h3>
                  <p className="text-xs text-slate-500">
                    Track stock shortfalls, supplier arrival dates, and supplier cash payment timing.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateForm((p) => ({
                      ...p,
                      materials: [
                        ...p.materials,
                        {
                          rfqLineIndex: 0,
                          coversCostComponentCategory: "RAW_MATERIAL",
                          materialName: "",
                          requiredQuantity: "500",
                          availableQuantity: "0",
                          unit: "KG",
                          procurementLeadDays: "10",
                          expectedArrivalDate: "",
                          totalCost: "",
                          currency: baseCurrency,
                          supplierPaymentTerm: "ADVANCE_ON_ORDER",
                          supplierPaymentDate: "",
                        },
                      ],
                    }))
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Material Requirement
                </Button>
              </div>

              {form.materials.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                  No specific material shortfall rows added. Add a material requirement if procurement lead time or supplier cash outflow affects this order.
                </div>
              ) : (
                <div className="space-y-3">
                  {form.materials.map((m, idx) => (
                    <div
                      key={idx}
                      className="rounded-md border border-slate-200 bg-slate-50/50 p-3.5 space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
                        <div className="sm:col-span-2 space-y-1">
                          <Label>Material Name *</Label>
                          <Input
                            value={m.materialName}
                            placeholder="e.g. SS316 Investment Casting Billet"
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = { ...next[idx]!, materialName: e.target.value };
                                return { ...p, materials: next };
                              })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Required Qty</Label>
                          <Input
                            type="number"
                            min="0"
                            value={m.requiredQuantity}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = {
                                  ...next[idx]!,
                                  requiredQuantity: e.target.value,
                                };
                                return { ...p, materials: next };
                              })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>In Stock Qty</Label>
                          <Input
                            type="number"
                            min="0"
                            value={m.availableQuantity}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = {
                                  ...next[idx]!,
                                  availableQuantity: e.target.value,
                                };
                                return { ...p, materials: next };
                              })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Unit</Label>
                          <Input
                            value={m.unit}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = { ...next[idx]!, unit: e.target.value };
                                return { ...p, materials: next };
                              })
                            }
                          />
                        </div>
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() =>
                              updateForm((p) => ({
                                ...p,
                                materials: p.materials.filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            <Trash2 className="h-4 w-4 text-red-500" />
                          </Button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                        <div className="space-y-1">
                          <Label>Lead Time (Days)</Label>
                          <Input
                            type="number"
                            min="0"
                            value={m.procurementLeadDays}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = {
                                  ...next[idx]!,
                                  procurementLeadDays: e.target.value,
                                };
                                return { ...p, materials: next };
                              })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Or Explicit Arrival Date</Label>
                          <Input
                            type="date"
                            value={m.expectedArrivalDate}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = {
                                  ...next[idx]!,
                                  expectedArrivalDate: e.target.value,
                                };
                                return { ...p, materials: next };
                              })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Material Outlay ({m.currency})</Label>
                          <Input
                            type="number"
                            min="0"
                            placeholder="Optional"
                            value={m.totalCost}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = { ...next[idx]!, totalCost: e.target.value };
                                return { ...p, materials: next };
                              })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Supplier Payment Term</Label>
                          <Select
                            value={m.supplierPaymentTerm}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = {
                                  ...next[idx]!,
                                  supplierPaymentTerm: e.target.value as never,
                                };
                                return { ...p, materials: next };
                              })
                            }
                          >
                            <option value="ADVANCE_ON_ORDER">Advance on Order</option>
                            <option value="ON_ARRIVAL">On Material Arrival</option>
                            <option value="SPLIT_50_50">50% Advance / 50% Arrival</option>
                            <option value="NET_30">Net 30 Days</option>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label>Explicit Pay Date</Label>
                          <Input
                            type="date"
                            value={m.supplierPaymentDate}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = {
                                  ...next[idx]!,
                                  supplierPaymentDate: e.target.value,
                                };
                                return { ...p, materials: next };
                              })
                            }
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div className="space-y-1">
                          <Label>Applies To Product Line (Cash-Flow Matching)</Label>
                          <Select
                            value={
                              m.rfqLineIndex !== null && m.rfqLineIndex !== undefined
                                ? String(m.rfqLineIndex)
                                : ""
                            }
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                const val = e.target.value;
                                next[idx] = {
                                  ...next[idx]!,
                                  rfqLineIndex: val === "" ? null : Number(val),
                                };
                                return { ...p, materials: next };
                              })
                            }
                          >
                            <option value="">Unlinked / General Order Material</option>
                            {form.lineItems.map((li, lIdx) => {
                              const prod = products.find((pr) => pr.id === li.productId);
                              return (
                                <option key={lIdx} value={String(lIdx)}>
                                  Line {lIdx + 1}: {prod ? `${prod.sku} — ${prod.name}` : "Product"}
                                </option>
                              );
                            })}
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label>Replaces Cost Component Category</Label>
                          <Select
                            value={m.coversCostComponentCategory ?? "RAW_MATERIAL"}
                            onChange={(e) =>
                              updateForm((p) => {
                                const next = [...p.materials];
                                next[idx] = {
                                  ...next[idx]!,
                                  coversCostComponentCategory:
                                    e.target.value === "NONE" ? null : e.target.value,
                                };
                                return { ...p, materials: next };
                              })
                            }
                          >
                            <option value="RAW_MATERIAL">Raw Material Outflow (Avoid Double-Count)</option>
                            <option value="NONE">Incremental / Additional Material Cost</option>
                          </Select>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* STEP 4: WHO PAYS FOR SHIPPING? */}
      {step === 4 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 4 — Who pays for shipping?</CardTitle>
            <p className="text-xs text-slate-500">
              Buyer-paid freight is excluded from your costs. Exporter-paid freight affects both margin and cash flow. Distinguish confirmed zero freight from unknown shipping charges.
            </p>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1">
                  Freight Responsibility *
                  <InfoTip text="Explicit confirmation of who bears freight cost. Buyer-paid freight is excluded from exporter costs; exporter-paid freight is included once." />
                </Label>
                <Select
                  value={form.freight.responsibility}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      freight: {
                        ...p.freight,
                        responsibility: e.target.value as never,
                      },
                    }))
                  }
                >
                  <option value="BUYER_PAID">Buyer-Paid Freight</option>
                  <option value="EXPORTER_PAID">Exporter-Paid Freight</option>
                  <option value="SPLIT">Split Responsibility</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Incoterm Reference (Context Only)</Label>
                <Select
                  value={form.freight.incotermReference}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      incoterm: e.target.value,
                      freight: { ...p.freight, incotermReference: e.target.value },
                    }))
                  }
                >
                  <option value="EXW">EXW (Ex Works)</option>
                  <option value="FCA">FCA (Free Carrier)</option>
                  <option value="FOB">FOB (Free On Board)</option>
                  <option value="CFR">CFR (Cost and Freight)</option>
                  <option value="CIF">CIF (Cost, Insurance, Freight)</option>
                  <option value="CUSTOM">Custom / Other</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Named Port / Location</Label>
                <Input
                  value={form.freight.namedLocation}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      namedPlace: e.target.value,
                      freight: { ...p.freight, namedLocation: e.target.value },
                    }))
                  }
                  placeholder="e.g. Mundra Port / Hamburg"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Marine Insurance</Label>
                <Select
                  value={form.freight.insuranceResponsibility}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      freight: {
                        ...p.freight,
                        insuranceResponsibility: e.target.value as never,
                      },
                    }))
                  }
                >
                  <option value="BUYER">Buyer Arranged</option>
                  <option value="EXPORTER">Exporter Arranged</option>
                </Select>
              </div>
            </div>

            {form.freight.responsibility !== "BUYER_PAID" &&
              !form.freight.expenses.some((e) => e.responsibleParty === "EXPORTER") && (
                <label className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                  <input
                    type="checkbox"
                    checked={Boolean(form.freight.confirmedZeroExporterFreight)}
                    onChange={(e) =>
                      updateForm((p) => ({
                        ...p,
                        freight: {
                          ...p.freight,
                          confirmedZeroExporterFreight: e.target.checked,
                        },
                      }))
                    }
                  />
                  <span>
                    Explicitly confirm ₹0 / zero exporter-borne freight expenses (otherwise an unpriced {form.freight.responsibility} freight line returns NEED INPUT).
                  </span>
                </label>
              )}

            <div className="border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Itemized Freight & Handling Expenses
                  </h3>
                  <p className="text-xs text-slate-500">
                    Distinguish fixed order charges from per-unit freight expenses.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateForm((p) => ({
                      ...p,
                      freight: {
                        ...p.freight,
                        expenses: [
                          ...p.freight.expenses,
                          {
                            expenseType: "INLAND_TRANSPORT",
                            costBasis: "FIXED_ORDER",
                            amount: "18000",
                            currency: baseCurrency,
                            responsibleParty:
                              p.freight.responsibility === "BUYER_PAID"
                                ? "BUYER"
                                : "EXPORTER",
                            paymentDate: "",
                          },
                        ],
                      },
                    }))
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Freight Expense
                </Button>
              </div>

              {form.freight.expenses.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                  No logistics expenses entered yet. Add inland haulage, ocean/air freight, insurance, or port handling charges if applicable.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {form.freight.expenses.map((exp, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end rounded-md border border-slate-200 bg-slate-50/50 p-3"
                    >
                      <div className="sm:col-span-3 space-y-1">
                        <Label>Expense Type</Label>
                        <Select
                          value={exp.expenseType}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.freight.expenses];
                              next[idx] = { ...next[idx]!, expenseType: e.target.value as never };
                              return { ...p, freight: { ...p.freight, expenses: next } };
                            })
                          }
                        >
                          <option value="INLAND_TRANSPORT">Inland Transport</option>
                          <option value="MAIN_FREIGHT">Main Ocean / Air Freight</option>
                          <option value="INSURANCE">Marine Insurance</option>
                          <option value="HANDLING">CHA & Port Handling</option>
                          <option value="OTHER">Other Logistics</option>
                        </Select>
                      </div>
                      <div className="sm:col-span-2 space-y-1">
                        <Label>Basis</Label>
                        <Select
                          value={exp.costBasis}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.freight.expenses];
                              next[idx] = { ...next[idx]!, costBasis: e.target.value as never };
                              return { ...p, freight: { ...p.freight, expenses: next } };
                            })
                          }
                        >
                          <option value="FIXED_ORDER">Fixed Order</option>
                          <option value="PER_UNIT">Per Unit</option>
                        </Select>
                      </div>
                      <div className="sm:col-span-2 space-y-1">
                        <Label>Amount</Label>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={exp.amount}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.freight.expenses];
                              next[idx] = { ...next[idx]!, amount: e.target.value };
                              return { ...p, freight: { ...p.freight, expenses: next } };
                            })
                          }
                        />
                      </div>
                      <div className="sm:col-span-1 space-y-1">
                        <Label>Curr</Label>
                        <Select
                          value={exp.currency}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.freight.expenses];
                              next[idx] = { ...next[idx]!, currency: e.target.value as never };
                              return { ...p, freight: { ...p.freight, expenses: next } };
                            })
                          }
                        >
                          <option value="INR">INR</option>
                          <option value="USD">USD</option>
                          <option value="EUR">EUR</option>
                        </Select>
                      </div>
                      <div className="sm:col-span-2 space-y-1">
                        <Label>Paid By</Label>
                        <Select
                          value={exp.responsibleParty}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.freight.expenses];
                              next[idx] = {
                                ...next[idx]!,
                                responsibleParty: e.target.value as never,
                              };
                              return { ...p, freight: { ...p.freight, expenses: next } };
                            })
                          }
                        >
                          <option value="EXPORTER">Exporter</option>
                          <option value="BUYER">Buyer</option>
                        </Select>
                      </div>
                      <div className="sm:col-span-1 space-y-1">
                        <Label>Pay Date</Label>
                        <Input
                          type="date"
                          value={exp.paymentDate}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.freight.expenses];
                              next[idx] = { ...next[idx]!, paymentDate: e.target.value };
                              return { ...p, freight: { ...p.freight, expenses: next } };
                            })
                          }
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() =>
                            updateForm((p) => ({
                              ...p,
                              freight: {
                                ...p.freight,
                                expenses: p.freight.expenses.filter((_, i) => i !== idx),
                              },
                            }))
                          }
                        >
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* STEP 5: WHEN DOES MONEY MOVE? */}
      {step === 5 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 5 — When does money move?</CardTitle>
            <p className="text-xs text-slate-500">
              Money IN (buyer advance and balance receipts) is compared chronologically against Money OUT (raw material purchases from Step 3, manufacturing, and exporter freight) and your available funds.
            </p>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <Label>Payment Structure Preset</Label>
                <Select
                  value={form.paymentTerms.structureType}
                  onChange={(e) => applyPaymentPreset(e.target.value as never)}
                >
                  <option value="FULL_ADVANCE">100% Advance</option>
                  <option value="PARTIAL_ADVANCE">Partial Advance + Credit</option>
                  <option value="BEFORE_DISPATCH">Advance + Balance Before Dispatch</option>
                  <option value="ON_DOCUMENT">Against Documents (CAD / LC)</option>
                  <option value="CREDIT_PERIOD">100% Open Account Credit</option>
                  <option value="MILESTONES">Custom Milestones</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Credit Period (Days)</Label>
                <Input
                  type="number"
                  min="0"
                  value={form.paymentTerms.creditDays}
                  onChange={(e) => {
                    const days = e.target.value;
                    updateForm((p) => ({
                      ...p,
                      paymentTerms: {
                        ...p.paymentTerms,
                        creditDays: days,
                        milestones: p.paymentTerms.milestones.map((ms) =>
                          ms.triggerEvent === "ORDER_CONFIRMATION" && ms.sequence === 1
                            ? ms
                            : { ...ms, daysAfterTrigger: days }
                        ),
                      },
                    }));
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Available WC Override ({baseCurrency})</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder={
                    settings
                      ? `Default: ${formatMoney(settings.availableWorkingCapital, baseCurrency)}`
                      : "Company default"
                  }
                  value={form.availableWorkingCapitalOverride}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      availableWorkingCapitalOverride: e.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Committed WC Override ({baseCurrency})</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder={
                    settings
                      ? `Default: ${formatMoney(settings.committedWorkingCapital, baseCurrency)}`
                      : "0"
                  }
                  value={form.committedWorkingCapitalOverride}
                  onChange={(e) =>
                    updateForm((p) => ({
                      ...p,
                      committedWorkingCapitalOverride: e.target.value,
                    }))
                  }
                />
              </div>
            </div>

            {form.freight.responsibility !== "BUYER_PAID" &&
              !form.freight.expenses.some((e) => e.responsibleParty === "EXPORTER") && (
                <label className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                  <input
                    type="checkbox"
                    checked={Boolean(form.freight.confirmedZeroExporterFreight)}
                    onChange={(e) =>
                      updateForm((p) => ({
                        ...p,
                        freight: {
                          ...p.freight,
                          confirmedZeroExporterFreight: e.target.checked,
                        },
                      }))
                    }
                  />
                  <span>
                    Explicitly confirm ₹0 / zero exporter-borne freight expenses (otherwise an unpriced {form.freight.responsibility} freight line returns NEED INPUT).
                  </span>
                </label>
              )}

            <div className="border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Buyer Payment Milestones
                  </h3>
                  <p className="text-xs text-slate-500">
                    Current sum:{" "}
                    <span
                      className={cn(
                        "font-mono font-semibold",
                        Math.abs(milestonePctSum - 100) < 0.1
                          ? "text-emerald-700"
                          : "text-amber-700"
                      )}
                    >
                      {milestonePctSum.toFixed(1)}%
                    </span>{" "}
                    (must reconcile to 100%)
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateForm((p) => ({
                      ...p,
                      paymentTerms: {
                        ...p.paymentTerms,
                        milestones: [
                          ...p.paymentTerms.milestones,
                          {
                            sequence: p.paymentTerms.milestones.length + 1,
                            description: "Balance Payment",
                            percentage: "0",
                            fixedAmount: "",
                            expectedDate: "",
                            daysAfterTrigger: "30",
                            triggerEvent: "SHIPMENT_DATE",
                            currency: p.orderCurrency,
                          },
                        ],
                      },
                    }))
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Milestone
                </Button>
              </div>

              <div className="space-y-2.5">
                {form.paymentTerms.milestones.map((m, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end rounded-md border border-slate-200 bg-slate-50/50 p-3"
                  >
                    <div className="sm:col-span-4 space-y-1">
                      <Label>Description</Label>
                      <Input
                        value={m.description}
                        onChange={(e) =>
                          updateForm((p) => {
                            const next = [...p.paymentTerms.milestones];
                            next[idx] = { ...next[idx]!, description: e.target.value };
                            return {
                              ...p,
                              paymentTerms: { ...p.paymentTerms, milestones: next },
                            };
                          })
                        }
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label>
                        {m.fixedAmount ? "Fixed Amt" : "% Share"}
                      </Label>
                      {m.fixedAmount ? (
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={m.fixedAmount}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.paymentTerms.milestones];
                              next[idx] = {
                                ...next[idx]!,
                                fixedAmount: e.target.value,
                                percentage: "",
                              };
                              return {
                                ...p,
                                paymentTerms: { ...p.paymentTerms, milestones: next },
                              };
                            })
                          }
                        />
                      ) : (
                        <Input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          value={m.percentage}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.paymentTerms.milestones];
                              next[idx] = {
                                ...next[idx]!,
                                percentage: e.target.value,
                                fixedAmount: "",
                              };
                              return {
                                ...p,
                                paymentTerms: { ...p.paymentTerms, milestones: next },
                              };
                            })
                          }
                        />
                      )}
                    </div>
                    <div className="sm:col-span-3 space-y-1">
                      <Label>Trigger Event</Label>
                      <Select
                        value={m.triggerEvent}
                        onChange={(e) =>
                          updateForm((p) => {
                            const next = [...p.paymentTerms.milestones];
                            next[idx] = {
                              ...next[idx]!,
                              triggerEvent: e.target.value as never,
                            };
                            return {
                              ...p,
                              paymentTerms: { ...p.paymentTerms, milestones: next },
                            };
                          })
                        }
                      >
                        <option value="ORDER_CONFIRMATION">Order Confirmation</option>
                        <option value="MATERIAL_ARRIVAL">Material Arrival</option>
                        <option value="CARGO_READY">Cargo Ready</option>
                        <option value="SHIPMENT_DATE">Shipment Date (Needs Date)</option>
                        <option value="BILL_OF_LADING">Bill of Lading (Needs Date)</option>
                        <option value="FIXED_DATE">Fixed Explicit Date</option>
                      </Select>
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label>
                        {m.triggerEvent === "FIXED_DATE" ||
                        m.triggerEvent === "SHIPMENT_DATE" ||
                        m.triggerEvent === "BILL_OF_LADING"
                          ? "Event / Receipt Date"
                          : "Days After"}
                      </Label>
                      {m.triggerEvent === "FIXED_DATE" ||
                      m.triggerEvent === "SHIPMENT_DATE" ||
                      m.triggerEvent === "BILL_OF_LADING" ? (
                        <Input
                          type="date"
                          value={m.expectedDate}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.paymentTerms.milestones];
                              next[idx] = { ...next[idx]!, expectedDate: e.target.value };
                              return {
                                ...p,
                                paymentTerms: { ...p.paymentTerms, milestones: next },
                              };
                            })
                          }
                        />
                      ) : (
                        <Input
                          type="number"
                          min="0"
                          value={m.daysAfterTrigger}
                          onChange={(e) =>
                            updateForm((p) => {
                              const next = [...p.paymentTerms.milestones];
                              next[idx] = {
                                ...next[idx]!,
                                daysAfterTrigger: e.target.value,
                              };
                              return {
                                ...p,
                                paymentTerms: { ...p.paymentTerms, milestones: next },
                              };
                            })
                          }
                        />
                      )}
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      {form.paymentTerms.milestones.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() =>
                            updateForm((p) => ({
                              ...p,
                              paymentTerms: {
                                ...p.paymentTerms,
                                milestones: p.paymentTerms.milestones.filter(
                                  (_, i) => i !== idx
                                ),
                              },
                            }))
                          }
                        >
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* STEP 6: REVIEW THE ORDER */}
      {step === 6 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 6 — Review the order</CardTitle>
            <p className="text-xs text-slate-500">
              Verify exact values entered across all five questions before running the authoritative evaluation engines.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-md border border-slate-200 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">1. What the buyer wants</span>
                  <button type="button" onClick={() => setStep(1)} className="text-teal-700 font-medium hover:underline">Edit</button>
                </div>
                <div>Buyer: <strong>{form.buyerName || "—"}</strong> ({form.buyerCountry || "—"})</div>
                <div>Currency: <strong>{form.orderCurrency}</strong> · Confirm: {form.expectedOrderConfirmDate || form.rfqDate}</div>
                <div>Requested cargo-ready: <strong>{form.requestedCargoReadyDate}</strong></div>
                <div>Lines: {form.lineItems.map((l) => {
                  const pr = products.find((p) => p.id === l.productId);
                  return `${pr?.sku ?? "Product"} × ${l.quantity} ${l.unit}${l.buyerOfferedPrice ? ` @ ${l.buyerOfferedPrice} ${form.orderCurrency}` : " (offer omitted)"}`;
                }).join("; ")}</div>
              </div>

              <div className="rounded-md border border-slate-200 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">2. Cost & margin policy</span>
                  <button type="button" onClick={() => setStep(2)} className="text-teal-700 font-medium hover:underline">Edit</button>
                </div>
                <div>Target margin: <strong>{form.targetMarginOverride ? `${form.targetMarginOverride}% override` : `${settings ? (Number(settings.defaultTargetMargin) * 100).toFixed(1) : "20.0"}% company default`}</strong></div>
                <div>Floor margin: {settings ? `${(Number(settings.minAcceptableMargin) * 100).toFixed(1)}%` : "12.0%"} · Tolerance: {settings ? `${(Number(settings.marginTolerance ?? 0) * 100).toFixed(2)} pp` : "0.00 pp"}</div>
                <div>Line methods: {form.lineItems.map((l, i) => `L${i + 1}: ${l.costSelectionMethod}${l.costSelectionMethod === "MANUAL" ? ` (${l.manualUnitCostOverride || "missing"} ${baseCurrency})` : ""}`).join(", ")}</div>
              </div>

              <div className="rounded-md border border-slate-200 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">3. Schedule, QA & materials</span>
                  <button type="button" onClick={() => setStep(3)} className="text-teal-700 font-medium hover:underline">Edit</button>
                </div>
                <div>QA / Pack / Buffer: {form.qaDurationDaysOverride || settings?.defaultQaDurationDays || 2}d / {form.packagingDurationDaysOverride || settings?.defaultPackagingDurationDays || 1}d / {form.productionBufferDaysOverride || settings?.defaultProductionBufferDays || 2}d</div>
                <div>Material requirements: {form.materials.length > 0 ? `${form.materials.length} row(s)` : "None attached (assumes stock on order)"}</div>
              </div>

              <div className="rounded-md border border-slate-200 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">4–5. Shipping & payment timing</span>
                  <button type="button" onClick={() => setStep(5)} className="text-teal-700 font-medium hover:underline">Edit</button>
                </div>
                <div>Freight: <strong>{form.freight.responsibility.replace(/_/g, " ")}</strong> ({form.freight.expenses.length} itemized charge{form.freight.expenses.length === 1 ? "" : "s"})</div>
                <div>Milestones: {form.paymentTerms.milestones.map((m) => `${m.percentage ? `${m.percentage}%` : m.fixedAmount ? `${m.fixedAmount} ${m.currency}` : "—"} (${m.triggerEvent.replace(/_/g, " ")})`).join(" · ")}</div>
                <div>WC override: {form.availableWorkingCapitalOverride ? formatMoney(form.availableWorkingCapitalOverride, baseCurrency) : `Company default (${settings ? formatMoney(settings.availableWorkingCapital, baseCurrency) : "INR"})`}</div>
              </div>
            </div>

            {wizardIssues.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3.5 space-y-2 text-xs">
                <div className="font-semibold text-amber-950">
                  Outstanding items flagged before evaluation ({wizardIssues.length})
                </div>
                <div className="space-y-1.5">
                  {wizardIssues.map((iss, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 text-amber-900">
                      <span>• <strong>{iss.label}:</strong> {iss.detail}</span>
                      <button
                        type="button"
                        onClick={() => setStep(iss.step)}
                        className="shrink-0 font-semibold text-teal-800 hover:underline"
                      >
                        Go to Step {iss.step}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

          {/* Navigation Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={step <= 1}
                onClick={() => setStep((s) => Math.max(1, s - 1))}
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </Button>
              {step < 6 && (
                <Button
                  type="button"
                  onClick={() => setStep((s) => Math.min(6, s + 1))}
                >
                  Continue
                  <ArrowRight className="h-4 w-4" />
                </Button>
              )}
              {step < 6 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setStep(6)}
                >
                  Jump to Review
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving || evaluating}
                onClick={() => handleSave(false)}
              >
                <Save className="h-4 w-4" />
                {saving ? "Saving..." : "Save draft"}
              </Button>
              {step === 6 && (
                <Button
                  type="button"
                  disabled={saving || evaluating}
                  onClick={() => handleSave(true)}
                >
                  <Play className="h-4 w-4" />
                  {evaluating ? "Running engines..." : "Evaluate order"}
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="lg:col-span-4">
          <RfqSummaryRail
            form={form}
            products={products}
            baseCurrency={baseCurrency}
            issues={wizardIssues}
            currencyChangedWarning={currencyChangedWarning}
            onDismissCurrencyWarning={() => setCurrencyChangedWarning(false)}
            onJumpToStep={(targetStep) => setStep(targetStep)}
          />
        </div>
      </div>
    </div>
  );
}
