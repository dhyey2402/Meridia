import Decimal from "decimal.js";
import { buildDeterministicExplanation } from "@/modules/ai/ai-service";
import { evaluateRfqPipeline } from "@/modules/decisions/decision-engine";
import type {
  EvaluationPipelineInput,
  FullEvaluationResult,
} from "@/modules/decisions/types";
import {
  generateAlternativeScenarios,
  type GeneratedScenario,
} from "@/modules/scenarios/scenario-engine";

export const SAMPLE_DEFAULT_OFFER_PER_UNIT = "480";
export const SAMPLE_TARGET_OFFER_PER_UNIT = "500";
export const SAMPLE_REFERENCE_DATE = "2026-12-23";
export const SAMPLE_BUYER_NAME = "Bauer Precision Drives GmbH (Sample)";
export const SAMPLE_RFQ_NUMBER = "SAMPLE-INR-100";

export function buildSampleOrderInput(
  offeredPricePerUnit?: string | number | null
): EvaluationPipelineInput {
  const offerStr =
    offeredPricePerUnit !== undefined &&
    offeredPricePerUnit !== null &&
    String(offeredPricePerUnit).trim() !== ""
      ? new Decimal(offeredPricePerUnit).toFixed(2)
      : SAMPLE_DEFAULT_OFFER_PER_UNIT;

  return {
    rfqId: "sample-rfq-001",
    rfqNumber: SAMPLE_RFQ_NUMBER,
    buyerName: SAMPLE_BUYER_NAME,
    buyerCountry: "Germany",
    rfqDate: SAMPLE_REFERENCE_DATE,
    orderCurrency: "INR",
    requestedCargoReadyDate: "2027-01-12",
    expectedOrderConfirmDate: SAMPLE_REFERENCE_DATE,
    evaluationReferenceDate: SAMPLE_REFERENCE_DATE,
    targetMarginOverride: null,
    productionBufferDaysOverride: 1,
    qaDurationDaysOverride: 1,
    packagingDurationDaysOverride: 1,
    availableWorkingCapitalOverride: null,
    committedWorkingCapitalOverride: null,
    rules: {
      baseCurrency: "INR",
      defaultTargetMargin: "0.2000",
      minAcceptableMargin: "0.1800",
      marginTolerance: "0.0010", // 0.10 percentage points -> 19.90% effective threshold
      maxOrderConcessionBase: null,
      availableWorkingCapital: "100000.00",
      committedWorkingCapital: "0.00",
      defaultEfficiencyPct: "100.00",
      dailyWorkingHours: "8.00",
      workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
      holidays: [],
      defaultProductionBufferDays: 1,
      defaultMaterialLeadDays: 0,
      defaultQaDurationDays: 1,
      defaultPackagingDurationDays: 1,
      costStalenessDays: 90,
      fxStalenessDays: 30,
      decisionPriority: [
        "NEED_INPUT",
        "CHANGE_DATE",
        "CHANGE_TERMS",
        "REPRICE",
        "ACCEPT",
      ],
      planningHorizonDays: 90,
    },
    exchangeRates: [],
    resources: [
      {
        id: "sample-cnc-01",
        code: "SAMPLE-CNC-01",
        name: "CNC Machining Center (Sample)",
        resourceType: "CNC_MACHINE",
        machineCount: 1,
        workingHoursPerDay: "8.00",
        shifts: 1,
        workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
        efficiencyPct: "100.00",
        plannedDowntimeHoursPerDay: "0.00",
        maintenanceDates: [],
        isActive: true,
      },
    ],
    commitments: [],
    lineItems: [
      {
        id: "sample-line-1",
        lineNumber: 1,
        productId: "sample-prod-1",
        productSku: "SMP-SHF-100",
        productName: "Precision Machined Shaft",
        typicalBatchSize: 100,
        standardScrapPct: "0.00",
        defaultQaDays: 1,
        defaultPackagingDays: 1,
        quantity: "100",
        unit: "PCS",
        buyerOfferedPrice: offerStr,
        costSelectionMethod: "LATEST",
        manualUnitCostOverride: null,
        manualCostReason: null,
        scrapPctOverride: null,
        fixedOrderExpense: "0.00",
        historicalRecords: [],
        defaultComponents: [
          {
            category: "RAW_MATERIAL",
            costBasis: "PER_UNIT",
            amount: "400.00",
            currency: "INR",
            isCashOutflow: true,
          },
        ],
        operations: [
          {
            sequence: 1,
            operationName: "CNC Turning & Facing",
            resourceId: "sample-cnc-01",
            resourceName: "CNC Machining Center (Sample)",
            cycleTimeMinutes: "3",
            setupTimeMinutes: "30",
          },
        ],
      },
    ],
    materials: [
      {
        id: "sample-mat-1",
        rfqLineItemId: "sample-line-1",
        coversCostComponentCategory: "RAW_MATERIAL",
        materialName: "EN24 Alloy Steel Bar",
        requiredQuantity: "100",
        availableQuantity: "100",
        unit: "PCS",
        procurementLeadDays: 0,
        expectedArrivalDate: SAMPLE_REFERENCE_DATE,
        totalCost: "40000.00",
        currency: "INR",
        supplierPaymentTerm: "ON_ARRIVAL",
        supplierPaymentDate: "2026-12-28", // 5 days after Dec 23 advance, before final balance
      },
    ],
    freight: {
      responsibility: "BUYER_PAID",
      incotermReference: "FOB",
      namedLocation: "Mundra Port",
      insuranceResponsibility: "BUYER",
      confirmedZeroExporterFreight: true,
      expenses: [],
    },
    paymentTerms: {
      structureType: "PARTIAL_ADVANCE",
      creditDays: 10,
      triggerEvent: "CARGO_READY",
      milestones: [
        {
          id: "sample-ms-1",
          sequence: 1,
          description: "25% Advance on Order Confirmation",
          percentage: "25",
          fixedAmount: null,
          expectedDate: null,
          daysAfterTrigger: 0,
          triggerEvent: "ORDER_CONFIRMATION",
          currency: "INR",
        },
        {
          id: "sample-ms-2",
          sequence: 2,
          description: "75% Balance Net 10 Days from Cargo Ready",
          percentage: "75",
          fixedAmount: null,
          expectedDate: null,
          daysAfterTrigger: 10,
          triggerEvent: "CARGO_READY",
          currency: "INR",
        },
      ],
    },
  };
}

