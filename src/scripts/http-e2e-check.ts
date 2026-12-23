import assert from "node:assert/strict";
import crypto from "crypto";

const BASE = "http://localhost:3005";

async function login(email: string, password: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie, "Missing session cookie");
  return setCookie.split(";")[0]!;
}

async function main() {
  const demoCookie = await login("rajesh.patel@meridianprecision.in", "Meridian@2026");

  // 1. Page SSR / HTTP 200 checks across all primary routes
  for (const path of [
    "/overview",
    "/sample",
    "/rfqs",
    "/evaluate/new",
    "/products",
    "/historical-costs",
    "/capacity",
    "/scenarios",
    "/reports",
    "/imports",
    "/settings",
  ]) {
    const r = await fetch(`${BASE}${path}`, { headers: { Cookie: demoCookie } });
    assert.equal(r.status, 200, `Expected 200 for ${path}, got ${r.status}`);
  }
  console.log("PASS HTTP-0: All 11 primary application pages (incl. /sample) return HTTP 200");

  // 2. Check /api/dashboard real calendar utilization
  const dashRes = await fetch(`${BASE}/api/dashboard`, { headers: { Cookie: demoCookie } });
  assert.equal(dashRes.status, 200);
  const dash = await dashRes.json();
  assert.ok(Number(dash.metrics.monthlyEffectiveCapacityHours) > 0);
  assert.ok(Number(dash.metrics.totalRfqs) >= 28);
  console.log("PASS HTTP-1: /api/dashboard calendar metrics verified");

  // 3. Global search route resolves RFQ-2026-0007 -> evaluation page & Scenario C check
  const searchRes = await fetch(`${BASE}/api/search?q=RFQ-2026-0007`, {
    headers: { Cookie: demoCookie },
  });
  assert.equal(searchRes.status, 200);
  const searchJson = await searchRes.json();
  const sHit = searchJson.results.find((r: { title: string }) =>
    r.title.includes("RFQ-2026-0007")
  );
  assert.ok(sHit && sHit.href.startsWith("/evaluations/"));
  const hitPage = await fetch(`${BASE}${sHit.href}`, { headers: { Cookie: demoCookie } });
  assert.equal(hitPage.status, 200);

  const rfqsRes = await fetch(`${BASE}/api/rfqs?search=RFQ-2026-0007`, {
    headers: { Cookie: demoCookie },
  });
  const rfqsJson = await rfqsRes.json();
  const rfq0007 = rfqsJson.rfqs.find((r: { rfqNumber: string }) => r.rfqNumber === "RFQ-2026-0007");
  assert.ok(rfq0007, "RFQ-2026-0007 exists");
  const eval0007Id = rfq0007.evaluations[0].id as string;
  const ev0007Res = await fetch(`${BASE}/api/evaluations/${eval0007Id}`, {
    headers: { Cookie: demoCookie },
  });
  const ev0007 = await ev0007Res.json();
  const termsScen = ev0007.evaluation.scenarios.find(
    (s: { scenarioType: string }) => s.scenarioType === "TERMS_ADJUSTMENT"
  );
  if (termsScen) {
    assert.notEqual(termsScen.primaryDecision, "ACCEPT");
    assert.equal(termsScen.isFeasible, false, "RFQ-2026-0007 terms-only scenario must not be feasible");
  }
  console.log("PASS HTTP-2: Global search target & RFQ-2026-0007 scenario feasibility verified");

  // 4. Full Settings -> RFQ -> Tolerated ACCEPT -> Date-only Custom Scenario -> PDF v1 -> Tighten Cap -> Fresh v2 REPRICE -> Prior v1 Immutability
  const compSet1 = await fetch(`${BASE}/api/company`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: demoCookie },
    body: JSON.stringify({
      settings: {
        defaultTargetMargin: 0.2,
        minAcceptableMargin: 0.18,
        marginTolerance: 0.001,
        maxOrderConcessionBase: 100,
      },
    }),
  });
  assert.equal(compSet1.status, 200);

  const prodsJson = await (
    await fetch(`${BASE}/api/products`, { headers: { Cookie: demoCookie } })
  ).json();
  const prodFlange = prodsJson.products.find((p: { sku: string }) => p.sku === "MPC-FLG-103");
  assert.ok(prodFlange);

  const rfqCreate = await fetch(`${BASE}/api/rfqs`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: demoCookie },
    body: JSON.stringify({
      buyerName: "E2E HTTP Tolerance GmbH",
      buyerCountry: "Germany",
      rfqDate: "2026-12-23",
      orderCurrency: "INR",
      requestedCargoReadyDate: "2027-02-15",
      expectedOrderConfirmDate: "2026-12-23",
      status: "READY_FOR_EVALUATION",
      lineItems: [
        {
          productId: prodFlange.id,
          quantity: 10000,
          unit: "PCS",
          buyerOfferedPrice: 112.5,
          costSelectionMethod: "MANUAL",
          manualUnitCostOverride: 80.0008,
          manualCostReason: "Tolerance HTTP E2E check",
          fixedOrderExpense: 0,
        },
      ],
      materials: [],
      freight: {
        responsibility: "EXPORTER_PAID",
        insuranceResponsibility: "EXPORTER",
        confirmedZeroExporterFreight: false,
        expenses: [
          {
            expenseType: "MAIN_FREIGHT",
            costBasis: "PER_UNIT",
            amount: 10,
            currency: "INR",
            responsibleParty: "EXPORTER",
          },
        ],
      },
      paymentTerms: {
        structureType: "FULL_ADVANCE",
        creditDays: 0,
        triggerEvent: "ORDER_CONFIRMATION",
        milestones: [
          {
            sequence: 1,
            description: "100% Advance",
            percentage: 100,
            triggerEvent: "ORDER_CONFIRMATION",
            currency: "INR",
          },
        ],
      },
    }),
  });
  assert.equal(rfqCreate.status, 201);
  const createdRfq = (await rfqCreate.json()).rfq;

  // Evaluate v1 with idempotencyKey
  const eval1Res = await fetch(`${BASE}/api/rfqs/${createdRfq.id}/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: demoCookie },
    body: JSON.stringify({
      expectedEditRevision: createdRfq.editRevision,
      idempotencyKey: `http-v1-${Date.now()}`,
    }),
  });
  assert.equal(eval1Res.status, 201);
  const eval1 = await eval1Res.json();
  assert.equal(eval1.result.primaryDecision, "ACCEPT");
  assert.equal(eval1.result.pricing.withinApprovedTolerance, true);
  assert.equal(eval1.result.pricing.orderConcessionBase, "100.00");

  // Date-only Custom Scenario preserves commercial price & payment schedule
  const custRes = await fetch(`${BASE}/api/evaluations/${eval1.evaluationId}/scenarios`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: demoCookie },
    body: JSON.stringify({
      name: "Date Extension Check",
      revisedCargoReadyDate: "2027-02-28",
    }),
  });
  assert.equal(custRes.status, 201);
  const custScen = (await custRes.json()).scenario;
  assert.equal(Number(custScen.totalOrderValueBase), 1125000);
  assert.equal(Number(custScen.advancePct), 100);

  // Export v1 PDF before mutating cap & RFQ buyer
  const v1PdfBefore = Buffer.from(
    await (
      await fetch(`${BASE}/api/evaluations/${eval1.evaluationId}/pdf`, {
        headers: { Cookie: demoCookie },
      })
    ).arrayBuffer()
  );
  const v1PdfHashBefore = crypto.createHash("sha256").update(v1PdfBefore).digest("hex");

  // Tighten cap to 99.99 -> re-evaluate v2 -> expect REPRICE while v1 PDF hash stays identical
  const compSet2 = await fetch(`${BASE}/api/company`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: demoCookie },
    body: JSON.stringify({
      settings: { maxOrderConcessionBase: 99.99 },
    }),
  });
  assert.equal(compSet2.status, 200);

  const eval2Res = await fetch(`${BASE}/api/rfqs/${createdRfq.id}/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: demoCookie },
    body: JSON.stringify({ idempotencyKey: `http-v2-${Date.now()}` }),
  });
  assert.equal(eval2Res.status, 201);
  const eval2 = await eval2Res.json();
  assert.equal(eval2.versionNumber, 2);
  assert.equal(eval2.result.primaryDecision, "REPRICE");

  const v1PdfAfter = Buffer.from(
    await (
      await fetch(`${BASE}/api/evaluations/${eval1.evaluationId}/pdf`, {
        headers: { Cookie: demoCookie },
      })
    ).arrayBuffer()
  );
  const v1PdfHashAfter = crypto.createHash("sha256").update(v1PdfAfter).digest("hex");
  assert.equal(v1PdfHashAfter, v1PdfHashBefore, "v1 PDF must remain byte-for-byte identical after cap change");
  console.log("PASS HTTP-3: Settings -> Tolerated ACCEPT -> Date-only Custom Scenario -> Cap tightened -> v2 REPRICE & v1 PDF immutability verified");

  // 5. Test CSV import rollback + duplicate detection on PRODUCTS
  const rollbackRes = await fetch(`${BASE}/api/imports/commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: demoCookie },
    body: JSON.stringify({
      entityType: "PRODUCTS",
      fileName: "rollback-test.csv",
      fileSizeBytes: 256,
      columnMapping: { sku: "sku", name: "name", cycleTimeMinutes: "cycle" },
      rows: [
        { sku: "SHOULD-ROLLBACK-999", name: "Valid Looking Product", cycle: "10" },
        { sku: "BAD-ROW-999", name: "Invalid Cycle Product", cycle: "-5" },
      ],
    }),
  });
  assert.equal(rollbackRes.status, 422);
  const prodCheckJson = await (
    await fetch(`${BASE}/api/products?search=SHOULD-ROLLBACK-999`, {
      headers: { Cookie: demoCookie },
    })
  ).json();
  assert.equal(prodCheckJson.products.length, 0);

  const dupRes = await fetch(`${BASE}/api/imports/commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: demoCookie },
    body: JSON.stringify({
      entityType: "PRODUCTS",
      fileName: "dup-test.csv",
      fileSizeBytes: 128,
      columnMapping: { sku: "sku", name: "name" },
      rows: [{ sku: "MPC-FLG-103", name: "Duplicate Flange" }],
    }),
  });
  assert.equal(dupRes.status, 200);
  const dupJson = await dupRes.json();
  assert.equal(dupJson.skippedRows, 1);
  console.log("PASS HTTP-4: CSV import atomic rollback & duplicate detection verified");

  // 6. Fresh non-demo registration -> 0 auto FX rates & cross-company ownership rejection
  const freshEmail = `fresh-${Date.now()}@testco.in`;
  const regRes = await fetch(`${BASE}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Fresh Admin",
      email: freshEmail,
      password: "Password@123",
      companyName: "Fresh Co Pvt Ltd",
      registeredName: "Fresh Co Private Limited",
      industry: "Engineering",
      city: "Rajkot",
      state: "Gujarat",
      country: "India",
      phone: "+91 9876543210",
      baseCurrency: "INR",
    }),
  });
  assert.equal(regRes.status, 201);
  const freshCookie = regRes.headers.get("set-cookie")!.split(";")[0]!;
  const freshCompJson = await (
    await fetch(`${BASE}/api/company`, { headers: { Cookie: freshCookie } })
  ).json();
  assert.equal(freshCompJson.exchangeRates.length, 0);

  const hijackRfq = await fetch(`${BASE}/api/rfqs`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: freshCookie },
    body: JSON.stringify({
      buyerName: "Cross Co Buyer",
      buyerCountry: "Germany",
      rfqDate: "2026-12-23",
      orderCurrency: "INR",
      requestedCargoReadyDate: "2027-01-25",
      status: "DRAFT",
      lineItems: [{ productId: prodFlange.id, quantity: 10, unit: "PCS", fixedOrderExpense: 0 }],
      materials: [],
      freight: { responsibility: "BUYER_PAID", insuranceResponsibility: "BUYER", confirmedZeroExporterFreight: true, expenses: [] },
      paymentTerms: { structureType: "FULL_ADVANCE", creditDays: 0, triggerEvent: "ORDER_CONFIRMATION", milestones: [{ sequence: 1, description: "100%", percentage: 100, triggerEvent: "ORDER_CONFIRMATION", currency: "INR" }] },
    }),
  });
  assert.equal(hijackRfq.status, 404);
  console.log("PASS HTTP-5: Fresh company FX isolation & cross-company ownership verified");

  // 7. New company sample mode isolation + ₹480 -> ₹500 + onboarding dismissal persistence
  const sample480Res = await fetch(`${BASE}/api/sample/evaluate?offer=480`, {
    headers: { Cookie: freshCookie },
  });
  assert.equal(sample480Res.status, 200);
  const sample480 = await sample480Res.json();
  assert.equal(sample480.result.primaryDecision, "REPRICE");
  assert.equal(sample480.result.pricing.offeredOrderValueOrder, "48000.00");
  assert.equal(sample480.result.pricing.minimumSafeOrderValueOrder, "50000.00");
  assert.equal(sample480.result.cashFlow.advanceAmountBase, "12000.00");
  assert.equal(sample480.result.cashFlow.peakCashRequirementBase, "28000.00");

  const sample500Res = await fetch(`${BASE}/api/sample/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: freshCookie },
    body: JSON.stringify({ offeredPricePerUnit: 500 }),
  });
  assert.equal(sample500Res.status, 200);
  const sample500 = await sample500Res.json();
  assert.equal(sample500.result.primaryDecision, "ACCEPT");
  assert.equal(sample500.result.pricing.offeredOrderValueOrder, "50000.00");
  assert.equal(sample500.result.pricing.estimatedProfitBase, "10000.00");
  assert.equal(sample500.result.cashFlow.advanceAmountBase, "12500.00");
  assert.equal(sample500.result.cashFlow.peakCashRequirementBase, "27500.00");

  // Confirm sample left ZERO records in fresh company's dashboard, RFQs, reports, or search
  const freshDash = await (
    await fetch(`${BASE}/api/dashboard`, { headers: { Cookie: freshCookie } })
  ).json();
  assert.equal(freshDash.metrics.unfilteredTotalRfqs, 0);
  assert.equal(freshDash.setupStatus.productsCount, 0);
  const freshReports = await (
    await fetch(`${BASE}/api/reports`, { headers: { Cookie: freshCookie } })
  ).json();
  assert.equal(freshReports.evaluations.length, 0);

  // Onboarding guide dismissal persists per user
  const dismRes = await fetch(`${BASE}/api/auth/me`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: freshCookie },
    body: JSON.stringify({ onboardingDismissed: true }),
  });
  assert.equal(dismRes.status, 200);
  const meAfter = await (
    await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: freshCookie } })
  ).json();
  assert.equal(meAfter.user.onboardingDismissed, true);
  await fetch(`${BASE}/api/auth/me`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: freshCookie },
    body: JSON.stringify({ onboardingDismissed: false }),
  });

  // Scenario deep link & attentionQueue present
  assert.ok(Array.isArray(dash.attentionQueue) && dash.attentionQueue.length > 0);
  const scenDeep = await fetch(`${BASE}/scenarios?evaluationId=${eval0007Id}`, {
    headers: { Cookie: demoCookie },
  });
  assert.equal(scenDeep.status, 200);
  console.log("PASS HTTP-6: Isolated sample (₹480->₹500), onboarding persistence, attention queue & scenario deep link verified");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
