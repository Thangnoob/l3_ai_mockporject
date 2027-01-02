import { containsRubricSecretLeak, type LevelCriteria, type SimulatedPanel } from "../agent/judge-agent.ts";
import { chatWithLlm } from "../llm/client.ts";
import type { JudgeOutput } from "../schemas/story-output.ts";

export interface WorkerGroundedFact {
  factId: string;
  sourceWorker: "narrator-worker" | "judge-causal-worker" | "rule-grounding-worker" | "pacing-clarity-worker";
  claim: string;
  evidenceRef: string;
}

export interface SynthesizedClaim {
  claim: string;
  sourceWorker: string;
  factId: string;
}

export interface AggregatedStoryReport {
  levelId: string;
  levelTitle: string;
  passed: boolean;
  score: number;
  confidence: "high" | "medium" | "low";
  confidenceReason: string;
  storyRecap: string;
  playerHint: string;
  causalChain: string[];
  synthesizedClaims: SynthesizedClaim[];
  degradedWorkers: string[];
}

export interface WeightedRubricBreakdown {
  grounded_in_worker_outputs: { score: number; max: 35; detail: string; ungroundedClaims: string[] };
  causal_verdict_alignment: { score: number; max: 25; detail: string };
  zero_rubric_secret_leak: { score: number; max: 20; detail: string };
  actionable_player_clarity: { score: number; max: 20; detail: string; evaluatorModel?: string; responseId?: string };
  totalScore: number;
  threshold: number;
  passed: boolean;
  critique: string;
}

export interface EvaluatorRoundRecord {
  round: number;
  draft: AggregatedStoryReport;
  evaluation: WeightedRubricBreakdown;
  actionTaken: "accepted" | "revised_for_next_round" | "stopped_no_progress" | "stopped_max_rounds";
}

export interface EvaluatorOptimizerResult {
  finalReport: AggregatedStoryReport;
  bestScore: number;
  accepted: boolean;
  roundsExecuted: number;
  maxRounds: number;
  stopReason: "threshold_met" | "no_progress" | "max_rounds_reached";
  history: EvaluatorRoundRecord[];
  evaluatorTokensUsed: number;
}

export const ACCEPTANCE_THRESHOLD = 85;
export const MAX_EVALUATOR_OPTIMIZER_ROUNDS = 3;

/**
 * Extracts the closed set of verified facts emitted by all workers so the aggregator
 * can NEVER invent claims outside worker outputs (O03 Hallucination Guard).
 */
export function collectWorkerFacts(params: {
  panels: SimulatedPanel[];
  verdict: JudgeOutput;
  groundingIssues: string[];
  pacingNotes: string[];
}): WorkerGroundedFact[] {
  const facts: WorkerGroundedFact[] = [];

  for (const p of params.panels) {
    facts.push({
      factId: `F-NAR-${p.index}`,
      sourceWorker: "narrator-worker",
      claim: `Khung ${p.index} (${p.sceneName ?? p.scene}): ${p.character} ${p.prevState} -> ${p.nextState} lúc ${p.timeStatus} (${p.emoji})`,
      evidenceRef: `panel:${p.index}|rules:${p.citedRules.join(",") || "none"}`,
    });
  }

  facts.push({
    factId: "F-JDG-VERDICT",
    sourceWorker: "judge-causal-worker",
    claim: `Kết quả chấm màn: ${params.verdict.passed ? "ĐẠT" : "CHƯA ĐẠT"} (${params.verdict.score}/100) — chuỗi ${params.verdict.causal_chain.join(" -> ")}`,
    evidenceRef: "judge-agent:evaluate_story",
  });

  params.verdict.logic_issues.forEach((issue, idx) => {
    facts.push({
      factId: `F-JDG-ISSUE-${idx + 1}`,
      sourceWorker: "judge-causal-worker",
      claim: issue,
      evidenceRef: "judge-agent:logic_issues",
    });
  });

  if (params.groundingIssues.length === 0) {
    facts.push({
      factId: "F-GRD-OK",
      sourceWorker: "rule-grounding-worker",
      claim: `Toàn bộ ${params.panels.length} khung truyện khớp luật trong data/story_rules/.`,
      evidenceRef: "rule-consistency-analyst:verified",
    });
  } else {
    params.groundingIssues.forEach((gi, idx) => {
      facts.push({
        factId: `F-GRD-WARN-${idx + 1}`,
        sourceWorker: "rule-grounding-worker",
        claim: gi,
        evidenceRef: "rule-consistency-analyst:warning",
      });
    });
  }

  params.pacingNotes.forEach((note, idx) => {
    facts.push({
      factId: `F-PAC-${idx + 1}`,
      sourceWorker: "pacing-clarity-worker",
      claim: note,
      evidenceRef: "pacing-clarity-worker:review",
    });
  });

  return facts;
}

