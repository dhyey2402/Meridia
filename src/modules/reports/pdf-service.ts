import fs from "fs";
import path from "path";
import PDFDocument from "pdfkit";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type {
  CashFlowOutput,
  PricingEngineOutput,
  ProductionScheduleOutput,
} from "@/modules/decisions/types";

interface PdfEvaluationInput {
  company: {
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
  rfq: {
    rfqNumber: string;
    buyerName: string;
    buyerCountry: string;
    buyerReference: string | null;
    rfqDate: Date;
    destinationPort: string | null;
    orderCurrency: CurrencyCode;
    requestedCargoReadyDate: Date;
    incoterm: string | null;
  };
  evaluation: {
    id: string;
    versionNumber: number;
    createdAt: Date;
    primaryDecision: string;
    executiveRecommendation: string;
    mainBottleneck: string;
    commercialStatus: string;
    productionStatus: string;
    materialStatus: string;
    deadlineStatus: string;
    workingCapitalStatus: string;
    paymentTermsStatus: string;
  };
  snapshot: {
    pricing: PricingEngineOutput;
    keyAssumptions: string[];
    schedule: ProductionScheduleOutput;
    cashFlow: CashFlowOutput;
  };
  reasons: Array<{
    domain: string;
    severity: string;
    title: string;
    explanation: string;
  }>;
  scenarios: Array<{
    name: string;
    primaryDecision: string;
    totalOrderValueBase: string | null;
    actualMarginPct: string | null;
    feasibleCargoReadyDate: Date | null;
    peakCashRequirementBase: string | null;
    fundingGapBase: string | null;
    isFeasible: boolean;
  }>;
}

function resolveDejaVuFonts(): { regular: string | null; bold: string | null } {
  const candidates = [
    path.join(process.cwd(), "node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf"),
    path.join(process.cwd(), "node_modules/dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf"),
  ];
  return {
    regular: fs.existsSync(candidates[0]!) ? candidates[0]! : null,
    bold: fs.existsSync(candidates[1]!) ? candidates[1]! : null,
  };
}

const DECISION_PALETTE: Record<
  string,
  { badge: string; tint: string; border: string; text: string }
> = {
  ACCEPT: { badge: "#15803D", tint: "#ECFDF5", border: "#A7F3D0", text: "#065F46" },
  REPRICE: { badge: "#B45309", tint: "#FFFBEB", border: "#FDE68A", text: "#92400E" },
  CHANGE_DATE: { badge: "#C2410C", tint: "#FFF7ED", border: "#FED7AA", text: "#9A3412" },
  CHANGE_TERMS: { badge: "#1D4ED8", tint: "#EFF6FF", border: "#BFDBFE", text: "#1E40AF" },
  NEED_INPUT: { badge: "#475569", tint: "#F8FAFC", border: "#CBD5E1", text: "#334155" },
};

const GATE_COLORS: Record<string, { bg: string; fg: string }> = {
  PASS: { bg: "#DCFCE7", fg: "#166534" },
  FAIL: { bg: "#FEE2E2", fg: "#991B1B" },
  MISSING: { bg: "#F1F5F9", fg: "#475569" },
};

export async function generateEvaluationPdfBuffer(
  data: PdfEvaluationInput
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const margin = 44;
      const doc = new PDFDocument({
        size: "A4",
        margin,
        bufferPages: true,
        info: {
          Title: `Meridia Evaluation Report - ${data.rfq.rfqNumber} (v${data.evaluation.versionNumber})`,
          Author: data.company.name,
          Subject: "Pre-Order Export Feasibility & Decision Report",
          CreationDate: data.evaluation.createdAt,
        },
      });

      const chunks: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const fonts = resolveDejaVuFonts();
      if (fonts.regular) {
        doc.registerFont("Regular", fonts.regular);
        doc.font("Regular");
      }
      if (fonts.bold) {
        doc.registerFont("Bold", fonts.bold);
      }

      const fontRegular = fonts.regular ? "Regular" : "Helvetica";
      const fontBold = fonts.bold ? "Bold" : "Helvetica-Bold";

      const baseCurrency = data.snapshot.pricing.baseCurrency;
      const orderCurrency = data.rfq.orderCurrency;
      const pageWidth = doc.page.width - margin * 2;
      const contentBottomLimit = doc.page.height - 56;
      const palette =
        DECISION_PALETTE[data.evaluation.primaryDecision] ?? DECISION_PALETTE.NEED_INPUT!;

      const ensureSpace = (neededHeight: number) => {
        if (doc.y + neededHeight > contentBottomLimit) {
          doc.addPage();
          doc.y = margin;
        }
      };

      const drawSectionTitle = (num: string, title: string) => {
        ensureSpace(46);
        doc.moveDown(0.5);
        const y = doc.y;
        doc.rect(margin, y + 1, 3.5, 13).fillColor("#0F766E").fill();
        doc
          .font(fontBold)
          .fontSize(10.5)
          .fillColor("#0F172A")
          .text(`${num}. ${title}`, margin + 10, y + 1, { width: pageWidth - 10 });
        const lineY = doc.y + 4;
        doc
          .moveTo(margin, lineY)
          .lineTo(margin + pageWidth, lineY)
          .strokeColor("#E2E8F0")
          .lineWidth(0.75)
          .stroke();
        doc.y = lineY + 8;
      };

      const drawKeyValueRows = (rows: Array<[string, string, string?]>) => {
        rows.forEach(([label, value, accentColor], idx) => {
          doc.font(fontRegular).fontSize(8.5);
          const labelW = 245;
          const labelH = doc.heightOfString(label, { width: labelW });
          const rowH = Math.max(19, labelH + 7);
          ensureSpace(rowH + 2);
          const ry = doc.y;
          if (idx % 2 === 0) {
            doc
              .rect(margin, ry, pageWidth, rowH)
              .fillColor("#F8FAFC")
              .fill();
          }
          doc
            .font(fontRegular)
            .fontSize(8.5)
            .fillColor("#475569")
            .text(label, margin + 8, ry + 4, { width: labelW });
          doc
            .font(fontBold)
            .fontSize(8.5)
            .fillColor(accentColor ?? "#0F172A")
            .text(value, margin + labelW + 12, ry + 4, {
              width: pageWidth - labelW - 20,
              align: "right",
            });
          doc.y = ry + rowH;
        });
        doc.y += 4;
      };

      // === TOP ACCENT BAR & HEADER ===
      doc.rect(0, 0, doc.page.width, 5).fillColor("#0F766E").fill();

      doc
        .font(fontBold)
        .fontSize(17)
        .fillColor("#0F172A")
        .text("Meridia", margin, 26, { width: 200 });
      doc
        .font(fontRegular)
        .fontSize(8)
        .fillColor("#64748B")
        .text("Pre-Order Decision Intelligence Report", margin, 46, { width: 240 });

      doc
        .font(fontBold)
        .fontSize(10.5)
        .fillColor("#0F172A")
        .text(data.company.name, margin + 200, 27, {
          width: pageWidth - 200,
          align: "right",
        });
      doc
        .font(fontRegular)
        .fontSize(8)
        .fillColor("#475569")
        .text(
          `${data.company.city}, ${data.company.state}, ${data.company.country}${
            data.company.gstin ? `  |  GSTIN: ${data.company.gstin}` : ""
          }`,
          margin + 180,
          42,
          { width: pageWidth - 180, align: "right" }
        );

      doc
        .moveTo(margin, 65)
        .lineTo(margin + pageWidth, 65)
        .strokeColor("#CBD5E1")
        .lineWidth(0.75)
        .stroke();

      doc.y = 77;

      // === DECISION HERO CARD ===
      const heroY = doc.y;
      const titleText = `${data.rfq.rfqNumber}  —  ${data.rfq.buyerName} (${data.rfq.buyerCountry})`;
      const metaText = `Evaluation v${data.evaluation.versionNumber}   •   Evaluated ${formatDisplayDate(
        data.evaluation.createdAt
      )}   •   Order Currency: ${orderCurrency}   •   Requested Cargo-Ready: ${formatDisplayDate(
        data.rfq.requestedCargoReadyDate
      )}`;

      doc.font(fontBold).fontSize(10.5);
      const titleH = doc.heightOfString(titleText, { width: pageWidth - 144 });
      doc.font(fontRegular).fontSize(8);
      const metaH = doc.heightOfString(metaText, { width: pageWidth - 144 });
      const headerBlockH = Math.max(28, titleH + metaH + 4);

      doc.font(fontRegular).fontSize(8.8);
      const recHeight = doc.heightOfString(data.evaluation.executiveRecommendation, {
        width: pageWidth - 28,
        lineGap: 2,
      });
      const bnText = `Main Bottleneck: ${data.evaluation.mainBottleneck}`;
      doc.font(fontBold).fontSize(8.2);
      const bnHeight = doc.heightOfString(bnText, {
        width: pageWidth - 44,
        lineGap: 1.5,
      });
      const heroHeight = 14 + headerBlockH + 10 + recHeight + 10 + bnHeight + 24;

      doc
        .roundedRect(margin, heroY, pageWidth, heroHeight, 6)
        .fillColor("#FFFFFF")
        .fill()
        .strokeColor("#CBD5E1")
        .lineWidth(0.8)
        .stroke();

      // Left colored decision bar inside card
      doc.rect(margin, heroY, 5, heroHeight).fillColor(palette.badge).fill();

      // Decision Pill
      const pillY = heroY + 12;
      doc
        .roundedRect(margin + 14, pillY, 106, 22, 4)
        .fillColor(palette.badge)
        .fill();
      doc
        .font(fontBold)
        .fontSize(9.5)
        .fillColor("#FFFFFF")
        .text(
          data.evaluation.primaryDecision.replace(/_/g, " "),
          margin + 14,
          pillY + 6,
          { width: 106, align: "center" }
        );

      // RFQ Title & Metadata
      doc
        .font(fontBold)
        .fontSize(10.5)
        .fillColor("#0F172A")
        .text(titleText, margin + 130, pillY, { width: pageWidth - 144 });

      doc
        .font(fontRegular)
        .fontSize(8)
        .fillColor("#64748B")
        .text(metaText, margin + 130, doc.y + 2, { width: pageWidth - 144 });

      // Recommendation Body
      const recY = pillY + headerBlockH + 10;
      doc
        .font(fontRegular)
        .fontSize(8.8)
        .fillColor("#1E293B")
        .text(data.evaluation.executiveRecommendation, margin + 14, recY, {
          width: pageWidth - 28,
          lineGap: 2,
        });

      // Bottleneck Callout Box
      const bnBoxY = doc.y + 8;
      doc
        .roundedRect(margin + 14, bnBoxY, pageWidth - 28, bnHeight + 12, 4)
        .fillColor(palette.tint)
        .fill()
        .strokeColor(palette.border)
        .lineWidth(0.6)
        .stroke();
      doc
        .font(fontBold)
        .fontSize(8.2)
        .fillColor(palette.text)
        .text(bnText, margin + 22, bnBoxY + 6, {
          width: pageWidth - 44,
          lineGap: 1.5,
        });

      doc.y = heroY + heroHeight + 14;

      // === 4-COLUMN KPI SUMMARY STRIP ===
      const p = data.snapshot.pricing;
      const s = data.snapshot.schedule;
      const cf = data.snapshot.cashFlow;

      const cardGap = 8;
      const cardW = (pageWidth - cardGap * 3) / 4;
      const kpiY = doc.y;
      const kpiH = 54;

      const kpis: Array<{ label: string; primary: string; sub: string; color?: string }> = [
        {
          label: "MINIMUM PRICE FOR TARGET MARGIN",
          primary: formatMoney(p.minimumSafeOrderValueOrder, orderCurrency),
          sub: `${formatMoney(p.minimumSafeOrderValueBase, baseCurrency)} (${baseCurrency})`,
          color: "#0F766E",
        },
        {
          label: "OFFERED VALUE & MARGIN",
          primary: p.offeredOrderValueOrder
            ? formatMoney(p.offeredOrderValueOrder, orderCurrency)
            : "Not Provided",
          sub: `Margin: ${formatPct(p.actualMarginPct, 4)} / ${formatPct(p.targetMarginPct)}${
            p.withinApprovedTolerance ? " (Tolerance)" : ""
          }`,
          color: data.evaluation.commercialStatus === "PASS" ? "#15803D" : "#B45309",
        },
        {
          label: "FEASIBLE CARGO-READY",
          primary: formatDisplayDate(s.feasibleCargoReadyDate),
          sub:
            s.delayDays !== null && s.delayDays > 0
              ? `Late by +${s.delayDays} days`
              : `Meets ${formatDisplayDate(s.requestedCargoReadyDate)}`,
          color: data.evaluation.deadlineStatus === "PASS" ? "#15803D" : "#C2410C",
        },
        {
          label: "PEAK CASH & GAP",
          primary: formatMoney(cf.peakCashRequirementBase, baseCurrency),
          sub: `Gap: ${formatMoney(cf.fundingGapBase, baseCurrency)}`,
          color: Number(cf.fundingGapBase) > 0 ? "#1D4ED8" : "#0F172A",
        },
      ];

      kpis.forEach((k, idx) => {
        const kx = margin + idx * (cardW + cardGap);
        doc
          .roundedRect(kx, kpiY, cardW, kpiH, 4)
          .fillColor("#F8FAFC")
          .fill()
          .strokeColor("#E2E8F0")
          .lineWidth(0.75)
          .stroke();
        doc
          .font(fontBold)
          .fontSize(6.8)
          .fillColor("#64748B")
          .text(k.label, kx + 8, kpiY + 8, { width: cardW - 16 });
        doc
          .font(fontBold)
          .fontSize(10.5)
          .fillColor(k.color ?? "#0F172A")
          .text(k.primary, kx + 8, kpiY + 20, { width: cardW - 16 });
        doc
          .font(fontRegular)
          .fontSize(7.3)
          .fillColor("#475569")
          .text(k.sub, kx + 8, kpiY + 37, { width: cardW - 16 });
      });

      doc.y = kpiY + kpiH + 10;

      // === GATE STATUS BADGES STRIP ===
      const gates = [
        { label: "Data", status: data.evaluation.commercialStatus === "MISSING" || data.evaluation.productionStatus === "MISSING" ? "MISSING" : "PASS" },
        { label: "Margin", status: data.evaluation.commercialStatus },
        { label: "Capacity", status: data.evaluation.productionStatus },
        { label: "Material", status: data.evaluation.materialStatus },
        { label: "Deadline", status: data.evaluation.deadlineStatus },
        { label: "Liquidity", status: data.evaluation.workingCapitalStatus },
      ];
      const gateW = (pageWidth - 5 * 6) / 6;
      const gateY = doc.y;
      gates.forEach((g, idx) => {
        const gx = margin + idx * (gateW + 6);
        const gc = GATE_COLORS[g.status] ?? GATE_COLORS.MISSING!;
        doc
          .roundedRect(gx, gateY, gateW, 20, 3)
          .fillColor(gc.bg)
          .fill();
        doc
          .font(fontBold)
          .fontSize(7.2)
          .fillColor(gc.fg)
          .text(`${g.label}: ${g.status}`, gx + 4, gateY + 6, {
            width: gateW - 8,
            align: "center",
          });
      });
      doc.y = gateY + 28;

      // === SECTION 1: COMMERCIAL & PRICING ===
      drawSectionTitle("1", "Commercial & Pricing Assessment");
      const effThreshStr = p.effectiveThresholdPct
        ? formatPct(p.effectiveThresholdPct, 2)
        : formatPct(p.targetMarginPct, 2);
      const tolOutcomeText = p.withinApprovedTolerance
        ? "PASS — Within approved tolerance"
        : p.marginOutcome ?? data.evaluation.commercialStatus;
      drawKeyValueRows([
        ["Commercial Gate Status", tolOutcomeText, p.withinApprovedTolerance ? "#B45309" : undefined],
        [
          `Total Exporter-Borne Cost (${baseCurrency})`,
          formatMoney(p.totalExporterCostBase, baseCurrency),
        ],
        [
          `Exporter-Borne Freight Included (${baseCurrency})`,
          formatMoney(p.totalExporterFreightBase, baseCurrency),
        ],
        [
          `Buyer-Paid Freight Excluded (${baseCurrency})`,
          formatMoney(p.totalBuyerPaidFreightBase, baseCurrency),
        ],
        [
          "Minimum Price for Target Margin",
          `${formatMoney(p.minimumSafeOrderValueOrder, orderCurrency)} (${formatMoney(
            p.minimumSafeOrderValueBase,
            baseCurrency
          )})`,
          "#0F766E",
        ],
        [
          "Buyer Offered Order Value",
          p.offeredOrderValueOrder
            ? `${formatMoney(p.offeredOrderValueOrder, orderCurrency)} (${formatMoney(
                p.offeredOrderValueBase,
                baseCurrency
              )})`
            : "Not Provided",
        ],
        [
          "Actual Margin vs Threshold / Target",
          `${formatPct(p.actualMarginPct, 4)} vs ${effThreshStr} threshold (target ${formatPct(p.targetMarginPct)})`,
        ],
        [
          "Order Concession vs Target Quote",
          p.orderConcessionBase !== undefined && p.orderConcessionBase !== null
            ? `${formatMoney(p.orderConcessionBase, baseCurrency)}${
                p.policySnapshot?.maxOrderConcessionBase
                  ? ` (Cap: ${formatMoney(p.policySnapshot.maxOrderConcessionBase, baseCurrency)})`
                  : " (Uncapped)"
              }`
            : "—",
        ],
        [
          "Increase Required for Policy Approval",
          p.increaseRequiredForApprovalOrder !== undefined &&
          p.increaseRequiredForApprovalOrder !== null
            ? formatMoney(p.increaseRequiredForApprovalOrder, orderCurrency)
            : "—",
        ],
        [
          "Increase to Reach Target Margin",
          p.increaseToReachTargetOrder !== undefined &&
          p.increaseToReachTargetOrder !== null
            ? formatMoney(p.increaseToReachTargetOrder, orderCurrency)
            : "—",
        ],
      ]);

      // Line Items Table
      if (p.lineResults.length > 0) {
        ensureSpace(48);
        const cols = [margin + 6, margin + 168, margin + 224, margin + 296, margin + 372, margin + 448];
        const colWidths = [156, 52, 68, 72, 72, 54];
        const hdrY = doc.y;
        doc.rect(margin, hdrY, pageWidth, 20).fillColor("#F1F5F9").fill();
        doc.font(fontBold).fontSize(7.5).fillColor("#334155");
        doc.text("Product Line", cols[0]!, hdrY + 6, { width: colWidths[0] });
        doc.text("Qty", cols[1]!, hdrY + 6, { width: colWidths[1], align: "right" });
        doc.text(`Cost (${baseCurrency})`, cols[2]!, hdrY + 6, {
          width: colWidths[2],
          align: "right",
        });
        doc.text(`Min (${orderCurrency})`, cols[3]!, hdrY + 6, {
          width: colWidths[3],
          align: "right",
        });
        doc.text(`Offer (${orderCurrency})`, cols[4]!, hdrY + 6, {
          width: colWidths[4],
          align: "right",
        });
        doc.text("Margin", cols[5]!, hdrY + 6, { width: colWidths[5], align: "right" });
        doc.y = hdrY + 22;

        p.lineResults.forEach((line, idx) => {
          const nameH = doc.heightOfString(line.productName, { width: colWidths[0]! });
          const rowH = Math.max(20, nameH + 8);
          ensureSpace(rowH + 4);
          const ry = doc.y;
          if (idx % 2 === 1) {
            doc.rect(margin, ry, pageWidth, rowH).fillColor("#FAFAFA").fill();
          }
          doc.font(fontRegular).fontSize(8).fillColor("#0F172A");
          doc.text(line.productName, cols[0]!, ry + 4, { width: colWidths[0] });
          doc.text(`${line.quantity} ${line.unit}`, cols[1]!, ry + 4, {
            width: colWidths[1],
            align: "right",
          });
          doc.text(formatMoney(line.unitExporterCostBase, baseCurrency), cols[2]!, ry + 4, {
            width: colWidths[2],
            align: "right",
          });
          doc.font(fontBold).fillColor("#0F766E");
          doc.text(
            formatMoney(line.minimumSafeUnitPriceOrder, orderCurrency),
            cols[3]!,
            ry + 4,
            { width: colWidths[3], align: "right" }
          );
          doc.font(fontRegular).fillColor("#0F172A");
          doc.text(
            line.buyerOfferedUnitPriceOrder
              ? formatMoney(line.buyerOfferedUnitPriceOrder, orderCurrency)
              : "—",
            cols[4]!,
            ry + 4,
            { width: colWidths[4], align: "right" }
          );
          doc.text(formatPct(line.actualMarginPct), cols[5]!, ry + 4, {
            width: colWidths[5],
            align: "right",
          });
          doc
            .moveTo(margin, ry + rowH)
            .lineTo(margin + pageWidth, ry + rowH)
            .strokeColor("#E2E8F0")
            .lineWidth(0.5)
            .stroke();
          doc.y = ry + rowH;
        });
        doc.y += 6;
      }

      // === SECTION 2: PRODUCTION & MATERIAL TIMELINE ===
      drawSectionTitle("2", "Production, Material & Cargo-Ready Timeline");
      drawKeyValueRows([
        [
          "Operational Gates (Production / Material / Deadline)",
          `${data.evaluation.productionStatus} / ${data.evaluation.materialStatus} / ${data.evaluation.deadlineStatus}`,
        ],
        ["Order Confirmation Baseline", formatDisplayDate(s.orderConfirmDate)],
        ["Material Ready Date", formatDisplayDate(s.materialReadyDate)],
        [
          "Production Schedule Window",
          `${formatDisplayDate(s.earliestProductionStartDate)}  to  ${formatDisplayDate(
            s.productionCompletionDate
          )}`,
        ],
        [
          "Required vs Available Hours (Window)",
          `${s.totalRequiredHours} hrs required vs ${s.totalAvailableHoursInWindow} hrs net (${s.overallUtilizationPct}% util)`,
        ],
        [
          "Feasible Cargo-Ready Date",
          `${formatDisplayDate(s.feasibleCargoReadyDate)} (${
            s.delayDays !== null && s.delayDays > 0
              ? `Delayed +${s.delayDays} days`
              : "On Time"
          })`,
          data.evaluation.deadlineStatus === "PASS" ? "#15803D" : "#C2410C",
        ],
        ["Limiting Bottleneck Resource", s.bottleneckResourceName ?? "None"],
      ]);

      // === SECTION 3: PAYMENT TERMS & WORKING CAPITAL ===
      drawSectionTitle("3", "Payment Terms & Working Capital Assessment");
      drawKeyValueRows([
        [
          "Liquidity Gates (Working Capital / Payment Terms)",
          `${data.evaluation.workingCapitalStatus} / ${data.evaluation.paymentTermsStatus}`,
        ],
        [
          "Buyer Advance & Credit",
          `${cf.advancePct}% (${formatMoney(cf.advanceAmountBase, baseCurrency)})  |  Credit: ${
            cf.creditDays
          } days`,
        ],
        [
          "Total Expected Inflows vs Outflows",
          `${formatMoney(cf.totalInflowsBase, baseCurrency)}  vs  ${formatMoney(
            cf.totalOutflowsBase,
            baseCurrency
          )}`,
        ],
        [
          "Peak Cumulative Cash Deficit",
          `${formatMoney(cf.peakCashRequirementBase, baseCurrency)}${
            cf.peakCashDate ? ` on ${formatDisplayDate(cf.peakCashDate)}` : ""
          }`,
          "#B91C1C",
        ],
        [
          "Uncommitted Working Capital Pool",
          formatMoney(cf.availableUncommittedWcBase, baseCurrency),
        ],
        [
          "Funding Gap",
          formatMoney(cf.fundingGapBase, baseCurrency),
          Number(cf.fundingGapBase) > 0 ? "#1D4ED8" : "#15803D",
        ],
        ["Cash Recovery Date", formatDisplayDate(cf.cashRecoveryDate)],
      ]);

      // === SECTION 4: ALTERNATIVE SCENARIOS ===
      if (data.scenarios.length > 0) {
        drawSectionTitle("4", "Alternative Scenarios Comparison");
        ensureSpace(44);
        const sCols = [margin + 6, margin + 178, margin + 252, margin + 324, margin + 372, margin + 436];
        const sWidths = [168, 70, 68, 44, 60, 64];
        const shY = doc.y;
        doc.rect(margin, shY, pageWidth, 20).fillColor("#F1F5F9").fill();
        doc.font(fontBold).fontSize(7.5).fillColor("#334155");
        doc.text("Scenario", sCols[0]!, shY + 6, { width: sWidths[0] });
        doc.text("Decision", sCols[1]!, shY + 6, { width: sWidths[1] });
        doc.text(`Value (${baseCurrency})`, sCols[2]!, shY + 6, {
          width: sWidths[2],
          align: "right",
        });
        doc.text("Margin", sCols[3]!, shY + 6, { width: sWidths[3], align: "right" });
        doc.text("Cargo-Ready", sCols[4]!, shY + 6, { width: sWidths[4], align: "right" });
        doc.text("Funding Gap", sCols[5]!, shY + 6, { width: sWidths[5], align: "right" });
        doc.y = shY + 22;

        data.scenarios.forEach((sc, idx) => {
          const scH = Math.max(22, doc.heightOfString(sc.name, { width: sWidths[0]! }) + 8);
          ensureSpace(scH + 4);
          const sy = doc.y;
          if (idx % 2 === 1) {
            doc.rect(margin, sy, pageWidth, scH).fillColor("#FAFAFA").fill();
          }
          const scPal =
            DECISION_PALETTE[sc.primaryDecision] ?? DECISION_PALETTE.NEED_INPUT!;
          doc.font(fontBold).fontSize(7.8).fillColor("#0F172A");
          doc.text(sc.name, sCols[0]!, sy + 4, { width: sWidths[0] });
          doc.font(fontBold).fontSize(7.5).fillColor(scPal.badge);
          doc.text(sc.primaryDecision.replace(/_/g, " "), sCols[1]!, sy + 4, {
            width: sWidths[1],
          });
          doc.font(fontRegular).fontSize(7.8).fillColor("#0F172A");
          doc.text(
            formatMoney(sc.totalOrderValueBase, baseCurrency),
            sCols[2]!,
            sy + 4,
            { width: sWidths[2], align: "right" }
          );
          doc.text(formatPct(sc.actualMarginPct), sCols[3]!, sy + 4, {
            width: sWidths[3],
            align: "right",
          });
          doc.text(
            formatDisplayDate(sc.feasibleCargoReadyDate),
            sCols[4]!,
            sy + 4,
            { width: sWidths[4], align: "right" }
          );
          doc.text(formatMoney(sc.fundingGapBase, baseCurrency), sCols[5]!, sy + 4, {
            width: sWidths[5],
            align: "right",
          });
          doc
            .moveTo(margin, sy + scH)
            .lineTo(margin + pageWidth, sy + scH)
            .strokeColor("#E2E8F0")
            .lineWidth(0.5)
            .stroke();
          doc.y = sy + scH;
        });
        doc.y += 6;
      }

      // === SECTION 5: KEY ASSUMPTIONS ===
      drawSectionTitle("5", "Key Assumptions & Snapshot Governance");
      for (const assumption of data.snapshot.keyAssumptions) {
        const text = `•  ${assumption}`;
        const h = doc.heightOfString(text, { width: pageWidth - 12, lineGap: 2 });
        ensureSpace(h + 6);
        doc
          .font(fontRegular)
          .fontSize(8)
          .fillColor("#334155")
          .text(text, margin + 6, doc.y, {
            width: pageWidth - 12,
            lineGap: 2,
          });
        doc.y += 4;
      }

      // === CRISP PAGE FOOTERS ===
      const pages = doc.bufferedPageRange();
      for (let i = 0; i < pages.count; i++) {
        doc.switchToPage(i);
        const prevBottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;

        const footerRuleY = doc.page.height - 40;
        doc
          .moveTo(margin, footerRuleY)
          .lineTo(margin + pageWidth, footerRuleY)
          .strokeColor("#E2E8F0")
          .lineWidth(0.5)
          .stroke();

        doc
          .font(fontRegular)
          .fontSize(7.5)
          .fillColor("#64748B")
          .text(
            `Meridia Prototype 0  •  Immutable Snapshot: ${data.evaluation.id}`,
            margin,
            footerRuleY + 8,
            { width: pageWidth - 90, lineBreak: false }
          );

        doc
          .font(fontBold)
          .fontSize(7.5)
          .fillColor("#475569")
          .text(`Page ${i + 1} of ${pages.count}`, margin + pageWidth - 90, footerRuleY + 8, {
            width: 90,
            align: "right",
            lineBreak: false,
          });

        doc.page.margins.bottom = prevBottom;
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
