import assert from "node:assert/strict";
import { addWorkingDays, toIsoDate, toUtcDate } from "../lib/dates/calendar";
import { evaluateRfqPipeline } from "../modules/decisions/decision-engine";
import { buildEvaluationPresentation } from "../modules/decisions/evaluation-presenter";
import type { EvaluationPipelineInput } from "../modules/decisions/types";
import { generateAlternativeScenarios } from "../modules/scenarios/scenario-engine";
import { evaluateSampleOrder } from "../modules/sample/sample-order";

function makeBaseInput(overrides?: Partial<EvaluationPipelineInput>): EvaluationPipelineInput {
  return {
    rfqId: "rfq-test-1",
    rfqNumber: "RFQ-2026-TEST",
    buyerName: "Test Buyer GmbH",
    buyerCountry: "Germany",
    rfqDate: "2026-12-21",
    orderCurrency: "INR",
    requestedCargoReadyDate: "2027-01-20",
    expectedOrderConfirmDate: "2026-12-21",
    evaluationReferenceDate: "2026-12-21",
    rules: {
      baseCurrency: "INR",
      defaultTargetMargin: "0.2000",
      minAcceptableMargin: "0.1800",
      marginTolerance: "0.0010", // 0.10 percentage points -> 19.90%
      maxOrderConcessionBase: null,
      availableWorkingCapital: "1000000.00",
      committedWorkingCapital: "0.00",
      defaultEfficiencyPct: "100.00",
      dailyWorkingHours: "8.00",
      workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
      holidays: [],
      defaultProductionBufferDays: 0,
      defaultMaterialLeadDays: 0,
      defaultQaDurationDays: 0,
      defaultPackagingDurationDays: 0,
      costStalenessDays: 90,
      fxStalenessDays: 30,
      decisionPriority: ["NEED_INPUT", "CHANGE_DATE", "CHANGE_TERMS", "REPRICE", "ACCEPT"],
      planningHorizonDays: 180,
    },
    exchangeRates: [
      {
        id: "fx-usd",
        sourceCurrency: "USD",
        targetCurrency: "INR",
        rate: "85.000000",
        effectiveDate: "2026-12-20",
      },
    ],
    resources: [
      {
        id: "res-a",
        code: "RES-A",
        name: "Resource A",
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
        id: "line-1",
        lineNumber: 1,
        productId: "prod-1",
        productSku: "SKU-1",
        productName: "Test Flange",
        typicalBatchSize: 100,
        standardScrapPct: "0.00",
        defaultQaDays: 0,
        defaultPackagingDays: 0,
        quantity: "100",
        unit: "PCS",
        buyerOfferedPrice: "100",
        costSelectionMethod: "MANUAL",
        manualUnitCostOverride: "80",
        manualCostReason: "Test",
        fixedOrderExpense: "0",
        historicalRecords: [],
        defaultComponents: [],
        operations: [
          {
            sequence: 1,
            operationName: "CNC",
            resourceId: "res-a",
            resourceName: "Resource A",
            cycleTimeMinutes: "1",
            setupTimeMinutes: "0",
          },
        ],
      },
    ],
    materials: [],
    freight: {
      responsibility: "BUYER_PAID",
      insuranceResponsibility: "BUYER",
      confirmedZeroExporterFreight: true,
      expenses: [],
    },
    paymentTerms: {
      structureType: "FULL_ADVANCE",
      creditDays: 0,
      triggerEvent: "ORDER_CONFIRMATION",
      milestones: [
        {
          id: "m-1",
          sequence: 1,
          description: "100% Advance",
          percentage: "100",
          fixedAmount: null,
          expectedDate: null,
          daysAfterTrigger: 0,
          triggerEvent: "ORDER_CONFIRMATION",
          currency: "INR",
        },
      ],
    },
    ...overrides,
  };
}

function runTest(name: string, fn: () => void): boolean {
  try {
    fn();
    console.log(`PASS: ${name}`);
    return true;
  } catch (err) {
    console.error(`FAIL: ${name} -> ${(err as Error).message}`);
    return false;
  }
}