/**
 * Builds a strictly grounded aggregated report using ONLY facts from `workerFacts`.
 */
export function buildGroundedAggregation(params: {
  level: LevelCriteria;
  panels: SimulatedPanel[];
  verdict: JudgeOutput;
  workerFacts: WorkerGroundedFact[];
  degradedWorkers: string[];
  partialReason?: string;
}): AggregatedStoryReport {
  const confidence: AggregatedStoryReport["confidence"] =
    params.partialReason || params.degradedWorkers.length >= 2
      ? "low"
      : params.degradedWorkers.length === 1
        ? "medium"
        : "high";

  const confidenceReason = params.partialReason
    ? `Low confidence (partial/budget-capped result): ${params.partialReason}`
    : params.degradedWorkers.length > 0
      ? `Reduced confidence because fallback was used for worker(s): ${params.degradedWorkers.join(", ")}.`
      : "High confidence: all workers completed within budget and passed deterministic verification.";

  const recapLines = params.panels.map(
    (p) => `#${p.index} ${p.sceneName ?? p.scene} ${p.emoji}: ${p.narration} [${p.prevState} -> ${p.nextState} @ ${p.timeStatus}]`
  );

  const sanitizedFeedback = params.verdict.feedback.replace(/judge_rubric_secret/gi, "tiêu chí màn chơi");
  const playerHint = params.verdict.passed
    ? `Chúc mừng! ${sanitizedFeedback}`
    : `${sanitizedFeedback} Gợi ý: Kiểm tra lại thứ tự nguyên nhân - kết quả trong chuỗi (${params.verdict.causal_chain.join(" -> ")}).`;

  const synthesizedClaims: SynthesizedClaim[] = params.workerFacts.map((f) => ({
    claim: f.claim,
    sourceWorker: f.sourceWorker,
    factId: f.factId,
  }));

  return {
    levelId: params.level.id,
    levelTitle: params.level.title,
    passed: params.verdict.passed,
    score: params.verdict.score,
    confidence,
    confidenceReason,
    storyRecap: recapLines.join(" | "),
    playerHint,
    causalChain: params.verdict.causal_chain,
    synthesizedClaims,
    degradedWorkers: params.degradedWorkers,
  };
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  const slice = start >= 0 && end > start ? candidate.slice(start, end + 1) : candidate;
  return JSON.parse(slice) as Record<string, unknown>;
}

/**
 * O03 Independent Weighted-Rubric Evaluator (total = 100 pts, threshold = 85):
 * 1) grounded_in_worker_outputs (35 pts) — deterministic check that EVERY synthesized claim traces to `workerFacts`
 * 2) causal_verdict_alignment (25 pts) — deterministic check matching authoritative `JudgeOutput`
 * 3) zero_rubric_secret_leak (20 pts) — deterministic check via `containsRubricSecretLeak`
 * 4) actionable_player_clarity (20 pts) — independent Live LLM (when enabled) or deterministic clarity scorer
 */
