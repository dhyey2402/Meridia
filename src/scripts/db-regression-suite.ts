import assert from "node:assert/strict";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../lib/database/prisma";
import { ConflictError, NotFoundError, AppError } from "../lib/errors/app-error";
import { RfqUpsertSchema } from "../lib/validation/rfq-schema";
import { executeAndPersistEvaluation } from "../modules/decisions/evaluation-service";
import { generateEvaluationPdfBuffer } from "../modules/reports/pdf-service";
import { assertRfqOwnershipAndPolicy } from "../modules/rfqs/rfq-ownership";
import type {
  CashFlowOutput,
  PricingEngineOutput,
  ProductionScheduleOutput,
} from "../modules/decisions/types";

function assertTestDb() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("meridia_test")) {
    throw new Error(
      `Refusing to run destructive DB regression tests unless DATABASE_URL targets meridia_test (got: ${url})`
    );
  }
}

async function runDbTest(name: string, fn: () => Promise<void>): Promise<boolean> {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    return true;
  } catch (err) {
    console.error(`FAIL: ${name} -> ${(err as Error).message}`);
    console.error(err);
    return false;
  }
}

function sha256(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function cleanupFixtures() {
  const existing = await prisma.company.findMany({
    where: { email: { in: ["dbtest-a@example.com", "dbtest-b@example.com"] } },
    select: { id: true },
  });
  for (const c of existing) {
    await prisma.$transaction([
      prisma.scenario.deleteMany({ where: { companyId: c.id } }),
      prisma.evaluation.deleteMany({ where: { companyId: c.id } }),
      prisma.rFQ.deleteMany({ where: { companyId: c.id } }),
      prisma.product.deleteMany({ where: { companyId: c.id } }),
      prisma.productionCommitment.deleteMany({ where: { companyId: c.id } }),
      prisma.productionResource.deleteMany({ where: { companyId: c.id } }),
      prisma.company.delete({ where: { id: c.id } }),
    ]);
  }
}

async function main() {
  assertTestDb();

  const results: boolean[] = [];

  // Clean isolated fixtures on meridia_test before creating Company A & Company B
  await cleanupFixtures();

  const pwHash = await bcrypt.hash("TestPass@123", 10);

  const compA = await prisma.company.create({
    data: {
      name: "TestCo Alpha Ltd",
      registeredName: "TestCo Alpha Private Limited",
      industry: "Castings",
      address: "Plot 1",
      city: "Rajkot",
      state: "Gujarat",
      country: "India",
      contactPerson: "Alpha Admin",
      email: "dbtest-a@example.com",
      phone: "+91 9000000001",
      baseCurrency: "INR",
    },
  });
  await prisma.companySettings.create({
    data: {
      companyId: compA.id,
      defaultTargetMargin: "0.2000",
      minAcceptableMargin: "0.1800",
      marginTolerance: "0.0010", // 0.10pp -> 19.90%
      maxOrderConcessionBase: null,
      availableWorkingCapital: "1500000.00",
      committedWorkingCapital: "0.00",
      defaultEfficiencyPct: "100.00",
      dailyWorkingHours: "8.00",
      defaultProductionBufferDays: 0,
      defaultQaDurationDays: 0,
      defaultPackagingDurationDays: 0,
      defaultMaterialLeadDays: 0,
    },
  });
  const userA = await prisma.user.create({
    data: {
      companyId: compA.id,
      email: "dbtest-a@example.com",
      name: "Alpha User",
      passwordHash: pwHash,
      role: "ADMIN",
    },
  });

  const resA = await prisma.productionResource.create({
    data: {
      companyId: compA.id,
      code: "TEST-CNC-A",
      name: "Alpha CNC 1",
      resourceType: "CNC_MACHINE",
      machineCount: 1,
      workingHoursPerDay: "8.00",
      shifts: 1,
      efficiencyPct: "100.00",
    },
  });

  const prodA = await prisma.product.create({
    data: {
      companyId: compA.id,
      sku: "ALPHA-100",
      name: "Alpha Valve Body",
      category: "Valves",
      materialType: "SS316",
      unit: "PCS",
      typicalBatchSize: 10000,
      standardScrapPct: "0.00",
      defaultResourceId: resA.id,
      cycleTimeMinutes: "0.01",
      setupTimeMinutes: "0.00",
      defaultQaDays: 0,
      defaultPackagingDays: 0,
    },
  });

  const costA = await prisma.productCostHistory.create({
    data: {
      companyId: compA.id,
      productId: prodA.id,
      effectiveDate: new Date("2026-12-01T00:00:00.000Z"),
      batchQuantity: 10000,
      currency: "INR",
      unitCost: "80.0008",
      totalBatchCost: "800008.00",
      costSource: "ACTUAL_BATCH",
    },
  });

  const compB = await prisma.company.create({
    data: {
      name: "TestCo Beta Ltd",
      registeredName: "TestCo Beta Private Limited",
      industry: "CNC",
      address: "Plot 2",
      city: "Ahmedabad",
      state: "Gujarat",
      country: "India",
      contactPerson: "Beta Admin",
      email: "dbtest-b@example.com",
      phone: "+91 9000000002",
      baseCurrency: "INR",
    },
  });
  await prisma.companySettings.create({
    data: { companyId: compB.id },
  });

  // TEST DB-1: Settings tolerance -> persisted tolerated ACCEPT -> tighten cap -> fresh REPRICE while v1 unchanged
  results.push(
    await runDbTest("DB-1: Tolerance ACCEPT -> v1 persisted -> cap tightened -> fresh v2 REPRICE", async () => {
      const rfq = await prisma.rFQ.create({
        data: {
          companyId: compA.id,
          rfqNumber: "RFQ-DB-0001",
          buyerName: "Audit Original",
          buyerCountry: "Germany",
          buyerReference: "REF-ORIG-01",
          rfqDate: new Date("2026-12-20T00:00:00.000Z"),
          destinationPort: "Hamburg",
          orderCurrency: "INR",
          requestedCargoReadyDate: new Date("2027-01-20T00:00:00.000Z"),
          expectedOrderConfirmDate: new Date("2026-12-21T00:00:00.000Z"),
          incoterm: "CFR",
          status: "READY_FOR_EVALUATION",
          lineItems: {
            create: [
              {
                lineNumber: 1,
                productId: prodA.id,
                quantity: "10000.000",
                unit: "PCS",
                buyerOfferedPrice: "112.5000",
                costSelectionMethod: "LATEST",
              },
            ],
          },
          freightDetails: {
            create: {
              responsibility: "EXPORTER_PAID",
              insuranceResponsibility: "EXPORTER",
              expenses: {
                create: [
                  {
                    expenseType: "MAIN_FREIGHT",
                    costBasis: "PER_UNIT",
                    amount: "10.00",
                    currency: "INR",
                    responsibleParty: "EXPORTER",
                  },
                ],
              },
            },
          },
          paymentTerms: {
            create: {
              structureType: "FULL_ADVANCE",
              creditDays: 0,
              triggerEvent: "ORDER_CONFIRMATION",
              milestones: {
                create: [
                  {
                    sequence: 1,
                    description: "100% Advance",
                    percentage: "100.000",
                    daysAfterTrigger: 0,
                    triggerEvent: "ORDER_CONFIRMATION",
                    currency: "INR",
                  },
                ],
              },
            },
          },
        },
      });

      const v1 = await executeAndPersistEvaluation({
        companyId: compA.id,
        userId: userA.id,
        rfqId: rfq.id,
        referenceDateOverride: "2026-12-21",
        idempotencyKey: "db1-v1-key",
      });

      assert.equal(v1.versionNumber, 1);
      assert.equal(v1.result.primaryDecision, "ACCEPT");
      assert.equal(v1.result.pricing.withinApprovedTolerance, true);
      assert.equal(v1.result.pricing.orderConcessionBase, "100.00");

      // Render v1 PDF before mutating anything
      const renderSnapshotPdf = async (evalId: string) => {
        const ev = await prisma.evaluation.findFirstOrThrow({
          where: { id: evalId, companyId: compA.id },
          include: { snapshot: true, reasons: true },
        });
        const snap = ev.snapshot!;
        const calcSnap = snap.calculationsSnapshotJson as unknown as {
          pricing: PricingEngineOutput;
          keyAssumptions: string[];
        };
        const compSnap = snap.companySnapshotJson as unknown as {
          name: string;
          registeredName: string;
          city: string;
          state: string;
          country: string;
          gstin: string | null;
          iec: string | null;
          email: string;
          phone: string;
        };
        const rfqSnap = snap.rfqMetadataSnapshotJson as unknown as {
          rfqNumber: string;
          buyerName: string;
          buyerCountry: string;
          buyerReference: string | null;
          rfqDate: string;
          destinationPort: string | null;
          orderCurrency: "INR" | "USD" | "EUR";
          requestedCargoReadyDate: string;
          incoterm: string | null;
        };
        const scenSnap = snap.scenariosSnapshotJson as unknown as Array<{
          name: string;
          primaryDecision: string;
          totalOrderValueBase: string | null;
          actualMarginPct: string | null;
          feasibleCargoReadyDate: string | null;
          peakCashRequirementBase: string | null;
          fundingGapBase: string | null;
          isFeasible: boolean;
        }>;
        return generateEvaluationPdfBuffer({
          company: compSnap,
          rfq: {
            ...rfqSnap,
            rfqDate: new Date(`${rfqSnap.rfqDate}T00:00:00.000Z`),
            requestedCargoReadyDate: new Date(
              `${rfqSnap.requestedCargoReadyDate}T00:00:00.000Z`
            ),
          },
          evaluation: {
            id: ev.id,
            versionNumber: ev.versionNumber,
            createdAt: ev.createdAt,
            primaryDecision: ev.primaryDecision,
            executiveRecommendation: ev.executiveRecommendation,
            mainBottleneck: ev.mainBottleneck,
            commercialStatus: ev.commercialStatus,
            productionStatus: ev.productionStatus,
            materialStatus: ev.materialStatus,
            deadlineStatus: ev.deadlineStatus,
            workingCapitalStatus: ev.workingCapitalStatus,
            paymentTermsStatus: ev.paymentTermsStatus,
          },
          snapshot: {
            pricing: calcSnap.pricing,
            keyAssumptions: calcSnap.keyAssumptions,
            schedule: snap.timelineSnapshotJson as unknown as ProductionScheduleOutput,
            cashFlow: snap.cashFlowSnapshotJson as unknown as CashFlowOutput,
          },
          reasons: ev.reasons.map((r) => ({
            domain: r.domain,
            severity: r.severity,
            title: r.title,
            explanation: r.explanation,
          })),
          scenarios: scenSnap.map((s) => ({
            ...s,
            feasibleCargoReadyDate: s.feasibleCargoReadyDate
              ? new Date(`${s.feasibleCargoReadyDate}T00:00:00.000Z`)
              : null,
          })),
        });
      };

      const v1PdfHashBefore = sha256(await renderSnapshotPdf(v1.evaluationId));

      // Mutate Company Name, Settings cap (tighten to 99.99), AND RFQ buyer to "Audit Changed", currency & deadline
      await prisma.company.update({
        where: { id: compA.id },
        data: { name: "TestCo Alpha RENAMED" },
      });
      await prisma.companySettings.update({
        where: { companyId: compA.id },
        data: { maxOrderConcessionBase: "99.99" },
      });
      await prisma.rFQ.update({
        where: { id: rfq.id },
        data: {
          buyerName: "Audit Changed",
          requestedCargoReadyDate: new Date("2027-02-15T00:00:00.000Z"),
        },
      });

      // Re-export v1 PDF AFTER mutations -> must remain byte-for-byte identical!
      const v1PdfHashAfter = sha256(await renderSnapshotPdf(v1.evaluationId));
      assert.equal(v1PdfHashAfter, v1PdfHashBefore, "Historical v1 PDF changed after mutating RFQ and company settings!");

      // Verify v1 DB evaluation still says ACCEPT
      const v1Db = await prisma.evaluation.findUniqueOrThrow({ where: { id: v1.evaluationId } });
      assert.equal(v1Db.primaryDecision, "ACCEPT");

      // Deliberate fresh v2 under tightened 99.99 cap -> must REPRICE!
      const v2 = await executeAndPersistEvaluation({
        companyId: compA.id,
        userId: userA.id,
        rfqId: rfq.id,
        referenceDateOverride: "2026-12-21",
        idempotencyKey: "db1-v2-key",
      });
      assert.equal(v2.versionNumber, 2);
      assert.equal(v2.result.primaryDecision, "REPRICE");
      assert.equal(v2.result.pricing.marginOutcome, "FAIL_CONCESSION_CAP");

      // TEST DB-3: Sequential + concurrent idempotency retries & stale revision lock
      const seqRetry = await executeAndPersistEvaluation({
        companyId: compA.id,
        userId: userA.id,
        rfqId: rfq.id,
        referenceDateOverride: "2026-12-21",
        idempotencyKey: "db1-v2-key",
      });
      assert.equal(seqRetry.evaluationId, v2.evaluationId);
      assert.equal(seqRetry.versionNumber, 2);

      const concKey = "db3-conc-key";
      const [c1, c2] = await Promise.all([
        executeAndPersistEvaluation({
          companyId: compA.id,
          userId: userA.id,
          rfqId: rfq.id,
          referenceDateOverride: "2026-12-21",
          idempotencyKey: concKey,
        }),
        executeAndPersistEvaluation({
          companyId: compA.id,
          userId: userA.id,
          rfqId: rfq.id,
          referenceDateOverride: "2026-12-21",
          idempotencyKey: concKey,
        }),
      ]);
      assert.equal(c1.evaluationId, c2.evaluationId);
      assert.equal(c1.versionNumber, 3);

      const latestCount = await prisma.evaluation.count({
        where: { rfqId: rfq.id, isLatest: true },
      });
      assert.equal(latestCount, 1, "Only one evaluation version may be isLatest=true");

      await assert.rejects(
        () =>
          executeAndPersistEvaluation({
            companyId: compA.id,
            userId: userA.id,
            rfqId: rfq.id,
            expectedEditRevision: 999,
          }),
        ConflictError
      );
    })
  );

  // TEST DB-4 & DB-5: Cross-company isolation + Policy floor check + Mixed milestone rejection
  results.push(
    await runDbTest("DB-4 & DB-5: Cross-company ownership isolation & policy floor & milestone validation", async () => {
      const validPayload = {
        buyerName: "Buyer Test",
        buyerCountry: "Germany",
        rfqDate: "2026-12-21",
        orderCurrency: "INR" as const,
        requestedCargoReadyDate: "2027-01-20",
        status: "DRAFT" as const,
        lineItems: [
          {
            productId: prodA.id,
            quantity: 100,
            unit: "PCS",
            costSelectionMethod: "SELECTED_RECORD" as const,
            selectedCostHistoryId: costA.id,
            fixedOrderExpense: 0,
          },
        ],
        materials: [],
        freight: {
          responsibility: "BUYER_PAID" as const,
          insuranceResponsibility: "BUYER" as const,
          confirmedZeroExporterFreight: true,
          expenses: [],
        },
        paymentTerms: {
          structureType: "FULL_ADVANCE" as const,
          creditDays: 0,
          triggerEvent: "ORDER_CONFIRMATION" as const,
          milestones: [
            {
              sequence: 1,
              description: "100% Adv",
              percentage: 100,
              fixedAmount: null,
              expectedDate: null,
              daysAfterTrigger: 0,
              triggerEvent: "ORDER_CONFIRMATION" as const,
              currency: "INR" as const,
            },
          ],
        },
      };

      // Company B cannot link Company A's product
      const parsedB = RfqUpsertSchema.parse(validPayload);
      await assert.rejects(
        () => assertRfqOwnershipAndPolicy(compB.id, parsedB),
        NotFoundError
      );

      // Company A targetMarginOverride < minAcceptableMargin (5% < 18%) must fail cleanly
      const lowTarget = RfqUpsertSchema.parse({
        ...validPayload,
        targetMarginOverride: 0.05,
      });
      await assert.rejects(
        () => assertRfqOwnershipAndPolicy(compA.id, lowTarget),
        AppError
      );

      // Mixed percentage + fixedAmount must be rejected by schema
      assert.throws(() =>
        RfqUpsertSchema.parse({
          ...validPayload,
          paymentTerms: {
            ...validPayload.paymentTerms,
            milestones: [
              { sequence: 1, description: "50%", percentage: 50, fixedAmount: null, triggerEvent: "ORDER_CONFIRMATION", currency: "INR" },
              { sequence: 2, description: "₹1", percentage: null, fixedAmount: 1, triggerEvent: "CARGO_READY", currency: "INR" },
            ],
          },
        })
      );
    })
  );

  // Clean up disposable fixtures
  await cleanupFixtures();

  const passed = results.filter(Boolean).length;
  console.log(`\nDB Summary: ${passed}/${results.length} tests passed.`);
  await prisma.$disconnect();
  if (passed < results.length) process.exit(1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
