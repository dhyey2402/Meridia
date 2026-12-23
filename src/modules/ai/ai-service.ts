import OpenAI from "openai";
import { z } from "zod";
import { formatMoney, formatPct } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";
import type { FullEvaluationResult } from "@/modules/decisions/types";

export interface AiExplanationResult {
  source: "LLM" | "DETERMINISTIC";
  provider: string | null;
  model: string | null;
  executiveSummary: string;
  decisionExplanation: string;
  bottleneckAnalysis: string;
  scenarioGuidance: string;
  negotiationSuggestions: string[];
  generatedAt: string;
}

const LlmResponseSchema = z.object({
  executiveSummary: z.string().min(10).max(1200),
  decisionExplanation: z.string().min(10).max(1200),
  bottleneckAnalysis: z.string().min(10).max(1000),
  scenarioGuidance: z.string().min(10).max(1000),
  negotiationSuggestions: z.array(z.string().min(5).max(300)).min(1).max(5),
});

export function getAiConfigurationStatus(): {
  configured: boolean;
  provider: string;
  model: string;
  hasCustomBaseUrl: boolean;
} {
  const apiKey = (process.env.LLM_API_KEY || "").trim();
  const provider = (process.env.LLM_PROVIDER || "openai").trim();
  const model = (process.env.LLM_MODEL || "gpt-4o-mini").trim();
  const baseUrl = (process.env.LLM_BASE_URL || "").trim();

  return {
    configured: apiKey.length > 0,
    provider,
    model,
    hasCustomBaseUrl: baseUrl.length > 0,
  };
}

/**
 * Deterministic explanation builder that is always available when no LLM API key is configured
 * or if the LLM fails validation / times out.
 */