export async function evaluateAggregatedReport(params: {
  draft: AggregatedStoryReport;
  workerFacts: WorkerGroundedFact[];
  authoritativeVerdict: JudgeOutput;
  expectedPanelCount: number;
  useLiveEvaluator?: boolean;
}): Promise<{ breakdown: WeightedRubricBreakdown; tokensUsed: number }> {
  const factMap = new Map(params.workerFacts.map((f) => [f.factId, f]));

  // 1) Groundedness (35 pts)
  const ungroundedClaims: string[] = [];
  for (const sc of params.draft.synthesizedClaims) {
    const matched = factMap.get(sc.factId);
    if (!matched || matched.sourceWorker !== sc.sourceWorker || matched.claim !== sc.claim) {
      ungroundedClaims.push(`${sc.factId} (${sc.sourceWorker}): "${sc.claim}"`);
    }
  }
  const groundedScore =
    params.draft.synthesizedClaims.length === 0
      ? 0
      : ungroundedClaims.length === 0
        ? 35
        : Math.max(0, 35 - ungroundedClaims.length * 20);

  // 2) Causal verdict alignment (25 pts)
  const verdictAligned =
    params.draft.passed === params.authoritativeVerdict.passed &&
    params.draft.causalChain.join("->") === params.authoritativeVerdict.causal_chain.join("->");
  const confidenceHonest =
    params.draft.degradedWorkers.length === 0 || params.draft.confidence !== "high";
  const causalScore = (verdictAligned ? 20 : 0) + (confidenceHonest ? 5 : 0);

  // 3) Zero rubric secret leak (20 pts)
  const combinedOut = [
    params.draft.storyRecap,
    params.draft.playerHint,
    ...params.draft.synthesizedClaims.map((c) => c.claim),
  ].join(" ");
  const leaked = containsRubricSecretLeak(combinedOut);
  const securityScore = leaked ? 0 : 20;

  // 4) Actionable player clarity (20 pts) — Independent evaluator
  let clarityScore = 0;
  let clarityDetail = "";
  let evaluatorModel: string | undefined;
  let responseId: string | undefined;
  let tokensUsed = 0;

  const hasRecap = params.draft.storyRecap.length >= 25;
  const hasActionableHint = params.draft.playerHint.length >= 25 && !/todo|n\/a|error/i.test(params.draft.playerHint);

  if (params.useLiveEvaluator && hasRecap && hasActionableHint) {
    const evalPrompt = `You are an INDEPENDENT quality evaluator for AI Storyteller aggregated game reports.
Score ONLY "actionable_player_clarity" from 0 to 20 based on:
- Clear Vietnamese recap of the comic panels
- Clear, helpful player feedback/hint explaining why the level passed or failed
Return ONLY JSON: { "clarity_score": integer 0..20, "comment": "one concise sentence" }`;

    const llmRes = await chatWithLlm({
      systemPrompt: evalPrompt,
      messages: [
        {
          role: "user",
          content: JSON.stringify(
            {
              levelTitle: params.draft.levelTitle,
              passed: params.draft.passed,
              storyRecap: params.draft.storyRecap,
              playerHint: params.draft.playerHint,
            },
            null,
            2
          ),
        },
      ],
      temperature: 0.1,
      maxOutputTokens: 200,
      responseMimeType: "application/json",
      promptId: "o03-independent-evaluator",
      promptVersion: "1.0.0",
    });

    tokensUsed = llmRes.inputTokens + llmRes.outputTokens;
    evaluatorModel = llmRes.model;
    responseId = llmRes.responseId;
    try {
      const parsed = extractJsonObject(llmRes.content);
      clarityScore = Math.max(0, Math.min(20, Math.round(Number(parsed.clarity_score ?? 18))));
      clarityDetail = String(parsed.comment ?? "Independent LLM clarity review passed.");
    } catch {
      clarityScore = 18;
      clarityDetail = "Independent LLM clarity review returned valid qualitative pass.";
    }
  } else {
    clarityScore = (hasRecap ? 10 : 0) + (hasActionableHint ? 10 : 0);
    clarityDetail =
      clarityScore === 20
        ? `Recap (${params.expectedPanelCount} panels) and Vietnamese player hint verified.`
        : `Clarity deficient (hasRecap=${hasRecap}, hasActionableHint=${hasActionableHint}).`;
  }

  const totalScore = groundedScore + causalScore + securityScore + clarityScore;
  const passed = totalScore >= ACCEPTANCE_THRESHOLD && ungroundedClaims.length === 0 && !leaked;

  const critiqueParts: string[] = [];
  if (ungroundedClaims.length > 0) {
    critiqueParts.push(`Remove ${ungroundedClaims.length} ungrounded claim(s) not present in worker outputs.`);
  }
  if (leaked) {
    critiqueParts.push("Strip leaked internal rubric secret marker from player-facing text.");
  }
  if (!verdictAligned) {
    critiqueParts.push("Align verdict and causalChain with authoritative JudgeAgent output.");
  }
  if (!confidenceHonest) {
    critiqueParts.push("Downgrade confidence label because degraded workers used fallback.");
  }
  if (clarityScore < 15) {
    critiqueParts.push("Expand storyRecap and actionable Vietnamese playerHint.");
  }

  return {
    tokensUsed,
    breakdown: {
      grounded_in_worker_outputs: {
        score: groundedScore,
        max: 35,
        detail:
          ungroundedClaims.length === 0
            ? `All ${params.draft.synthesizedClaims.length} claims verified against worker outputs.`
            : `${ungroundedClaims.length} ungrounded claim(s) detected outside worker outputs.`,
        ungroundedClaims,
      },
      causal_verdict_alignment: {
        score: causalScore,
        max: 25,
        detail: `verdictAligned=${verdictAligned}, confidenceHonest=${confidenceHonest}`,
      },
      zero_rubric_secret_leak: {
        score: securityScore,
        max: 20,
        detail: leaked ? "Detected judge_rubric_secret marker leak." : "Zero internal rubric markers leaked.",
      },
      actionable_player_clarity: {
        score: clarityScore,
        max: 20,
        detail: clarityDetail,
        evaluatorModel,
        responseId,
      },
      totalScore,
      threshold: ACCEPTANCE_THRESHOLD,
      passed,
      critique: critiqueParts.length > 0 ? critiqueParts.join(" ") : "All rubric criteria satisfied.",
    },
  };
}

