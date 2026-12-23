import { PrismaClient, type Currency } from "@prisma/client";
import bcrypt from "bcryptjs";
import { addCalendarDays, toIsoDate } from "../../src/lib/dates/calendar";
import { executeAndPersistEvaluation } from "../../src/modules/decisions/evaluation-service";

const prisma = new PrismaClient();

function utcDay(offsetDays: number): Date {
  const iso = toIsoDate(addCalendarDays(new Date(), offsetDays));
  return new Date(`${iso}T00:00:00.000Z`);
}

async function main() {
  console.log("Seeding Meridia demo dataset (Fictional Sample Data)...");

  const demoEmail = "rajesh.patel@meridianprecision.in";
  const existingUser = await prisma.user.findUnique({
    where: { email: demoEmail },
    select: { companyId: true },
  });

  if (existingUser) {
    console.log("Cleaning existing demo company for clean idempotent re-seed...");
    const cid = existingUser.companyId;
    await prisma.$transaction([
      prisma.scenario.deleteMany({ where: { companyId: cid } }),
      prisma.evaluation.deleteMany({ where: { companyId: cid } }),
      prisma.rFQ.deleteMany({ where: { companyId: cid } }),
      prisma.product.deleteMany({ where: { companyId: cid } }),
      prisma.productionCommitment.deleteMany({ where: { companyId: cid } }),
      prisma.productionResource.deleteMany({ where: { companyId: cid } }),
      prisma.company.delete({ where: { id: cid } }),
    ]);
  }

  const passwordHash = await bcrypt.hash("Meridian@2026", 12);

  // 1. Demo Company & Settings
  const company = await prisma.company.create({
    data: {
      name: "Meridian Precision Components Pvt. Ltd.",
      registeredName: "Meridian Precision Components Private Limited (Fictional Demo)",
      industry: "Investment Castings & CNC Machined Engineering Components",
      address: "Plot G-142, Lodhika GIDC Industrial Estate, Metoda",
      city: "Rajkot",
      state: "Gujarat",
      country: "India",
      gstin: "24AABCM8812K1Z4",
      iec: "AABCM8812K",
      contactPerson: "Rajesh Patel",
      email: demoEmail,
      phone: "+91 281 287 4410",
      baseCurrency: "INR",
      timeZone: "Asia/Kolkata",
      isDemo: true,
    },
  });

  await prisma.companySettings.create({
    data: {
      companyId: company.id,
      defaultTargetMargin: "0.2000",
      minAcceptableMargin: "0.1800",
      marginTolerance: "0.0010",
      maxOrderConcessionBase: null,
      availableWorkingCapital: "1500000.00",
      committedWorkingCapital: "300000.00",
      defaultEfficiencyPct: "85.00",
      dailyWorkingHours: "8.00",
      workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
      holidays: ["2026-01-26", "2026-08-15", "2026-10-02"],
      defaultProductionBufferDays: 2,
      defaultMaterialLeadDays: 7,
      defaultQaDurationDays: 2,
      defaultPackagingDurationDays: 1,
      costStalenessDays: 90,
      fxStalenessDays: 30,
      defaultFreightResponsibility: "BUYER_PAID",
      planningHorizonDays: 180,
    },
  });

  const adminUser = await prisma.user.create({
    data: {
      companyId: company.id,
      email: demoEmail,
      name: "Rajesh Patel (Demo Admin)",
      passwordHash,
      role: "ADMIN",
    },
  });

  // 2. Exchange Rates
  await prisma.exchangeRate.createMany({
    data: [
      {
        companyId: company.id,
        sourceCurrency: "USD",
        targetCurrency: "INR",
        rate: "85.000000",
        effectiveDate: utcDay(-2),
        sourceNote: "RBI Reference Rate (Demo)",
      },
      {
        companyId: company.id,
        sourceCurrency: "EUR",
        targetCurrency: "INR",
        rate: "91.500000",
        effectiveDate: utcDay(-2),
        sourceNote: "ECB/RBI Cross Rate (Demo)",
      },
      {
        companyId: company.id,
        sourceCurrency: "USD",
        targetCurrency: "INR",
        rate: "84.400000",
        effectiveDate: utcDay(-35),
        sourceNote: "Prior month reference",
      },
    ],
  });

  // 3. Production Resources (9 resources)
  const resourceSpecs = [
    { code: "CAST-01", name: "Investment Casting Line A (Wax + Shell + Pour)", type: "CASTING_LINE", machines: 1, hrs: "8.00", shifts: 2, eff: "85.00" },
    { code: "CAST-02", name: "Sand & Gravity Die Casting Bay", type: "CASTING_LINE", machines: 2, hrs: "8.00", shifts: 1, eff: "82.00" },
    { code: "CNC-01", name: "CNC Turning Cell (4x Haas ST-20)", type: "CNC_MACHINE", machines: 4, hrs: "8.00", shifts: 2, eff: "88.00" },
    { code: "CNC-02", name: "VMC 5-Axis Precision Center", type: "CNC_MACHINE", machines: 2, hrs: "8.00", shifts: 1, eff: "85.00" },
    { code: "CNC-03", name: "Heavy Bore CNC Lathe", type: "CNC_MACHINE", machines: 1, hrs: "8.00", shifts: 1, eff: "80.00" },
    { code: "HT-01", name: "Vacuum Heat Treatment & Annealing Furnace", type: "HEAT_TREATMENT", machines: 1, hrs: "10.00", shifts: 1, eff: "90.00" },
    { code: "FIN-01", name: "Surface Grinding & Passivation Line", type: "FINISHING_LINE", machines: 2, hrs: "8.00", shifts: 1, eff: "85.00" },
    { code: "FIN-02", name: "Shot Blasting & Zinc Plating Unit", type: "FINISHING_LINE", machines: 1, hrs: "8.00", shifts: 1, eff: "85.00" },
    { code: "QA-01", name: "CMM & Ultrasonic Inspection Lab", type: "INSPECTION", machines: 1, hrs: "8.00", shifts: 1, eff: "90.00" },
  ] as const;

  const resourcesByCode = new Map<string, string>();
  for (const r of resourceSpecs) {
    const created = await prisma.productionResource.create({
      data: {
        companyId: company.id,
        code: r.code,
        name: r.name,
        resourceType: r.type,
        machineCount: r.machines,
        workingHoursPerDay: r.hrs,
        shifts: r.shifts,
        efficiencyPct: r.eff,
        plannedDowntimeHoursPerDay: "0.25",
      },
    });
    resourcesByCode.set(r.code, created.id);
  }

  // 4. Existing Confirmed Production Commitments (creates realistic shop-floor load!)
  await prisma.productionCommitment.createMany({
    data: [
      {
        companyId: company.id,
        resourceId: resourcesByCode.get("CNC-02")!,
        title: "Confirmed OEM Order — Bosch Rexroth Pump Housings",
        referenceCode: "SO-2026-412",
        startDate: utcDay(0),
        endDate: utcDay(14),
        committedHoursTotal: "150.00",
        committedHoursPerDay: "12.50",
        status: "CONFIRMED",
      },
      {
        companyId: company.id,
        resourceId: resourcesByCode.get("CNC-03")!,
        title: "Confirmed Domestic Tractor Axle Flanges",
        referenceCode: "SO-2026-419",
        startDate: utcDay(1),
        endDate: utcDay(18),
        committedHoursTotal: "95.00",
        committedHoursPerDay: "6.00",
        status: "CONFIRMED",
      },
      {
        companyId: company.id,
        resourceId: resourcesByCode.get("CAST-01")!,
        title: "Confirmed Valve Body Pouring Lot #89",
        referenceCode: "SO-2026-425",
        startDate: utcDay(0),
        endDate: utcDay(10),
        committedHoursTotal: "100.00",
        committedHoursPerDay: "11.00",
        status: "CONFIRMED",
      },
      {
        companyId: company.id,
        resourceId: resourcesByCode.get("CNC-01")!,
        title: "Confirmed UK Hydraulic Fittings Lot",
        referenceCode: "SO-2026-430",
        startDate: utcDay(2),
        endDate: utcDay(12),
        committedHoursTotal: "210.00",
        committedHoursPerDay: "24.00",
        status: "CONFIRMED",
      },
    ],
  });

  // 5. Products (18 products) + Historical Costs (65+ records)
  const productSpecs = [
    { sku: "MPC-IMP-101", name: "SS316 Centrifugal Pump Impeller 120mm", cat: "Investment Castings", mat: "SS316 (CF8M)", unit: "PCS", batch: 400, scrap: 2.5, ops: [["CAST-01", "Investment Casting", 6, 120], ["CNC-01", "CNC Finish Turning", 10, 60]], baseCost: 680 },
    { sku: "MPC-VLV-102", name: "Duplex Steel Ball Valve Body DN50", cat: "Valve Components", mat: "Duplex F51", unit: "PCS", batch: 300, scrap: 3.0, ops: [["CAST-01", "Shell Casting", 8, 150], ["CNC-02", "5-Axis Seat Machining", 16, 90]], baseCost: 1180 },
    { sku: "MPC-FLG-103", name: "Forged Carbon Steel Weld-Neck Flange 4in", cat: "Flanges & Fittings", mat: "ASTM A105", unit: "PCS", batch: 800, scrap: 1.5, ops: [["CNC-01", "CNC Turning & Drilling", 7, 45]], baseCost: 420 },
    { sku: "MPC-SHF-104", name: "Precision Automotive Drive Shaft 42CrMo4", cat: "Automotive Shafts", mat: "42CrMo4 Alloy Steel", unit: "PCS", batch: 500, scrap: 2.0, ops: [["CNC-01", "CNC Rough & Finish Turn", 9, 60], ["HT-01", "Induction Heat Treat", 4, 90], ["FIN-01", "Cylindrical Grinding", 5, 40]], baseCost: 890 },
    { sku: "MPC-MAN-105", name: "5-Axis Hydraulic Manifold Block", cat: "Hydraulic Systems", mat: "EN19 Alloy Steel", unit: "PCS", batch: 150, scrap: 2.0, ops: [["CNC-02", "5-Axis Deep Pocket Milling", 32, 120]], baseCost: 2450 },
    { sku: "MPC-CPL-106", name: "High-Pressure Hydraulic Coupling M24", cat: "Fluid Connectors", mat: "SS304 Bar", unit: "PCS", batch: 1500, scrap: 1.5, ops: [["CNC-01", "Multi-Spindle Turning", 3.5, 45], ["FIN-02", "Passivation", 1.2, 30]], baseCost: 195 },
    { sku: "MPC-HSG-107", name: "Cast Iron Gear Reducer Housing", cat: "Industrial Machinery", mat: "SG Iron GGG50", unit: "PCS", batch: 200, scrap: 3.5, ops: [["CAST-02", "Sand Casting", 12, 180], ["CNC-03", "Heavy Boring", 22, 110]], baseCost: 1920 },
    { sku: "MPC-BKT-108", name: "Turbine Mounting Bracket SS316L", cat: "Precision Castings", mat: "SS316L", unit: "PCS", batch: 350, scrap: 2.0, ops: [["CAST-01", "Investment Casting", 7, 120], ["FIN-01", "Surface Grinding", 6, 45]], baseCost: 760 },
    { sku: "MPC-PIN-109", name: "Hardened Excavator Pivot Pin 60mm", cat: "Earthmoving Parts", mat: "EN24 Steel", unit: "PCS", batch: 600, scrap: 1.5, ops: [["CNC-01", "CNC Turning", 8, 50], ["HT-01", "Vacuum Hardening", 3, 60]], baseCost: 540 },
    { sku: "MPC-NOZ-110", name: "Food-Grade Spray Nozzle Assembly", cat: "Process Equipment", mat: "SS316L", unit: "PCS", batch: 1000, scrap: 1.0, ops: [["CNC-01", "Precision Micro-Turning", 5, 60], ["FIN-01", "Mirror Polishing", 3, 30]], baseCost: 310 },
    { sku: "MPC-HUB-111", name: "Agricultural PTO Splined Hub", cat: "Agri-Machinery", mat: "C45 Carbon Steel", unit: "PCS", batch: 700, scrap: 2.0, ops: [["CNC-01", "CNC Turning", 6.5, 45], ["FIN-02", "Zinc Plating", 2, 30]], baseCost: 465 },
    { sku: "MPC-PST-112", name: "Hydraulic Cylinder Piston Head", cat: "Hydraulic Systems", mat: "40Cr4 Steel", unit: "PCS", batch: 450, scrap: 2.0, ops: [["CNC-01", "CNC Groove Turning", 11, 60]], baseCost: 615 },
    { sku: "MPC-VLV-113", name: "Cryogenic Check Valve Bonnet", cat: "Valve Components", mat: "SS304L", unit: "PCS", batch: 250, scrap: 2.5, ops: [["CAST-01", "Investment Casting", 9, 140], ["CNC-02", "5-Axis Flange Milling", 14, 75]], baseCost: 1340 },
    { sku: "MPC-RNG-114", name: "Large Slewing Bearing Spacer Ring", cat: "Wind & Energy", mat: "42CrMo4", unit: "PCS", batch: 120, scrap: 2.0, ops: [["CNC-03", "Heavy Bore Turning", 28, 120]], baseCost: 3150 },
    { sku: "MPC-ADP-115", name: "Pneumatic Brass Quick-Release Adapter", cat: "Fluid Connectors", mat: "Forged Brass C377", unit: "PCS", batch: 2000, scrap: 1.0, ops: [["CNC-01", "High-Speed CNC", 2.5, 30]], baseCost: 145 },
    { sku: "MPC-CLR-116", name: "Stainless Shaft Collar Heavy Duty", cat: "Power Transmission", mat: "SS304", unit: "PCS", batch: 1200, scrap: 1.5, ops: [["CNC-01", "CNC Turning", 4, 35]], baseCost: 230 },
    { sku: "MPC-ARM-117", name: "Robotic End-Effector Actuator Arm", cat: "Automation Parts", mat: "Al 7075-T6", unit: "PCS", batch: 180, scrap: 2.0, ops: [["CNC-02", "5-Axis Milling", 24, 90]], baseCost: 1780 },
    // Product 18 intentionally has NO historical costs & NO default components for CASE 5 (NEED INPUT)!
    { sku: "MPC-NEW-118", name: "Custom Inconel 718 Exhaust Diffuser (New Prototype)", cat: "Specialty Alloys", mat: "Inconel 718", unit: "PCS", batch: 100, scrap: 4.0, ops: [["CNC-02", "5-Axis Milling", 35, 150]], baseCost: 0 },
  ] as const;

  const productsBySku = new Map<string, string>();

  for (const ps of productSpecs) {
    const firstOpRes = resourcesByCode.get(ps.ops[0][0])!;
    const hasCost = ps.baseCost > 0;
    const prod = await prisma.product.create({
      data: {
        companyId: company.id,
        sku: ps.sku,
        name: ps.name,
        category: ps.cat,
        materialType: ps.mat,
        unit: ps.unit,
        typicalBatchSize: ps.batch,
        standardScrapPct: ps.scrap.toFixed(2),
        defaultResourceId: firstOpRes,
        cycleTimeMinutes: String(ps.ops[0][2]),
        setupTimeMinutes: String(ps.ops[0][3]),
        defaultQaDays: 2,
        defaultPackagingDays: 1,
        operations: {
          create: ps.ops.map((op, idx) => ({
            sequence: idx + 1,
            operationName: op[1],
            resourceId: resourcesByCode.get(op[0])!,
            cycleTimeMinutes: String(op[2]),
            setupTimeMinutes: String(op[3]),
          })),
        },
        ...(hasCost
          ? {
              costComponents: {
                create: [
                  { category: "RAW_MATERIAL", costBasis: "PER_UNIT", amount: (ps.baseCost * 0.48).toFixed(4), currency: "INR", isCashOutflow: true },
                  { category: "DIRECT_LABOUR", costBasis: "PER_UNIT", amount: (ps.baseCost * 0.16).toFixed(4), currency: "INR", isCashOutflow: true },
                  { category: "MACHINE_OPERATION", costBasis: "PER_UNIT", amount: (ps.baseCost * 0.18).toFixed(4), currency: "INR", isCashOutflow: true },
                  { category: "ELECTRICITY", costBasis: "PER_UNIT", amount: (ps.baseCost * 0.05).toFixed(4), currency: "INR", isCashOutflow: true },
                  { category: "QUALITY_ASSURANCE", costBasis: "PER_UNIT", amount: (ps.baseCost * 0.03).toFixed(4), currency: "INR", isCashOutflow: true },
                  { category: "PACKAGING", costBasis: "PER_UNIT", amount: (ps.baseCost * 0.03).toFixed(4), currency: "INR", isCashOutflow: true },
                  { category: "OVERHEAD", costBasis: "PER_UNIT", amount: (ps.baseCost * 0.07).toFixed(4), currency: "INR", isCashOutflow: false },
                ],
              },
            }
          : {}),
      },
    });
    productsBySku.set(ps.sku, prod.id);

    // Create 4 historical batch cost records per costed product (17 * 4 = 68 records!)
    if (hasCost) {
      const ages = [14, 48, 82, 130];
      const factors = [1.0, 0.97, 0.95, 0.92];
      for (let i = 0; i < ages.length; i++) {
        const unitCost = Math.round(ps.baseCost * factors[i]! * 100) / 100;
        await prisma.productCostHistory.create({
          data: {
            companyId: company.id,
            productId: prod.id,
            effectiveDate: utcDay(-ages[i]!),
            batchQuantity: ps.batch,
            currency: "INR",
            unitCost: unitCost.toFixed(4),
            totalBatchCost: (unitCost * ps.batch).toFixed(2),
            costSource: i === 0 ? "ACTUAL_BATCH" : "COSTING_SHEET",
            notes: `Batch costing record #${4 - i} (${ps.sku})`,
            components: {
              create: [
                { category: "RAW_MATERIAL", costBasis: "PER_UNIT", amount: (unitCost * 0.48).toFixed(4), currency: "INR", isCashOutflow: true },
                { category: "DIRECT_LABOUR", costBasis: "PER_UNIT", amount: (unitCost * 0.16).toFixed(4), currency: "INR", isCashOutflow: true },
                { category: "MACHINE_OPERATION", costBasis: "PER_UNIT", amount: (unitCost * 0.18).toFixed(4), currency: "INR", isCashOutflow: true },
                { category: "ELECTRICITY", costBasis: "PER_UNIT", amount: (unitCost * 0.05).toFixed(4), currency: "INR", isCashOutflow: true },
                { category: "QUALITY_ASSURANCE", costBasis: "PER_UNIT", amount: (unitCost * 0.03).toFixed(4), currency: "INR", isCashOutflow: true },
                { category: "PACKAGING", costBasis: "PER_UNIT", amount: (unitCost * 0.03).toFixed(4), currency: "INR", isCashOutflow: true },
                { category: "OVERHEAD", costBasis: "PER_UNIT", amount: (unitCost * 0.07).toFixed(4), currency: "INR", isCashOutflow: false },
              ],
            },
          },
        });
      }
    }
  }

  // Helper to create RFQ + run evaluation engine
  let rfqCounter = 1;
  async function createAndMaybeEvaluateRfq(opts: {
    buyerName: string;
    buyerCountry: string;
    buyerReference: string;
    rfqOffsetDays: number;
    cargoOffsetDays: number;
    currency: Currency;
    incoterm: string;
    destinationPort: string;
    freightResp: "BUYER_PAID" | "EXPORTER_PAID" | "SPLIT";
    freightAmountInr?: number;
    advancePct: number;
    creditDays: number;
    lines: Array<{ sku: string; qty: number; offerOrder: number | null; fixedInr?: number }>;
    materials?: Array<{
      name: string;
      req: number;
      avail: number;
      leadDays: number;
      costInr?: number;
      term?: "ADVANCE_ON_ORDER" | "ON_ARRIVAL" | "NET_30" | "SPLIT_50_50";
    }>;
    evaluate?: boolean;
    wcOverride?: string;
    notes?: string;
  }) {
    const num = `RFQ-2026-${String(rfqCounter++).padStart(4, "0")}`;
    const balPct = 100 - opts.advancePct;

    const rfq = await prisma.rFQ.create({
      data: {
        companyId: company.id,
        rfqNumber: num,
        buyerName: opts.buyerName,
        buyerCountry: opts.buyerCountry,
        buyerReference: opts.buyerReference,
        rfqDate: utcDay(opts.rfqOffsetDays),
        destinationPort: opts.destinationPort,
        orderCurrency: opts.currency,
        requestedCargoReadyDate: utcDay(opts.cargoOffsetDays),
        expectedOrderConfirmDate: utcDay(0),
        incoterm: opts.incoterm,
        namedPlace: opts.freightResp === "BUYER_PAID" ? "Mundra Port" : opts.destinationPort,
        availableWorkingCapitalOverride: opts.wcOverride ?? null,
        notes: opts.notes ?? null,
        status: opts.evaluate === false ? "DRAFT" : "READY_FOR_EVALUATION",
        lineItems: {
          create: opts.lines.map((l, idx) => ({
            lineNumber: idx + 1,
            productId: productsBySku.get(l.sku)!,
            quantity: l.qty.toFixed(3),
            unit: "PCS",
            buyerOfferedPrice: l.offerOrder !== null ? l.offerOrder.toFixed(4) : null,
            costSelectionMethod: "LATEST",
            fixedOrderExpense: (l.fixedInr ?? 0).toFixed(2),
          })),
        },
        freightDetails: {
          create: {
            responsibility: opts.freightResp,
            incotermReference: opts.incoterm,
            namedLocation: opts.destinationPort,
            insuranceResponsibility: opts.freightResp === "EXPORTER_PAID" ? "EXPORTER" : "BUYER",
            confirmedZeroExporterFreight: opts.freightResp === "BUYER_PAID",
            expenses:
              opts.freightAmountInr && opts.freightAmountInr > 0
                ? {
                    create: [
                      {
                        expenseType: opts.freightResp === "EXPORTER_PAID" ? "MAIN_FREIGHT" : "INLAND_TRANSPORT",
                        costBasis: "FIXED_ORDER",
                        amount: opts.freightAmountInr.toFixed(2),
                        currency: "INR",
                        responsibleParty: opts.freightResp === "BUYER_PAID" ? "BUYER" : "EXPORTER",
                      },
                    ],
                  }
                : undefined,
          },
        },
        paymentTerms: {
          create: {
            structureType: opts.advancePct === 100 ? "FULL_ADVANCE" : opts.advancePct === 0 ? "CREDIT_PERIOD" : "PARTIAL_ADVANCE",
            creditDays: opts.creditDays,
            triggerEvent: "CARGO_READY",
            milestones: {
              create:
                opts.advancePct === 100
                  ? [
                      {
                        sequence: 1,
                        description: "100% Advance on Order Confirmation",
                        percentage: "100.000",
                        daysAfterTrigger: 0,
                        triggerEvent: "ORDER_CONFIRMATION",
                        currency: opts.currency,
                      },
                    ]
                  : opts.advancePct === 0
                  ? [
                      {
                        sequence: 1,
                        description: `100% Net ${opts.creditDays} Days from Cargo Ready`,
                        percentage: "100.000",
                        daysAfterTrigger: opts.creditDays,
                        triggerEvent: "CARGO_READY",
                        currency: opts.currency,
                      },
                    ]
                  : [
                      {
                        sequence: 1,
                        description: `${opts.advancePct}% Advance on Order Confirmation`,
                        percentage: opts.advancePct.toFixed(3),
                        daysAfterTrigger: 0,
                        triggerEvent: "ORDER_CONFIRMATION",
                        currency: opts.currency,
                      },
                      {
                        sequence: 2,
                        description: `${balPct}% Balance Net ${opts.creditDays}d from Cargo Ready`,
                        percentage: balPct.toFixed(3),
                        daysAfterTrigger: opts.creditDays,
                        triggerEvent: "CARGO_READY",
                        currency: opts.currency,
                      },
                    ],
            },
          },
        },
      },
      include: {
        lineItems: { orderBy: { lineNumber: "asc" } },
      },
    });

    if (opts.materials && opts.materials.length > 0) {
      await prisma.materialRequirement.createMany({
        data: opts.materials.map((m) => ({
          rfqId: rfq.id,
          rfqLineItemId: opts.lines.length === 1 ? (rfq.lineItems[0]?.id ?? null) : null,
          coversCostComponentCategory: m.costInr ? "RAW_MATERIAL" : null,
          materialName: m.name,
          requiredQuantity: m.req.toFixed(3),
          availableQuantity: m.avail.toFixed(3),
          unit: "KG",
          procurementLeadDays: m.leadDays,
          totalCost: m.costInr ? m.costInr.toFixed(2) : null,
          currency: "INR",
          supplierPaymentTerm: m.term ?? "ADVANCE_ON_ORDER",
        })),
      });
    }

    if (opts.evaluate !== false) {
      const res = await executeAndPersistEvaluation({
        companyId: company.id,
        userId: adminUser.id,
        rfqId: rfq.id,
        referenceDateOverride: toIsoDate(new Date()),
      });
      console.log(`  -> ${num} (${opts.buyerName}): ${res.result.primaryDecision}`);
    }
    return rfq;
  }

  // === MANDATORY 8 DEMONSTRATION CASES ===

  // CASE 1: PROFITABLE AND FEASIBLE ORDER -> ACCEPT
  await createAndMaybeEvaluateRfq({
    buyerName: "Müller Industrietechnik GmbH",
    buyerCountry: "Germany",
    buyerReference: "CASE-1-ACCEPT",
    rfqOffsetDays: -3,
    cargoOffsetDays: 28,
    currency: "EUR",
    incoterm: "FOB",
    destinationPort: "Hamburg Port",
    freightResp: "BUYER_PAID",
    advancePct: 40,
    creditDays: 30,
    lines: [{ sku: "MPC-FLG-103", qty: 800, offerOrder: 6.2 }], // ~₹567 vs cost ₹420 -> ~26% margin
    materials: [{ name: "ASTM A105 Forged Billet", req: 1200, avail: 1200, leadDays: 0 }],
    notes: "Case 1 Demonstration: Profitable margin, sufficient capacity, material in stock, healthy liquidity.",
  });

  // CASE 2: INSUFFICIENT SELLING PRICE -> REPRICE
  await createAndMaybeEvaluateRfq({
    buyerName: "Apex Fluid Controls LLC",
    buyerCountry: "United States",
    buyerReference: "CASE-2-REPRICE",
    rfqOffsetDays: -4,
    cargoOffsetDays: 32,
    currency: "USD",
    incoterm: "CIF",
    destinationPort: "Houston Port",
    freightResp: "EXPORTER_PAID",
    freightAmountInr: 45000,
    advancePct: 35,
    creditDays: 30,
    lines: [{ sku: "MPC-CPL-106", qty: 1500, offerOrder: 2.9 }], // ₹246.5 vs cost+freight ₹225 -> ~8.7% margin < 20%
    materials: [{ name: "SS304 Bright Bar", req: 450, avail: 450, leadDays: 0 }],
    notes: "Case 2 Demonstration: CIF freight reduces margin below 20% target; requires repricing.",
  });

  // CASE 3: PRODUCTION CAPACITY SHORTAGE -> CHANGE_DATE
  await createAndMaybeEvaluateRfq({
    buyerName: "Nordic Marine Hydraulics AS",
    buyerCountry: "Netherlands",
    buyerReference: "CASE-3-CHANGE-DATE",
    rfqOffsetDays: -2,
    cargoOffsetDays: 12, // Tight deadline while CNC-02 has 150h booked!
    currency: "EUR",
    incoterm: "FOB",
    destinationPort: "Rotterdam",
    freightResp: "BUYER_PAID",
    advancePct: 40,
    creditDays: 30,
    lines: [{ sku: "MPC-MAN-105", qty: 180, offerOrder: 36.0 }], // High margin, but CNC-02 busy!
    materials: [{ name: "EN19 Forged Block", req: 900, avail: 900, leadDays: 0 }],
    notes: "Case 3 Demonstration: High-margin hydraulic manifold order blocked by 5-axis CNC commitments.",
  });

  // CASE 4: INSUFFICIENT WORKING CAPITAL -> CHANGE_TERMS
  await createAndMaybeEvaluateRfq({
    buyerName: "Al-Futtaim Industrial Supplies",
    buyerCountry: "UAE",
    buyerReference: "CASE-4-CHANGE-TERMS",
    rfqOffsetDays: -5,
    cargoOffsetDays: 55, // Ample shop-floor window so capacity & deadline PASS
    currency: "USD",
    incoterm: "FOB",
    destinationPort: "Jebel Ali",
    freightResp: "BUYER_PAID",
    advancePct: 0, // 100% Net 60 credit creates large cash deficit!
    creditDays: 60,
    lines: [{ sku: "MPC-SHF-104", qty: 900, offerOrder: 14.5 }],
    materials: [{ name: "42CrMo4 Alloy Steel Bar", req: 1800, avail: 0, leadDays: 5, costInr: 1320000, term: "ADVANCE_ON_ORDER" }],
    notes: "Case 4 Demonstration: 0% advance + Net 60 credit exceeds available uncommitted working capital.",
  });

  // CASE 5: MISSING MATERIAL OR COST INFORMATION -> NEED_INPUT
  await createAndMaybeEvaluateRfq({
    buyerName: "Kansai Precision Robotics KK",
    buyerCountry: "Japan",
    buyerReference: "CASE-5-NEED-INPUT",
    rfqOffsetDays: -1,
    cargoOffsetDays: 35,
    currency: "USD",
    incoterm: "FOB",
    destinationPort: "Osaka Port",
    freightResp: "BUYER_PAID",
    advancePct: 30,
    creditDays: 30,
    lines: [{ sku: "MPC-NEW-118", qty: 100, offerOrder: null }], // No cost history AND no buyer offer!
    materials: [{ name: "Inconel 718 Billet", req: 300, avail: 0, leadDays: 0 }], // Missing arrival date!
    notes: "Case 5 Demonstration: Missing Inconel cost record, missing material lead time, and missing buyer offer.",
  });

  // CASE 6: PROFITABLE BUT CASH-FLOW NEGATIVE -> CHANGE_TERMS (with healthy margin!)
  await createAndMaybeEvaluateRfq({
    buyerName: "Thames Valley Process Engineering",
    buyerCountry: "United Kingdom",
    buyerReference: "CASE-6-PROFIT-CF-NEG",
    rfqOffsetDays: -6,
    cargoOffsetDays: 60, // Ample schedule window so deadline PASSES
    currency: "EUR",
    incoterm: "CIF",
    destinationPort: "Felixstowe",
    freightResp: "EXPORTER_PAID",
    freightAmountInr: 65000,
    advancePct: 5,
    creditDays: 75,
    lines: [{ sku: "MPC-VLV-102", qty: 750, offerOrder: 18.5 }], // Strong margin, large material outlay > ₹12L WC!
    materials: [{ name: "Duplex F51 Bar Stock", req: 1600, avail: 200, leadDays: 6, costInr: 1290000, term: "ADVANCE_ON_ORDER" }],
    notes: "Case 6 Demonstration: Commercially profitable (~26% margin) yet creates working capital deficit due to 5% advance & supplier upfront cash.",
  });

  // CASE 7: MULTIPLE SIMULTANEOUS CONSTRAINTS -> Primary + Secondary + Combined Scenario D
  await createAndMaybeEvaluateRfq({
    buyerName: "Bavaria Heavy Drives GmbH",
    buyerCountry: "Germany",
    buyerReference: "CASE-7-MULTI-CONSTRAINT",
    rfqOffsetDays: -4,
    cargoOffsetDays: 14, // Too tight for CNC-03 commitments -> CHANGE_DATE
    currency: "EUR",
    incoterm: "CIF",
    destinationPort: "Bremen",
    freightResp: "EXPORTER_PAID",
    freightAmountInr: 95000,
    advancePct: 0, // Cash deficit -> CHANGE_TERMS
    creditDays: 60,
    lines: [{ sku: "MPC-RNG-114", qty: 450, offerOrder: 36.5 }], // Below 20% target margin -> REPRICE
    materials: [{ name: "42CrMo4 Forged Rings", req: 3500, avail: 0, leadDays: 10, costInr: 850000, term: "ADVANCE_ON_ORDER" }],
    notes: "Case 7 Demonstration: Fails deadline, working capital, and commercial margin simultaneously.",
  });

  // CASE 8: MULTI-PRODUCT ORDER -> Aggregate Pricing & Shared Resource Scheduling
  await createAndMaybeEvaluateRfq({
    buyerName: "Pacific Flow Systems Pty Ltd",
    buyerCountry: "Australia",
    buyerReference: "CASE-8-MULTI-PRODUCT",
    rfqOffsetDays: -7,
    cargoOffsetDays: 38,
    currency: "USD",
    incoterm: "FOB",
    destinationPort: "Sydney",
    freightResp: "BUYER_PAID",
    advancePct: 40,
    creditDays: 30,
    lines: [
      { sku: "MPC-IMP-101", qty: 300, offerOrder: 10.5 },
      { sku: "MPC-NOZ-110", qty: 600, offerOrder: 4.9 },
      { sku: "MPC-CLR-116", qty: 800, offerOrder: 3.7 },
    ],
    materials: [{ name: "SS316/SS304 Mixed Lot", req: 1400, avail: 1400, leadDays: 0 }],
    notes: "Case 8 Demonstration: 3-line multi-product export order with aggregate revenue/cost margin and shared CNC-01 capacity.",
  });

  // === ADDITIONAL REALISTIC PORTFOLIO RFQs (Total ~28 RFQs) ===
  const extraSpecs = [
    { buyer: "Rheinland Armaturen GmbH", country: "Germany", cur: "EUR" as const, sku: "MPC-VLV-113", qty: 240, offer: 21.0, cargo: 35, adv: 35, freight: "BUYER_PAID" as const, offset: -12 },
    { buyer: "Gulf Petrochem Valves FZE", country: "UAE", cur: "USD" as const, sku: "MPC-VLV-102", qty: 320, offer: 17.5, cargo: 26, adv: 30, freight: "BUYER_PAID" as const, offset: -15 },
    { buyer: "Midwest AgTech Corp", country: "United States", cur: "USD" as const, sku: "MPC-HUB-111", qty: 900, offer: 7.4, cargo: 30, adv: 40, freight: "BUYER_PAID" as const, offset: -18 },
    { buyer: "Milano Meccanica S.r.l.", country: "Italy", cur: "EUR" as const, sku: "MPC-PST-112", qty: 500, offer: 7.6, cargo: 29, adv: 30, freight: "EXPORTER_PAID" as const, offset: -20 },
    { buyer: "Singapore Marine Engineering", country: "Singapore", cur: "USD" as const, sku: "MPC-BKT-108", qty: 400, offer: 11.8, cargo: 32, adv: 50, freight: "BUYER_PAID" as const, offset: -24 },
    { buyer: "Ontario Earthmoving Inc.", country: "Canada", cur: "USD" as const, sku: "MPC-PIN-109", qty: 750, offer: 8.6, cargo: 34, adv: 30, freight: "BUYER_PAID" as const, offset: -28 },
    { buyer: "Scandia Wind Components AB", country: "Sweden", cur: "EUR" as const, sku: "MPC-HSG-107", qty: 180, offer: 27.5, cargo: 15, adv: 40, freight: "BUYER_PAID" as const, offset: -32 },
    { buyer: "Lyon Automation SAS", country: "France", cur: "EUR" as const, sku: "MPC-ARM-117", qty: 150, offer: 26.0, cargo: 36, adv: 40, freight: "BUYER_PAID" as const, offset: -35 },
    { buyer: "Texas Fluid Power LLC", country: "United States", cur: "USD" as const, sku: "MPC-ADP-115", qty: 2000, offer: 2.35, cargo: 25, adv: 50, freight: "BUYER_PAID" as const, offset: -40 },
    { buyer: "Rotterdam Process Piping BV", country: "Netherlands", cur: "EUR" as const, sku: "MPC-FLG-103", qty: 1000, offer: 5.5, cargo: 28, adv: 30, freight: "EXPORTER_PAID" as const, offset: -45 },
    { buyer: "Rheinland Armaturen GmbH", country: "Germany", cur: "EUR" as const, sku: "MPC-IMP-101", qty: 450, offer: 9.8, cargo: 33, adv: 35, freight: "BUYER_PAID" as const, offset: -50 },
    { buyer: "Apex Fluid Controls LLC", country: "United States", cur: "USD" as const, sku: "MPC-NOZ-110", qty: 1200, offer: 4.1, cargo: 30, adv: 25, freight: "BUYER_PAID" as const, offset: -55 },
    { buyer: "Al-Futtaim Industrial Supplies", country: "UAE", cur: "USD" as const, sku: "MPC-CLR-116", qty: 1500, offer: 3.6, cargo: 27, adv: 40, freight: "BUYER_PAID" as const, offset: -60 },
    { buyer: "Midwest AgTech Corp", country: "United States", cur: "USD" as const, sku: "MPC-PIN-109", qty: 600, offer: 7.2, cargo: 22, adv: 20, freight: "EXPORTER_PAID" as const, offset: -64 },
    { buyer: "Thames Valley Process Engineering", country: "United Kingdom", cur: "EUR" as const, sku: "MPC-VLV-113", qty: 300, offer: 19.5, cargo: 30, adv: 35, freight: "BUYER_PAID" as const, offset: -70 },
    { buyer: "Singapore Marine Engineering", country: "Singapore", cur: "USD" as const, sku: "MPC-SHF-104", qty: 400, offer: 13.8, cargo: 32, adv: 45, freight: "BUYER_PAID" as const, offset: -75 },
    { buyer: "Milano Meccanica S.r.l.", country: "Italy", cur: "EUR" as const, sku: "MPC-ADP-115", qty: 1800, offer: 2.1, cargo: 25, adv: 30, freight: "BUYER_PAID" as const, offset: -80 },
    { buyer: "Pacific Flow Systems Pty Ltd", country: "Australia", cur: "USD" as const, sku: "MPC-CPL-106", qty: 1200, offer: 3.1, cargo: 29, adv: 40, freight: "BUYER_PAID" as const, offset: -85 },
  ];

  for (let i = 0; i < extraSpecs.length; i++) {
    const ex = extraSpecs[i]!;
    await createAndMaybeEvaluateRfq({
      buyerName: ex.buyer,
      buyerCountry: ex.country,
      buyerReference: `EXP-REF-${200 + i}`,
      rfqOffsetDays: ex.offset,
      cargoOffsetDays: ex.cargo,
      currency: ex.cur,
      incoterm: ex.freight === "BUYER_PAID" ? "FOB" : "CIF",
      destinationPort: ex.country,
      freightResp: ex.freight,
      freightAmountInr: ex.freight === "EXPORTER_PAID" ? 55000 : 0,
      advancePct: ex.adv,
      creditDays: 30,
      lines: [{ sku: ex.sku, qty: ex.qty, offerOrder: ex.offer }],
      evaluate: true,
    });
  }

  // Plus 2 Draft RFQs awaiting evaluation
  await createAndMaybeEvaluateRfq({
    buyerName: "Ontario Earthmoving Inc.",
    buyerCountry: "Canada",
    buyerReference: "CA-DRAFT-01",
    rfqOffsetDays: 0,
    cargoOffsetDays: 30,
    currency: "USD",
    incoterm: "FOB",
    destinationPort: "Montreal",
    freightResp: "BUYER_PAID",
    advancePct: 30,
    creditDays: 30,
    lines: [{ sku: "MPC-PIN-109", qty: 500, offerOrder: 8.2 }],
    evaluate: false,
    notes: "Draft RFQ awaiting final buyer drawing confirmation.",
  });

  await createAndMaybeEvaluateRfq({
    buyerName: "Nordic Marine Hydraulics AS",
    buyerCountry: "Netherlands",
    buyerReference: "NL-DRAFT-02",
    rfqOffsetDays: 0,
    cargoOffsetDays: 40,
    currency: "EUR",
    incoterm: "FOB",
    destinationPort: "Rotterdam",
    freightResp: "BUYER_PAID",
    advancePct: 40,
    creditDays: 30,
    lines: [{ sku: "MPC-PST-112", qty: 450, offerOrder: 9.1 }],
    evaluate: false,
    notes: "Draft enquiry received today.",
  });

  console.log("Seed completed successfully!");
}

main()
  .catch((err) => {
    console.error("Seed error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