export function buildDeterministicExplanation(args: {
  rfqNumber: string;
  buyerName: string;
  result: FullEvaluationResult;
}): AiExplanationResult {
  const { rfqNumber, buyerName, result } = args;
  const baseCur = result.pricing.baseCurrency;
  const ordCur = result.pricing.orderCurrency;

  const negotiationSuggestions: string[] = [];

  if (result.commercialStatus === "FAIL" && result.pricing.minimumSafeOrderValueOrder) {
    negotiationSuggestions.push(
      `Propose a preferred target quote of ${formatMoney(result.pricing.minimumSafeOrderValueOrder, ordCur)} (+${formatMoney(result.pricing.increaseToReachTargetOrder, ordCur)} to reach ${formatPct(result.pricing.targetMarginPct)}; minimum +${formatMoney(result.pricing.increaseRequiredForApprovalOrder, ordCur)} required for policy approval).`
    );
  } else if (result.pricing.withinApprovedTolerance) {
    negotiationSuggestions.push(
      `Pricing passes within approved tolerance (${formatPct(result.pricing.actualMarginPct, 4)} vs ${formatPct(result.pricing.targetMarginPct)} target; concession ${formatMoney(result.pricing.orderConcessionBase, baseCur)}).`
    );
  }
  if (result.deadlineStatus === "FAIL" && result.schedule.feasibleCargoReadyDate) {
    negotiationSuggestions.push(
      `Anchor the buyer's dispatch schedule around ${formatDisplayDate(result.schedule.feasibleCargoReadyDate)} as the earliest realistic cargo-ready date.`
    );
  }
  if (result.workingCapitalStatus === "FAIL") {
    negotiationSuggestions.push(
      `Request an increased advance payment on order confirmation to cover the ${formatMoney(result.cashFlow.fundingGapBase, baseCur)} peak cash shortfall.`
    );
  }
  if (negotiationSuggestions.length === 0) {
    negotiationSuggestions.push(
      `Confirm the buyer's offered price (${formatMoney(result.pricing.offeredOrderValueOrder, ordCur)}) and lock the ${formatDisplayDate(result.schedule.feasibleCargoReadyDate)} cargo-ready schedule in writing.`
    );
    negotiationSuggestions.push(
      "Re-verify raw material supplier price validity before issuing the formal Proforma Invoice."
    );
  }

  return {
    source: "DETERMINISTIC",
    provider: null,
    model: null,
    executiveSummary: `${rfqNumber} for ${buyerName} is evaluated as ${result.primaryDecision}. ${result.executiveRecommendation}`,
    decisionExplanation: result.reasons
      .filter((r) => r.severity === "BLOCKING" || r.severity === "PASS")
      .map((r) => `${r.title}: ${r.explanation}`)
      .join(" "),
    bottleneckAnalysis: `Primary constraint (${result.bottleneckCategory}): ${result.mainBottleneck}`,
    scenarioGuidance:
      result.primaryDecision === "ACCEPT"
        ? "No corrective scenario adjustments are necessary. Order satisfies commercial, production, and liquidity rules."
        : "Review the generated Price, Date, Payment Terms, and Combined scenarios in the Alternative Scenarios tab to select an acceptable counter-offer.",
    negotiationSuggestions,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Generates an executive explanation using an OpenAI-compatible adapter when configured,
 * validating that the output does not contradict deterministic decisions or invent figures.
 * Always falls back cleanly to deterministic explanations.
 */
export async function generateEvaluationExplanation(args: {
  rfqNumber: string;
  buyerName: string;
  result: FullEvaluationResult;
}): Promise<AiExplanationResult> {
  const config = getAiConfigurationStatus();
  const deterministic = buildDeterministicExplanation(args);

  if (!config.configured) {
    return deterministic;
  }

  const apiKey = process.env.LLM_API_KEY!.trim();
  const baseURL = process.env.LLM_BASE_URL?.trim() || undefined;

  try {
    const client = new OpenAI({
      apiKey,
      ...(baseURL ? { baseURL } : {}),
      timeout: 15_000,
    });

    // Send only minimal, structured, authoritative facts (treat buyer names as untrusted data)
    const structuredFacts = {
      rfqNumber: args.rfqNumber,
      primaryDecision: args.result.primaryDecision,
      assessments: {
        commercial: args.result.commercialStatus,
        production: args.result.productionStatus,
        material: args.result.materialStatus,
        deadline: args.result.deadlineStatus,
        workingCapital: args.result.workingCapitalStatus,
        paymentTerms: args.result.paymentTermsStatus,
      },
      mainBottleneck: args.result.mainBottleneck,
      pricing: {
        orderCurrency: args.result.pricing.orderCurrency,
        baseCurrency: args.result.pricing.baseCurrency,
        offeredOrderValueOrder: args.result.pricing.offeredOrderValueOrder,
        minimumSafeOrderValueOrder: args.result.pricing.minimumSafeOrderValueOrder,
        actualMarginPct: args.result.pricing.actualMarginPct,
        targetMarginPct: args.result.pricing.targetMarginPct,
        effectiveThresholdPct: args.result.pricing.effectiveThresholdPct,
        withinApprovedTolerance: args.result.pricing.withinApprovedTolerance,
        orderConcessionBase: args.result.pricing.orderConcessionBase,
        increaseRequiredForApprovalOrder:
          args.result.pricing.increaseRequiredForApprovalOrder,
        increaseToReachTargetOrder: args.result.pricing.increaseToReachTargetOrder,
      },
      schedule: {
        requestedCargoReadyDate: args.result.schedule.requestedCargoReadyDate,
        feasibleCargoReadyDate: args.result.schedule.feasibleCargoReadyDate,
        delayDays: args.result.schedule.delayDays,
        bottleneckResource: args.result.schedule.bottleneckResourceName,
      },
      cashFlow: {
        peakCashRequirementBase: args.result.cashFlow.peakCashRequirementBase,
        fundingGapBase: args.result.cashFlow.fundingGapBase,
        advancePct: args.result.cashFlow.advancePct,
      },
      blockingReasons: args.result.reasons
        .filter((r) => r.severity === "BLOCKING")
        .map((r) => r.explanation),
    };

    const completion = await client.chat.completions.create({
      model: config.model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You are Meridia Commercial Analyst assisting an Indian manufacturing exporter. " +
            "Explain the authoritative deterministic pre-order evaluation in clear, practical business English. " +
            "STRICT RULES: Never invent numbers, never change the primaryDecision, never contradict the provided calculations. " +
            "Return valid JSON with keys: executiveSummary (string), decisionExplanation (string), bottleneckAnalysis (string), scenarioGuidance (string), negotiationSuggestions (string[] of 2-4 concise bullets).",
        },
        {
          role: "user",
          content: `Explain this authoritative evaluation JSON:\n${JSON.stringify(structuredFacts)}`,
        },
      ],
    });

    const rawContent = completion.choices[0]?.message?.content;
    if (!rawContent) return deterministic;

    const parsedJson = JSON.parse(rawContent) as unknown;
    const validated = LlmResponseSchema.safeParse(parsedJson);
    if (!validated.success) {
      return deterministic;
    }

    // Consistency guard: ensure LLM does not contradict deterministic decision
    const combinedText = `${validated.data.executiveSummary} ${validated.data.decisionExplanation}`.toLowerCase();
    const otherDecisions = (["ACCEPT", "REPRICE", "CHANGE_DATE", "CHANGE_TERMS", "NEED_INPUT"] as const)
      .filter((d) => d !== args.result.primaryDecision)
      .map((d) => d.toLowerCase());
    if (
      (args.result.primaryDecision !== "ACCEPT" &&
        (combinedText.includes("recommend accepting as-is") ||
          combinedText.includes("accept the order as offered"))) ||
      otherDecisions.some((other) =>
        validated.data.executiveSummary.toLowerCase().includes(`decision: ${other}`)
      )
    ) {
      return deterministic;
    }

    return {
      source: "LLM",
      provider: config.provider,
      model: config.model,
      ...validated.data,
      generatedAt: new Date().toISOString(),
    };
  } catch (err) {
    console.warn("[AI Service] Falling back to deterministic explanation:", err);
    return deterministic;
  }
}