export function runEngineRegressionTests() {
  const results: boolean[] = [];

  // 1. Eligibility independent of priority
  results.push(
    runTest("P0-1: Incomplete priority [CHANGE_DATE, ACCEPT] must never ACCEPT a ₹60 offer on ₹80 cost", () => {
      const input = makeBaseInput();
      input.rules.decisionPriority = ["CHANGE_DATE", "ACCEPT"];
      input.lineItems[0]!.buyerOfferedPrice = "60";
      const res = evaluateRfqPipeline(input);
      assert.equal(res.commercialStatus, "FAIL");
      assert.equal(res.primaryDecision, "REPRICE");
      assert.ok(res.reasons.some((r) => r.domain === "COMMERCIAL" && r.severity === "BLOCKING"));
    })
  );

  // 2. Margin tolerance & concession cap
  results.push(
    runTest("P0-2a: ₹80.0008 + ₹10 -> ₹112.51 target, ₹112.50 offer PASSES within 0.10pp tolerance", () => {
      const input = makeBaseInput();
      input.lineItems[0]!.quantity = "10000";
      input.lineItems[0]!.manualUnitCostOverride = "80.0008";
      input.lineItems[0]!.buyerOfferedPrice = "112.50";
      input.freight = {
        responsibility: "EXPORTER_PAID",
        insuranceResponsibility: "EXPORTER",
        confirmedZeroExporterFreight: false,
        expenses: [
          {
            id: "f1",
            expenseType: "MAIN_FREIGHT",
            costBasis: "PER_UNIT",
            amount: "10",
            currency: "INR",
            responsibleParty: "EXPORTER",
          },
        ],
      };
      const res = evaluateRfqPipeline(input);
      assert.equal(res.pricing.lineResults[0]!.minimumSafeUnitPriceOrder, "112.51");
      assert.equal(res.commercialStatus, "PASS");
      assert.equal(res.primaryDecision, "ACCEPT");
      assert.equal(res.pricing.marginOutcome, "PASS_WITH_TOLERANCE");
      assert.equal(res.pricing.orderConcessionOrder, "100.00");
      assert.equal(res.pricing.increaseRequiredForApprovalOrder, "0.00");
    })
  );

  results.push(
    runTest("P0-2b: ₹100 offer, ₹80.10 cost passes (19.90%); ₹80.11 fails (19.89%)", () => {
      const passInput = makeBaseInput();
      passInput.lineItems[0]!.manualUnitCostOverride = "80.10";
      passInput.lineItems[0]!.buyerOfferedPrice = "100";
      const passRes = evaluateRfqPipeline(passInput);
      assert.equal(passRes.primaryDecision, "ACCEPT");
      assert.equal(passRes.pricing.marginOutcome, "PASS_WITH_TOLERANCE");

      const failInput = makeBaseInput();
      failInput.lineItems[0]!.manualUnitCostOverride = "80.11";
      failInput.lineItems[0]!.buyerOfferedPrice = "100";
      const failRes = evaluateRfqPipeline(failInput);
      assert.equal(failRes.primaryDecision, "REPRICE");
    })
  );

  results.push(
    runTest("P0-2c: Cap ₹100 passes 10,000 units of ₹112.50 vs ₹112.51; ₹99.99 cap & 0 cap fail", () => {
      const base = makeBaseInput();
      base.lineItems[0]!.quantity = "10000";
      base.lineItems[0]!.manualUnitCostOverride = "90.0008";
      base.lineItems[0]!.buyerOfferedPrice = "112.50";

      base.rules.maxOrderConcessionBase = "100.00";
      assert.equal(evaluateRfqPipeline(base).primaryDecision, "ACCEPT");

      base.rules.maxOrderConcessionBase = "99.99";
      assert.equal(evaluateRfqPipeline(base).primaryDecision, "REPRICE");

      base.rules.maxOrderConcessionBase = "0.00";
      assert.equal(evaluateRfqPipeline(base).primaryDecision, "REPRICE");
    })
  );

  // 3. Payment reconciliation & explicit document dates
  results.push(
    runTest("P0-3a: ₹120 order with mixed 50% + ₹1 must NEVER pass", () => {
      const input = makeBaseInput();
      input.lineItems[0]!.quantity = "1";
      input.lineItems[0]!.manualUnitCostOverride = "80";
      input.lineItems[0]!.buyerOfferedPrice = "120";
      input.paymentTerms.milestones = [
        {
          id: "m1",
          sequence: 1,
          description: "50% Adv",
          percentage: "50",
          fixedAmount: null,
          expectedDate: null,
          daysAfterTrigger: 0,
          triggerEvent: "ORDER_CONFIRMATION",
          currency: "INR",
        },
        {
          id: "m2",
          sequence: 2,
          description: "₹1 Bal",
          percentage: null,
          fixedAmount: "1",
          expectedDate: null,
          daysAfterTrigger: 0,
          triggerEvent: "ORDER_CONFIRMATION",
          currency: "INR",
        },
      ];
      const res = evaluateRfqPipeline(input);
      assert.equal(res.paymentTermsStatus, "FAIL");
      assert.equal(res.primaryDecision, "CHANGE_TERMS");
    })
  );

  results.push(
    runTest("P0-3b: Missing BILL_OF_LADING date forces NEED_INPUT (not implied from cargoReady)", () => {
      const input = makeBaseInput();
      input.paymentTerms.milestones = [
        {
          id: "m1",
          sequence: 1,
          description: "100% Against BL",
          percentage: "100",
          fixedAmount: null,
          expectedDate: null,
          daysAfterTrigger: 30,
          triggerEvent: "BILL_OF_LADING",
          currency: "INR",
        },
      ];
      const res = evaluateRfqPipeline(input);
      assert.equal(res.paymentTermsStatus, "MISSING");
      assert.equal(res.primaryDecision, "NEED_INPUT");
    })
  );

  // 4. Per-line raw material matching in cashflow
  results.push(
    runTest("P0-4: Two ₹80 raw-mat lines with supplier event only for line 1 -> ₹160 outflow, ₹60 gap", () => {
      const input = makeBaseInput();
      input.rules.availableWorkingCapital = "100.00";
      input.lineItems = [
        {
          ...input.lineItems[0]!,
          id: "l1",
          lineNumber: 1,
          quantity: "1",
          buyerOfferedPrice: "120",
          manualUnitCostOverride: undefined,
          costSelectionMethod: "LATEST",
          defaultComponents: [
            { category: "RAW_MATERIAL", costBasis: "PER_UNIT", amount: "80", currency: "INR", isCashOutflow: true },
          ],
        },
        {
          ...input.lineItems[0]!,
          id: "l2",
          lineNumber: 2,
          quantity: "1",
          buyerOfferedPrice: "120",
          manualUnitCostOverride: undefined,
          costSelectionMethod: "LATEST",
          defaultComponents: [
            { category: "RAW_MATERIAL", costBasis: "PER_UNIT", amount: "80", currency: "INR", isCashOutflow: true },
          ],
        },
      ];
      input.materials = [
        {
          id: "mat-1",
          rfqLineItemId: "l1",
          coversCostComponentCategory: "RAW_MATERIAL",
          materialName: "Steel Bar Line 1",
          requiredQuantity: "10",
          availableQuantity: "10",
          unit: "KG",
          procurementLeadDays: 0,
          totalCost: "80",
          currency: "INR",
          supplierPaymentTerm: "ADVANCE_ON_ORDER",
        },
      ];
      // Receipt on later date after dispatch
      input.paymentTerms.milestones = [
        {
          id: "m1",
          sequence: 1,
          description: "100% Fixed Later",
          percentage: "100",
          fixedAmount: null,
          expectedDate: "2027-01-25",
          daysAfterTrigger: 0,
          triggerEvent: "FIXED_DATE",
          currency: "INR",
        },
      ];
      const res = evaluateRfqPipeline(input);
      assert.equal(res.cashFlow.totalOutflowsBase, "160.00");
      assert.equal(res.cashFlow.peakCashRequirementBase, "160.00");
      assert.equal(res.cashFlow.fundingGapBase, "60.00");
      assert.equal(res.primaryDecision, "CHANGE_TERMS");
    })
  );

  // 5. Scheduling & Calendar
  results.push(
    runTest("P0-5a: Negative addWorkingDays subtracts working days properly", () => {
      const wed = toUtcDate("2026-12-23"); // Wednesday
      const prev = toIsoDate(addWorkingDays(wed, -2, ["MON", "TUE", "WED", "THU", "FRI", "SAT"], []));
      assert.equal(prev, "2026-12-21"); // Monday
    })
  );

  results.push(
    runTest("P0-5b: 100 pcs, batch 10, 3m/pc, 60m setup/batch -> 15 hrs; same-day fails", () => {
      const input = makeBaseInput();
      input.requestedCargoReadyDate = "2026-12-21";
      input.lineItems[0]!.typicalBatchSize = 10;
      input.lineItems[0]!.quantity = "100";
      input.lineItems[0]!.operations[0]!.cycleTimeMinutes = "3";
      input.lineItems[0]!.operations[0]!.setupTimeMinutes = "60";
      const res = evaluateRfqPipeline(input);
      assert.equal(res.schedule.totalRequiredHours, "15.00");
      assert.equal(res.deadlineStatus, "FAIL");
      assert.equal(res.primaryDecision, "CHANGE_DATE");
    })
  );

  results.push(
    runTest("P0-5c: 1 indivisible part, sequential 8h ops on A then B -> at least 2 working days", () => {
      const input = makeBaseInput();
      input.requestedCargoReadyDate = "2026-12-21"; // Monday
      input.resources.push({
        id: "res-b",
        code: "RES-B",
        name: "Resource B",
        resourceType: "FINISHING_LINE",
        machineCount: 1,
        workingHoursPerDay: "8.00",
        shifts: 1,
        workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
        efficiencyPct: "100.00",
        plannedDowntimeHoursPerDay: "0.00",
        maintenanceDates: [],
        isActive: true,
      });
      input.lineItems[0]!.quantity = "1";
      input.lineItems[0]!.typicalBatchSize = 1;
      input.lineItems[0]!.operations = [
        {
          sequence: 1,
          operationName: "Op A",
          resourceId: "res-a",
          resourceName: "Resource A",
          cycleTimeMinutes: "480",
          setupTimeMinutes: "0",
        },
        {
          sequence: 2,
          operationName: "Op B",
          resourceId: "res-b",
          resourceName: "Resource B",
          cycleTimeMinutes: "480",
          setupTimeMinutes: "0",
        },
      ];
      const res = evaluateRfqPipeline(input);
      assert.equal(res.schedule.feasibleCargoReadyDate, "2026-12-22");
      assert.equal(res.deadlineStatus, "FAIL");
    })
  );

  results.push(
    runTest("P0-5d: 1h production waiting 7d for material -> identifies material as binding constraint", () => {
      const input = makeBaseInput();
      input.requestedCargoReadyDate = "2026-12-24";
      input.lineItems[0]!.quantity = "1";
      input.lineItems[0]!.operations[0]!.cycleTimeMinutes = "60";
      input.materials = [
        {
          id: "mat-wait",
          materialName: "Alloy Rod",
          requiredQuantity: "10",
          availableQuantity: "0",
          unit: "KG",
          procurementLeadDays: 7,
          currency: "INR",
          supplierPaymentTerm: "ON_ARRIVAL",
        },
      ];
      const res = evaluateRfqPipeline(input);
      assert.equal(res.primaryDecision, "CHANGE_DATE");
      assert.equal(res.bottleneckCategory, "MATERIAL_ARRIVAL");
      assert.ok(res.mainBottleneck.toLowerCase().includes("material"));
    })
  );

  // 6. Future FX rate ignored + unconfirmed exporter freight
  results.push(
    runTest("P0-6: $1 offer, ₹80 cost, 20% target, ₹85 current vs ₹105 future FX -> uses 85 & fails price", () => {
      const input = makeBaseInput();
      input.orderCurrency = "USD";
      input.lineItems[0]!.quantity = "100";
      input.lineItems[0]!.buyerOfferedPrice = "1";
      input.lineItems[0]!.manualUnitCostOverride = "80";
      input.paymentTerms.milestones[0]!.currency = "USD";
      input.exchangeRates = [
        { id: "fx-curr", sourceCurrency: "USD", targetCurrency: "INR", rate: "85.00", effectiveDate: "2026-12-20" },
        { id: "fx-fut", sourceCurrency: "USD", targetCurrency: "INR", rate: "105.00", effectiveDate: "2027-01-15" },
      ];
      const res = evaluateRfqPipeline(input);
      assert.equal(res.pricing.fxRateOrderToBase, "85.000000");
      assert.equal(res.commercialStatus, "FAIL");
      assert.equal(res.primaryDecision, "REPRICE");
    })
  );

  results.push(
    runTest("P0-2d: ₹90 cost, ₹96 offer, 5% target override vs 12% floor -> rejects inconsistent policy", () => {
      const input = makeBaseInput();
      input.rules.minAcceptableMargin = "0.1200";
      input.targetMarginOverride = "0.0500";
      input.lineItems[0]!.manualUnitCostOverride = "90";
      input.lineItems[0]!.buyerOfferedPrice = "96";
      const res = evaluateRfqPipeline(input);
      assert.equal(res.pricing.policySnapshot.policyValid, false);
      assert.equal(res.primaryDecision, "NEED_INPUT");
    })
  );

  results.push(
    runTest("P0-2e: 18% floor + 3pp tolerance -> 18.00% passes, 17.99% fails; USD/multiline cap check", () => {
      const passFloor = makeBaseInput();
      passFloor.rules.defaultTargetMargin = "0.2000";
      passFloor.rules.minAcceptableMargin = "0.1800";
      passFloor.rules.marginTolerance = "0.0300";
      passFloor.lineItems[0]!.quantity = "100";
      passFloor.lineItems[0]!.buyerOfferedPrice = "100";
      passFloor.lineItems[0]!.manualUnitCostOverride = "82.00"; // 18.00% exact
      const rPass = evaluateRfqPipeline(passFloor);
      assert.equal(rPass.commercialStatus, "PASS");
      assert.equal(rPass.pricing.withinApprovedTolerance, true);

      const failFloor = makeBaseInput();
      failFloor.rules = { ...passFloor.rules };
      failFloor.lineItems[0]!.buyerOfferedPrice = "100";
      failFloor.lineItems[0]!.manualUnitCostOverride = "82.01"; // 17.99% -> hard floor fail
      const rFail = evaluateRfqPipeline(failFloor);
      assert.equal(rFail.commercialStatus, "FAIL");
      assert.equal(rFail.pricing.marginOutcome, "FAIL_HARD_FLOOR");

      // Multi-line USD concession cap test
      const usdCap = makeBaseInput();
      usdCap.orderCurrency = "USD";
      usdCap.rules.marginTolerance = "0.0500";
      usdCap.rules.maxOrderConcessionBase = "100.00"; // ₹100 max concession
      usdCap.paymentTerms.milestones[0]!.currency = "USD";
      usdCap.lineItems = [
        { ...usdCap.lineItems[0]!, id: "l1", lineNumber: 1, quantity: "100", manualUnitCostOverride: "68", buyerOfferedPrice: "1" },
        { ...usdCap.lineItems[0]!, id: "l2", lineNumber: 2, quantity: "100", manualUnitCostOverride: "69", buyerOfferedPrice: "1" },
      ];
      // Strictly at 85 INR/USD: L1 cost=68 -> min=85 INR=$1.00; L2 cost=69 -> min=86.25 -> $1.02 ($102 total, offer=$100 -> $2.00 = ₹170 concession > ₹100)
      const rUsdCapFail = evaluateRfqPipeline(usdCap);
      assert.equal(rUsdCapFail.commercialStatus, "FAIL");
      assert.equal(rUsdCapFail.pricing.marginOutcome, "FAIL_CONCESSION_CAP");

      usdCap.rules.maxOrderConcessionBase = "170.00";
      const rUsdCapPass = evaluateRfqPipeline(usdCap);
      assert.equal(rUsdCapPass.commercialStatus, "PASS");
      assert.equal(rUsdCapPass.pricing.withinApprovedTolerance, true);
    })
  );

  results.push(
    runTest("P0-2f: Tolerated offer + late deadline / WC gap / missing input keeps tolerance disclosure", () => {
      const tolBase = () => {
        const inp = makeBaseInput();
        inp.rules.marginTolerance = "0.0010";
        inp.lineItems[0]!.quantity = "100";
        inp.lineItems[0]!.manualUnitCostOverride = "80.10"; // 19.90%
        inp.lineItems[0]!.buyerOfferedPrice = "100";
        return inp;
      };

      const late = tolBase();
      late.requestedCargoReadyDate = "2026-12-21";
      late.lineItems[0]!.operations[0]!.cycleTimeMinutes = "30"; // 50h > 8h
      const rLate = evaluateRfqPipeline(late);
      assert.equal(rLate.primaryDecision, "CHANGE_DATE");
      assert.equal(rLate.pricing.withinApprovedTolerance, true);

      const gap = tolBase();
      gap.rules.availableWorkingCapital = "1000";
      gap.paymentTerms = {
        structureType: "CREDIT_PERIOD",
        creditDays: 30,
        triggerEvent: "CARGO_READY",
        milestones: [
          {
            id: "m1",
            sequence: 1,
            description: "100% Net 30",
            percentage: "100",
            fixedAmount: null,
            expectedDate: null,
            daysAfterTrigger: 30,
            triggerEvent: "CARGO_READY",
            currency: "INR",
          },
        ],
      };
      const rGap = evaluateRfqPipeline(gap);
      assert.equal(rGap.primaryDecision, "CHANGE_TERMS");
      assert.equal(rGap.pricing.withinApprovedTolerance, true);

      const miss = tolBase();
      miss.materials = [
        {
          id: "mat-miss",
          materialName: "Unknown Stock Alloy",
          requiredQuantity: "100",
          availableQuantity: "0",
          unit: "KG",
          procurementLeadDays: 0,
          expectedArrivalDate: null,
          currency: "INR",
          supplierPaymentTerm: "ON_ARRIVAL",
        },
      ];
      const rMiss = evaluateRfqPipeline(miss);
      assert.equal(rMiss.primaryDecision, "NEED_INPUT");
      assert.equal(rMiss.pricing.withinApprovedTolerance, true);
    })
  );

  results.push(
    runTest("P0-3c: Fixed ₹60+₹60 passes ₹120; ₹50+₹50 fails; ₹70+₹70 fails; creditDays shifts ledger", () => {
      const makeFixed = (a: string, b: string) => {
        const inp = makeBaseInput();
        inp.lineItems[0]!.quantity = "1";
        inp.lineItems[0]!.buyerOfferedPrice = "120";
        inp.lineItems[0]!.manualUnitCostOverride = "80";
        inp.paymentTerms = {
          structureType: "MILESTONES",
          creditDays: 30,
          triggerEvent: "ORDER_CONFIRMATION",
          milestones: [
            { id: "m1", sequence: 1, description: "Tranche 1", percentage: null, fixedAmount: a, expectedDate: null, daysAfterTrigger: 0, triggerEvent: "ORDER_CONFIRMATION", currency: "INR" },
            { id: "m2", sequence: 2, description: "Tranche 2", percentage: null, fixedAmount: b, expectedDate: null, daysAfterTrigger: 10, triggerEvent: "CARGO_READY", currency: "INR" },
          ],
        };
        return inp;
      };
      assert.equal(evaluateRfqPipeline(makeFixed("60", "60")).paymentTermsStatus, "PASS");
      assert.equal(evaluateRfqPipeline(makeFixed("50", "50")).paymentTermsStatus, "FAIL");
      assert.equal(evaluateRfqPipeline(makeFixed("70", "70")).paymentTermsStatus, "FAIL");

      const cred15 = makeFixed("60", "60");
      cred15.paymentTerms.milestones[1]!.daysAfterTrigger = 15;
      const cred45 = makeFixed("60", "60");
      cred45.paymentTerms.milestones[1]!.daysAfterTrigger = 45;
      const ev15 = evaluateRfqPipeline(cred15).cashFlow.events.find((e) => e.description.includes("Tranche 2"));
      const ev45 = evaluateRfqPipeline(cred45).cashFlow.events.find((e) => e.description.includes("Tranche 2"));
      assert.notEqual(ev15?.eventDate, ev45?.eventDate);
    })
  );

  results.push(
    runTest("P0-4b: Reference Monday vs Wednesday ₹30,000 advance against ₹60,000 Tuesday outflow", () => {
      const makeWc = (advDate: string) => {
        const inp = makeBaseInput();
        inp.rules.availableWorkingCapital = "50000";
        inp.expectedOrderConfirmDate = "2026-12-21"; // Monday
        inp.lineItems[0]!.quantity = "100";
        inp.lineItems[0]!.buyerOfferedPrice = "1000";
        inp.lineItems[0]!.costSelectionMethod = "LATEST";
        inp.lineItems[0]!.manualUnitCostOverride = null;
        inp.lineItems[0]!.defaultComponents = [
          {
            category: "RAW_MATERIAL",
            costBasis: "PER_UNIT",
            amount: "600",
            currency: "INR",
            isCashOutflow: true,
          },
        ];
        inp.materials = [
          {
            id: "mat-tue",
            rfqLineItemId: "line-1",
            coversCostComponentCategory: "RAW_MATERIAL",
            materialName: "Tuesday Steel",
            requiredQuantity: "100",
            availableQuantity: "100",
            unit: "KG",
            procurementLeadDays: 0,
            totalCost: "60000",
            currency: "INR",
            supplierPaymentTerm: "ON_ARRIVAL",
            supplierPaymentDate: "2026-12-22", // Tuesday
          },
        ];
        inp.paymentTerms = {
          structureType: "PARTIAL_ADVANCE",
          creditDays: 0,
          triggerEvent: "FIXED_DATE",
          milestones: [
            { id: "m1", sequence: 1, description: "30k Adv", percentage: "30", fixedAmount: null, expectedDate: advDate, daysAfterTrigger: null, triggerEvent: "FIXED_DATE", currency: "INR" },
            { id: "m2", sequence: 2, description: "70k Bal", percentage: "70", fixedAmount: null, expectedDate: "2026-12-30", daysAfterTrigger: null, triggerEvent: "FIXED_DATE", currency: "INR" },
          ],
        };
        return inp;
      };

      const monRes = evaluateRfqPipeline(makeWc("2026-12-21"));
      assert.equal(monRes.cashFlow.peakCashRequirementBase, "30000.00");
      assert.equal(monRes.workingCapitalStatus, "PASS");

      const wedRes = evaluateRfqPipeline(makeWc("2026-12-23"));
      assert.equal(wedRes.cashFlow.peakCashRequirementBase, "60000.00");
      assert.equal(wedRes.cashFlow.fundingGapBase, "10000.00");
      assert.equal(wedRes.workingCapitalStatus, "FAIL");
    })
  );

  results.push(
    runTest("P0-5e & P0-6b: Confirmed stock vs unreviewed; seller-paid unpriced freight -> NEED_INPUT", () => {
      const unrev = makeBaseInput();
      assert.equal(evaluateRfqPipeline(unrev).schedule.materialCoverageMode, "UNREVIEWED_ASSUMED");

      const exp = makeBaseInput();
      exp.materials = [
        { id: "m-ok", materialName: "InStock Billet", requiredQuantity: "100", availableQuantity: "150", unit: "KG", procurementLeadDays: 0, currency: "INR", supplierPaymentTerm: "ON_ARRIVAL" },
      ];
      assert.equal(evaluateRfqPipeline(exp).schedule.materialCoverageMode, "EXPLICIT_CONFIRMED");

      const unpricedFreight = makeBaseInput();
      unpricedFreight.freight = {
        responsibility: "EXPORTER_PAID",
        insuranceResponsibility: "EXPORTER",
        confirmedZeroExporterFreight: false,
        expenses: [],
      };
      assert.equal(evaluateRfqPipeline(unpricedFreight).primaryDecision, "NEED_INPUT");

      unpricedFreight.freight.confirmedZeroExporterFreight = true;
      assert.equal(evaluateRfqPipeline(unpricedFreight).primaryDecision, "ACCEPT");
    })
  );

  results.push(
    runTest("P1-7: Scenario engine tolerance freeze, 99/100% advance search, and Case 7 feasibility accuracy", () => {
      // Multi-blocker baseline: CHANGE_DATE + CHANGE_TERMS -> Scenario C solving terms only MUST NOT be marked feasible!
      const multi = makeBaseInput();
      multi.rules.availableWorkingCapital = "10000";
      multi.expectedOrderConfirmDate = "2026-12-21";
      multi.requestedCargoReadyDate = "2026-12-21";
      multi.lineItems[0]!.quantity = "100";
      multi.lineItems[0]!.operations[0]!.cycleTimeMinutes = "30"; // 50h -> delays cargoReady
      multi.lineItems[0]!.buyerOfferedPrice = "1000";
      multi.lineItems[0]!.manualUnitCostOverride = "600";
      multi.materials = [
        {
          id: "m1",
          rfqLineItemId: "line-1",
          coversCostComponentCategory: "RAW_MATERIAL",
          materialName: "Alloy",
          requiredQuantity: "100",
          availableQuantity: "100",
          unit: "KG",
          procurementLeadDays: 0,
          totalCost: "60000",
          currency: "INR",
          supplierPaymentTerm: "ADVANCE_ON_ORDER",
        },
      ];
      multi.paymentTerms = {
        structureType: "PARTIAL_ADVANCE",
        creditDays: 30,
        triggerEvent: "CARGO_READY",
        milestones: [
          { id: "m1", sequence: 1, description: "3% Adv", percentage: "3", fixedAmount: null, expectedDate: null, daysAfterTrigger: 0, triggerEvent: "ORDER_CONFIRMATION", currency: "INR" },
          { id: "m2", sequence: 2, description: "97% Bal", percentage: "97", fixedAmount: null, expectedDate: null, daysAfterTrigger: 30, triggerEvent: "CARGO_READY", currency: "INR" },
        ],
      };

      const baseRes = evaluateRfqPipeline(multi);
      const scenarios = generateAlternativeScenarios(multi, baseRes);
      const scenC = scenarios.find((s) => s.scenarioType === "TERMS_ADJUSTMENT");
      assert.ok(scenC, "Scenario C generated");
      assert.equal(scenC.result.primaryDecision, "CHANGE_DATE");
      assert.equal(scenC.isFeasible, false, "Terms-only CHANGE_DATE scenario must never be marked feasible");

      // Check exact 100% advance boundary when starting from 3%:
      // 99% advance = ₹99,000 leaves ₹500 gap vs ₹99,500 material due Day 2; 100% advance = ₹100,000 resolves it.
      const need100 = makeBaseInput();
      need100.rules.availableWorkingCapital = "0";
      need100.rules.defaultTargetMargin = "0.0000";
      need100.rules.minAcceptableMargin = "0.0000";
      need100.expectedOrderConfirmDate = "2026-12-21";
      need100.lineItems[0]!.quantity = "100";
      need100.lineItems[0]!.buyerOfferedPrice = "1000"; // rev 100,000
      need100.lineItems[0]!.costSelectionMethod = "LATEST";
      need100.lineItems[0]!.manualUnitCostOverride = null;
      need100.lineItems[0]!.defaultComponents = [
        {
          category: "RAW_MATERIAL",
          costBasis: "PER_UNIT",
          amount: "995",
          currency: "INR",
          isCashOutflow: true,
        },
      ];
      need100.materials = [
        {
          id: "m1",
          rfqLineItemId: "line-1",
          coversCostComponentCategory: "RAW_MATERIAL",
          materialName: "Alloy",
          requiredQuantity: "100",
          availableQuantity: "100",
          unit: "KG",
          procurementLeadDays: 0,
          totalCost: "99500",
          currency: "INR",
          supplierPaymentTerm: "ON_ARRIVAL",
          supplierPaymentDate: "2026-12-23", // after Dec 21 order confirmation advance
        },
      ];
      need100.paymentTerms = {
        structureType: "PARTIAL_ADVANCE",
        creditDays: 30,
        triggerEvent: "CARGO_READY",
        milestones: [
          { id: "m1", sequence: 1, description: "3% Adv", percentage: "3", fixedAmount: null, expectedDate: null, daysAfterTrigger: 0, triggerEvent: "ORDER_CONFIRMATION", currency: "INR" },
          { id: "m2", sequence: 2, description: "97% Bal", percentage: "97", fixedAmount: null, expectedDate: null, daysAfterTrigger: 30, triggerEvent: "CARGO_READY", currency: "INR" },
        ],
      };
      const rNeed100 = evaluateRfqPipeline(need100);
      const sNeed100 = generateAlternativeScenarios(need100, rNeed100);
      const sc100 = sNeed100.find((s) => s.scenarioType === "TERMS_ADJUSTMENT");
      assert.ok(sc100);
      assert.equal(sc100.parameters.revisedAdvancePct, 100);
      assert.equal(sc100.isFeasible, true);
    })
  );

  results.push(
    runTest("UX-S1: Sample order ₹480->₹500 ledger, peak cash (₹28k->₹27.5k) & presenter headline", () => {
      const s480 = evaluateSampleOrder(480);
      assert.equal(s480.result.primaryDecision, "REPRICE");
      assert.equal(s480.result.pricing.offeredOrderValueOrder, "48000.00");
      assert.equal(s480.result.pricing.minimumSafeOrderValueOrder, "50000.00");
      assert.equal(s480.result.cashFlow.advanceAmountBase, "12000.00");
      assert.equal(s480.result.cashFlow.peakCashRequirementBase, "28000.00");
      assert.equal(s480.result.cashFlow.fundingGapBase, "0.00");
      const p480 = buildEvaluationPresentation({ result: s480.result });
      assert.ok(p480.headline.includes("REPRICE") && p480.headline.includes("500"));
      assert.equal(p480.primaryActionLabel, "Compare counteroffer");
      assert.ok(p480.profitCard.arithmeticFormula?.includes("16.67%"));

      const s500 = evaluateSampleOrder(500);
      assert.equal(s500.result.primaryDecision, "ACCEPT");
      assert.equal(s500.result.pricing.offeredOrderValueOrder, "50000.00");
      assert.equal(s500.result.pricing.estimatedProfitBase, "10000.00");
      assert.equal(s500.result.cashFlow.advanceAmountBase, "12500.00");
      assert.equal(s500.result.cashFlow.peakCashRequirementBase, "27500.00");
      const p500 = buildEvaluationPresentation({ result: s500.result });
      assert.ok(p500.headline.startsWith("ACCEPT"));
    })
  );

  const passed = results.filter(Boolean).length;
  console.log(`\nSummary: ${passed}/${results.length} tests passed.`);
  if (passed < results.length) process.exit(1);
}

runEngineRegressionTests();