export interface SampleEvaluationPayload {
  isSample: true;
  rfqNumber: string;
  buyerName: string;
  buyerCountry: string;
  orderCurrency: "INR";
  offeredPricePerUnit: string;
  targetPricePerUnit: string;
  input: EvaluationPipelineInput;
  result: FullEvaluationResult;
  scenarios: GeneratedScenario[];
  explanation: ReturnType<typeof buildDeterministicExplanation>;
}

export function evaluateSampleOrder(
  offeredPricePerUnit?: string | number | null
): SampleEvaluationPayload {
  const input = buildSampleOrderInput(offeredPricePerUnit);
  const result = evaluateRfqPipeline(input);
  const scenarios = generateAlternativeScenarios(input, result);
  const explanation = buildDeterministicExplanation({
    rfqNumber: input.rfqNumber,
    buyerName: input.buyerName,
    result,
  });

  const line = result.pricing.lineResults[0];
  return {
    isSample: true,
    rfqNumber: input.rfqNumber,
    buyerName: input.buyerName,
    buyerCountry: input.buyerCountry,
    orderCurrency: "INR",
    offeredPricePerUnit:
      line?.buyerOfferedUnitPriceOrder ?? SAMPLE_DEFAULT_OFFER_PER_UNIT,
    targetPricePerUnit:
      line?.minimumSafeUnitPriceOrder ?? SAMPLE_TARGET_OFFER_PER_UNIT,
    input,
    result,
    scenarios,
    explanation,
  };
}
