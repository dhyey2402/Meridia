import assert from "node:assert/strict";
import Decimal from "decimal.js";
import {
  calculateMinimumSafeQuote,
  calculateOfferProfitability,
  calculateRequiredPriceAdjustment,
} from "../modules/pricing/pricing-engine";
import { simulateChronologicalCashFlow } from "../modules/cashflow/cashflow-engine";

function runVerification() {
  console.log("=== Meridia Core Calculation Verification ===");

  // Example A: Base = 80, Freight = 10 (buyer-paid), Margin = 20% -> Cost = 80, Min Quote = 100.00
  const exA = calculateMinimumSafeQuote(new Decimal(80), new Decimal("0.20"), "INR");
  assert.equal(exA.rounded.toFixed(2), "100.00");
  console.log("PASS Example A: Buyer-paid freight excluded -> Min Quote = ₹" + exA.rounded.toFixed(2));

  // Example B: Base = 80, Freight = 10 (exporter-paid), Margin = 20% -> Cost = 90, Min Quote = 112.50
  const exB = calculateMinimumSafeQuote(new Decimal(90), new Decimal("0.20"), "INR");
  assert.equal(exB.rounded.toFixed(2), "112.50");
  console.log("PASS Example B: Exporter-paid freight included -> Min Quote = ₹" + exB.rounded.toFixed(2));

  // Example C: Cost = 90, Buyer Offer = 108 -> Profit = 18, Margin = 16.6667%, Required Increase = 4.50
  const profC = calculateOfferProfitability(new Decimal(108), new Decimal(90));
  const adjC = calculateRequiredPriceAdjustment(exB.rounded, new Decimal(108));
  assert.equal(profC.profit.toFixed(2), "18.00");
  assert.equal(profC.actualMargin.mul(100).toFixed(4), "16.6667");
  assert.equal(adjC.increaseAmount.toFixed(2), "4.50");
  assert.equal(adjC.isBelowMinimum, true);
  console.log(
    `PASS Example C: Profit = ₹${profC.profit.toFixed(2)}, Margin = ${profC.actualMargin
      .mul(100)
      .toFixed(4)}%, Increase = ₹${adjC.increaseAmount.toFixed(2)}`
  );

  // Example D: Exact quote 112.501 -> Final safe quote = 112.51
  const exD = calculateMinimumSafeQuote(
    new Decimal("90.0008"),
    new Decimal("0.20"),
    "INR"
  );
  assert.equal(exD.exact.toFixed(4), "112.5010");
  assert.equal(exD.rounded.toFixed(2), "112.51");
  console.log("PASS Example D: 112.501 rounds upward to ₹" + exD.rounded.toFixed(2));

  // Cash-Flow Reference Scenario 1: Buyer advance ₹30,000 Monday, Material payment ₹60,000 Tuesday -> Peak = ₹30,000
  const cf1 = simulateChronologicalCashFlow({
    events: [
      {
        eventDate: "2026-12-21", // Monday
        direction: "INFLOW",
        category: "BUYER_PAYMENT",
        description: "Buyer Advance",
        amountOrderCurrency: new Decimal(30000),
        currency: "INR",
        amountBaseCurrency: new Decimal(30000),
        isConfirmed: false,
      },
      {
        eventDate: "2026-12-22", // Tuesday
        direction: "OUTFLOW",
        category: "RAW_MATERIAL",
        description: "Material Purchase",
        amountOrderCurrency: new Decimal(60000),
        currency: "INR",
        amountBaseCurrency: new Decimal(60000),
        isConfirmed: false,
      },
    ],
    availableWorkingCapitalBase: new Decimal(50000),
    committedWorkingCapitalBase: new Decimal(0),
    baseCurrency: "INR",
  });
  assert.equal(cf1.peakCashRequirementBase.toFixed(2), "30000.00");
  console.log("PASS Cash-Flow Scenario 1 (Monday advance): Peak Cash = ₹" + cf1.peakCashRequirementBase.toFixed(2));

  // Cash-Flow Reference Scenario 2: Material payment ₹60,000 Tuesday, Buyer advance ₹30,000 Wednesday -> Peak = ₹60,000
  const cf2 = simulateChronologicalCashFlow({
    events: [
      {
        eventDate: "2026-12-22", // Tuesday
        direction: "OUTFLOW",
        category: "RAW_MATERIAL",
        description: "Material Purchase",
        amountOrderCurrency: new Decimal(60000),
        currency: "INR",
        amountBaseCurrency: new Decimal(60000),
        isConfirmed: false,
      },
      {
        eventDate: "2026-12-23", // Wednesday
        direction: "INFLOW",
        category: "BUYER_PAYMENT",
        description: "Buyer Advance",
        amountOrderCurrency: new Decimal(30000),
        currency: "INR",
        amountBaseCurrency: new Decimal(30000),
        isConfirmed: false,
      },
    ],
    availableWorkingCapitalBase: new Decimal(50000),
    committedWorkingCapitalBase: new Decimal(0),
    baseCurrency: "INR",
  });
  assert.equal(cf2.peakCashRequirementBase.toFixed(2), "60000.00");
  assert.equal(cf2.fundingGapBase.toFixed(2), "10000.00");
  console.log(
    `PASS Cash-Flow Scenario 2 (Wednesday advance): Peak Cash = ₹${cf2.peakCashRequirementBase.toFixed(
      2
    )}, Funding Gap = ₹${cf2.fundingGapBase.toFixed(2)}`
  );

  console.log("ALL CORE VERIFICATIONS PASSED.");
}

runVerification();