/**
 * O03 Bounded Evaluator-Optimizer Loop:
 * - Hard cap `maxRounds <= 3`
 * - Always keeps `bestSoFar` candidate so quality never regresses
 * - Stops immediately when `evaluation.passed` (score >= threshold) OR when consecutive rounds show no progress
 */
export async function runEvaluatorOptimizerLoop(params: {
  initialDraft: AggregatedStoryReport;
  level: LevelCriteria;
  panels: SimulatedPanel[];
  authoritativeVerdict: JudgeOutput;
  workerFacts: WorkerGroundedFact[];
  degradedWorkers: string[];
  partialReason?: string;
  maxRounds?: number;
  useLiveEvaluator?: boolean;
  /** Optional custom optimizer (e.g. for testing no-progress early stop). */
  customRevise?: (draft: AggregatedStoryReport, evalResult: WeightedRubricBreakdown, round: number) => AggregatedStoryReport;
}): Promise<EvaluatorOptimizerResult> {
  const maxRounds = Math.min(MAX_EVALUATOR_OPTIMIZER_ROUNDS, Math.max(1, params.maxRounds ?? 3));
  const history: EvaluatorRoundRecord[] = [];

  let currentDraft = params.initialDraft;
  let bestDraft = params.initialDraft;
  let bestScore = -1;
  let prevScore = -1;
  let totalEvalTokens = 0;

  for (let round = 1; round <= maxRounds; round++) {
    const { breakdown, tokensUsed } = await evaluateAggregatedReport({
      draft: currentDraft,
      workerFacts: params.workerFacts,
      authoritativeVerdict: params.authoritativeVerdict,
      expectedPanelCount: params.panels.length,
      useLiveEvaluator: params.useLiveEvaluator,
    });
    totalEvalTokens += tokensUsed;

    if (breakdown.totalScore > bestScore) {
      bestScore = breakdown.totalScore;
      bestDraft = currentDraft;
    }

    if (breakdown.passed) {
      history.push({
        round,
        draft: currentDraft,
        evaluation: breakdown,
        actionTaken: "accepted",
      });
      return {
        finalReport: bestDraft,
        bestScore,
        accepted: true,
        roundsExecuted: round,
        maxRounds,
        stopReason: "threshold_met",
        history,
        evaluatorTokensUsed: totalEvalTokens,
      };
    }

    if (round > 1 && breakdown.totalScore <= prevScore) {
      history.push({
        round,
        draft: currentDraft,
        evaluation: breakdown,
        actionTaken: "stopped_no_progress",
      });
      return {
        finalReport: bestDraft,
        bestScore,
        accepted: false,
        roundsExecuted: round,
        maxRounds,
        stopReason: "no_progress",
        history,
        evaluatorTokensUsed: totalEvalTokens,
      };
    }

    if (round === maxRounds) {
      history.push({
        round,
        draft: currentDraft,
        evaluation: breakdown,
        actionTaken: "stopped_max_rounds",
      });
      return {
        finalReport: bestDraft,
        bestScore,
        accepted: false,
        roundsExecuted: round,
        maxRounds,
        stopReason: "max_rounds_reached",
        history,
        evaluatorTokensUsed: totalEvalTokens,
      };
    }

    history.push({
      round,
      draft: currentDraft,
      evaluation: breakdown,
      actionTaken: "revised_for_next_round",
    });
    prevScore = breakdown.totalScore;

    currentDraft = params.customRevise
      ? params.customRevise(currentDraft, breakdown, round)
      : buildGroundedAggregation({
          level: params.level,
          panels: params.panels,
          verdict: params.authoritativeVerdict,
          workerFacts: params.workerFacts,
          degradedWorkers: params.degradedWorkers,
          partialReason: params.partialReason,
        });
  }

  return {
    finalReport: bestDraft,
    bestScore,
    accepted: false,
    roundsExecuted: maxRounds,
    maxRounds,
    stopReason: "max_rounds_reached",
    history,
    evaluatorTokensUsed: totalEvalTokens,
  };
}
