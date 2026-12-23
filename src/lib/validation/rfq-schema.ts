import { z } from "zod";

export const RfqUpsertSchema = z.object({
  buyerName: z.string().trim().min(2).max(150),
  buyerCountry: z.string().trim().min(2).max(80),
  buyerReference: z.string().trim().max(80).nullable().optional(),
  rfqDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  destinationPort: z.string().trim().max(100).nullable().optional(),
  orderCurrency: z.enum(["INR", "USD", "EUR"]).default("USD"),
  requestedCargoReadyDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expectedOrderConfirmDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  incoterm: z.string().trim().max(20).nullable().optional(),
  namedPlace: z.string().trim().max(100).nullable().optional(),
  targetMarginOverride: z.coerce.number().min(0).lt(1).nullable().optional(),
  productionBufferDaysOverride: z.coerce.number().int().min(0).max(60).nullable().optional(),
  qaDurationDaysOverride: z.coerce.number().int().min(0).max(60).nullable().optional(),
  packagingDurationDaysOverride: z.coerce.number().int().min(0).max(60).nullable().optional(),
  availableWorkingCapitalOverride: z.coerce.number().min(0).nullable().optional(),
  committedWorkingCapitalOverride: z.coerce.number().min(0).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  status: z.enum(["DRAFT", "READY_FOR_EVALUATION"]).default("READY_FOR_EVALUATION"),
  lineItems: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.coerce.number().positive(),
        unit: z.string().trim().min(1).max(20).default("PCS"),
        buyerOfferedPrice: z.coerce.number().positive().nullable().optional(),
        costSelectionMethod: z
          .enum(["LATEST", "SELECTED_RECORD", "RECENT_AVG", "WEIGHTED_AVG", "MANUAL"])
          .default("LATEST"),
        selectedCostHistoryId: z.string().nullable().optional(),
        manualUnitCostOverride: z.coerce.number().min(0).nullable().optional(),
        manualCostReason: z.string().trim().max(300).nullable().optional(),
        scrapPctOverride: z.coerce.number().min(0).lt(100).nullable().optional(),
        fixedOrderExpense: z.coerce.number().min(0).default(0),
        notes: z.string().trim().max(300).nullable().optional(),
      })
    )
    .min(1),
  materials: z
    .array(
      z.object({
        rfqLineIndex: z.coerce.number().int().min(0).nullable().optional(),
        rfqLineItemId: z.string().nullable().optional(),
        coversCostComponentCategory: z
          .enum([
            "RAW_MATERIAL",
            "DIRECT_LABOUR",
            "MACHINE_OPERATION",
            "ELECTRICITY",
            "CONSUMABLES",
            "SUBCONTRACTING",
            "QUALITY_ASSURANCE",
            "PACKAGING",
            "OVERHEAD",
            "SCRAP_ALLOWANCE",
            "OTHER",
          ])
          .nullable()
          .optional(),
        materialName: z.string().trim().min(1).max(150),
        requiredQuantity: z.coerce.number().min(0),
        availableQuantity: z.coerce.number().min(0).default(0),
        unit: z.string().trim().min(1).max(20).default("KG"),
        procurementLeadDays: z.coerce.number().int().min(0).default(0),
        expectedArrivalDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
        totalCost: z.coerce.number().min(0).nullable().optional(),
        currency: z.enum(["INR", "USD", "EUR"]).default("INR"),
        supplierPaymentTerm: z
          .enum(["ADVANCE_ON_ORDER", "ON_ARRIVAL", "NET_30", "SPLIT_50_50"])
          .default("ADVANCE_ON_ORDER"),
        supplierPaymentDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
      })
    )
    .default([]),
  freight: z.object({
    responsibility: z.enum(["BUYER_PAID", "EXPORTER_PAID", "SPLIT"]).default("BUYER_PAID"),
    incotermReference: z.string().trim().max(20).nullable().optional(),
    namedLocation: z.string().trim().max(120).nullable().optional(),
    insuranceResponsibility: z.enum(["BUYER", "EXPORTER"]).default("BUYER"),
    confirmedZeroExporterFreight: z.boolean().default(false),
    notes: z.string().trim().max(400).nullable().optional(),
    expenses: z
      .array(
        z.object({
          expenseType: z.enum([
            "INLAND_TRANSPORT",
            "MAIN_FREIGHT",
            "INSURANCE",
            "HANDLING",
            "OTHER",
          ]),
          costBasis: z.enum(["FIXED_ORDER", "PER_UNIT"]).default("FIXED_ORDER"),
          amount: z.coerce.number().min(0),
          currency: z.enum(["INR", "USD", "EUR"]).default("INR"),
          responsibleParty: z.enum(["EXPORTER", "BUYER"]).default("EXPORTER"),
          paymentDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable()
            .optional(),
        })
      )
      .default([]),
  }),
  paymentTerms: z.object({
    structureType: z
      .enum([
        "FULL_ADVANCE",
        "PARTIAL_ADVANCE",
        "BEFORE_DISPATCH",
        "ON_DOCUMENT",
        "CREDIT_PERIOD",
        "MILESTONES",
      ])
      .default("PARTIAL_ADVANCE"),
    creditDays: z.coerce.number().int().min(0).max(365).default(30),
    triggerEvent: z
      .enum([
        "ORDER_CONFIRMATION",
        "MATERIAL_ARRIVAL",
        "CARGO_READY",
        "SHIPMENT_DATE",
        "BILL_OF_LADING",
        "FIXED_DATE",
      ])
      .default("SHIPMENT_DATE"),
    notes: z.string().trim().max(400).nullable().optional(),
    milestones: z
      .array(
        z.object({
          sequence: z.coerce.number().int().positive(),
          description: z.string().trim().min(1).max(150),
          percentage: z.coerce.number().min(0).max(100).nullable().optional(),
          fixedAmount: z.coerce.number().min(0).nullable().optional(),
          expectedDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable()
            .optional(),
          daysAfterTrigger: z.coerce.number().int().min(0).max(365).nullable().optional(),
          triggerEvent: z
            .enum([
              "ORDER_CONFIRMATION",
              "MATERIAL_ARRIVAL",
              "CARGO_READY",
              "SHIPMENT_DATE",
              "BILL_OF_LADING",
              "FIXED_DATE",
            ])
            .default("ORDER_CONFIRMATION"),
          currency: z.enum(["INR", "USD", "EUR"]).default("USD"),
        })
      )
      .default([]),
  }),
}).superRefine((data, ctx) => {
  const milestones = data.paymentTerms.milestones;
  if (milestones.length === 0) return;

  let seenPct = false;
  let seenFixed = false;

  milestones.forEach((m, idx) => {
    const hasPct = m.percentage !== null && m.percentage !== undefined;
    const hasFixed = m.fixedAmount !== null && m.fixedAmount !== undefined;
    if (hasPct && hasFixed) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["paymentTerms", "milestones", idx],
        message: "Each payment milestone must specify either percentage OR fixed amount, never both.",
      });
    } else if (!hasPct && !hasFixed) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["paymentTerms", "milestones", idx],
        message: "Each payment milestone must specify either a percentage or a fixed amount.",
      });
    }
    if (hasPct) seenPct = true;
    if (hasFixed) seenFixed = true;
  });

  if (seenPct && seenFixed) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["paymentTerms", "milestones"],
      message: "Mixing percentage milestones and fixed-amount milestones in the same schedule is unsupported.",
    });
  }
});

export type RfqUpsertInput = z.infer<typeof RfqUpsertSchema>;
