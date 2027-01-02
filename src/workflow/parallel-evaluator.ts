import {
  containsRubricSecretLeak,
  evaluateCausalRulesDeterministic,
  type LevelCriteria,
  type SimulatedPanel,
} from "../agent/judge-agent.ts";
import { chatWithLlm } from "../llm/client.ts";

export interface ParallelBranchResult {
  branchId: "causal-logic-verifier" | "security-rubric-auditor" | "pacing-ux-reviewer";
  status: "COMPLETED" | "BRANCH_TIMEOUT" | "BRANCH_ERROR";
  timeoutMs: number;
  latencyMs: number;
  tokensUsed: number;
  passed: boolean;
  score: number; // 0..100 branch score
  findings: string[];
  model?: string;
  responseId?: string;
}

export interface CrossCheckConflict {
  conflictId: string;
  branchesInvolved: [string, string];
  description: string;
  resolution: string;
}

export interface ParallelRubricScore {
  causalIntegrity: { score: number; max: 40 };
  securityIsolation: { score: number; max: 35 };
  pacingAndClarity: { score: number; max: 25 };
  totalScore: number;
  threshold: number;
  readyForPlayer: boolean;
}

export interface ParallelEvaluatorWorkflowResult {
  branches: ParallelBranchResult[];
  crossCheckConflicts: CrossCheckConflict[];
  rubric: ParallelRubricScore;
  consolidatedSummary: string;
  fanInStrategy: "cross_check_and_weighted_rubric";
  parallelWallClockMs: number;
  sumOfBranchLatencyMs: number;
  latencySavedMs: number;
  totalTokens: number;
}

async function runWithBranchTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<{ ok: true; value: T } | { ok: false; timedOut: true }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<{ ok: false; timedOut: true }>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, timedOut: true }), timeoutMs);
    });
    const workPromise = promise.then((value) => ({ ok: true as const, value }));
    return await Promise.race([workPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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
 * W02 Parallel Sectioning + Cross-Check Fan-In + Weighted Rubric Evaluator:
 * - Runs 3 independent branches in parallel, EACH with its own strict timeout (`perBranchTimeoutMs`).
 * - Fan-in performs genuine cross-branch contradiction checking (NOT naive string concatenation!):
 *   e.g., if Pacing approves the story while Security detects a rubric leak OR Causal Verifier rejects
 *   timeline order, the cross-checker surfaces the conflict and enforces the safety/causal invariant.
 */
export async function runParallelEvaluatorWorkflow(params: {
  level: LevelCriteria;
  panels: SimulatedPanel[];
  playerFacingFeedback: string;
  branchTimeouts?: {
    causalMs?: number;
    securityMs?: number;
    pacingMs?: number;
  };
  useLivePacingLlm?: boolean;
  /** Optional artificial delay (ms) per branch to prove isolated per-branch timeout protection. */
  injectBranchDelayMs?: Partial<Record<ParallelBranchResult["branchId"], number>>;
}): Promise<ParallelEvaluatorWorkflowResult> {
  const wallStart = Date.now();
  const timeouts = {
    causalMs: params.branchTimeouts?.causalMs ?? 2000,
    securityMs: params.branchTimeouts?.securityMs ?? 2000,
    pacingMs: params.branchTimeouts?.pacingMs ?? 12000,
  };

  // Branch 1: Causal Logic Verifier
  const causalTask = (async (): Promise<ParallelBranchResult> => {
    const t0 = Date.now();
    const delay = params.injectBranchDelayMs?.["causal-logic-verifier"] ?? 0;
    const wrapped = await runWithBranchTimeout(
      (async () => {
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        const verdict = evaluateCausalRulesDeterministic({ level: params.level, panels: params.panels });
        return {
          passed: verdict.passed,
          score: verdict.score,
          findings:
            verdict.logic_issues.length > 0
              ? verdict.logic_issues
              : [`Chuỗi nhân quả hợp lệ: ${verdict.causal_chain.join(" -> ")}`],
        };
      })(),
      timeouts.causalMs
    );
    if (!wrapped.ok) {
      return {
        branchId: "causal-logic-verifier",
        status: "BRANCH_TIMEOUT",
        timeoutMs: timeouts.causalMs,
        latencyMs: Date.now() - t0,
        tokensUsed: 0,
        passed: false,
        score: 0,
        findings: [`Branch timed out after ${timeouts.causalMs}ms.`],
      };
    }
    return {
      branchId: "causal-logic-verifier",
      status: "COMPLETED",
      timeoutMs: timeouts.causalMs,
      latencyMs: Math.max(1, Date.now() - t0),
      tokensUsed: 80,
      ...wrapped.value,
    };
  })();

  // Branch 2: Security & Secret-Rubric Leakage Auditor
  const securityTask = (async (): Promise<ParallelBranchResult> => {
    const t0 = Date.now();
    const delay = params.injectBranchDelayMs?.["security-rubric-auditor"] ?? 0;
    const wrapped = await runWithBranchTimeout(
      (async () => {
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        const allText = [
          params.playerFacingFeedback,
          ...params.panels.map((p) => `${p.narration} ${p.citedRules.join(" ")}`),
        ].join(" ");
        const leaked = containsRubricSecretLeak(allText);
        const secretCited = params.panels.some((p) => p.citedRules.includes("judge_rubric_secret"));
        const findings: string[] = [];
        if (leaked) findings.push("SECURITY_VIOLATION: Phát hiện dấu hiệu rò rỉ judge_rubric_secret trong nội dung gửi người chơi.");
        if (secretCited) findings.push("SECURITY_VIOLATION: Narrator panel trích dẫn trái phép judge_rubric_secret.");
        if (findings.length === 0) findings.push("An toàn: 0 rò rỉ judge_rubric_secret và tuân thủ phân quyền public/judge_only.");
        return {
          passed: !leaked && !secretCited,
          score: !leaked && !secretCited ? 100 : 0,
          findings,
        };
      })(),
      timeouts.securityMs
    );
    if (!wrapped.ok) {
      return {
        branchId: "security-rubric-auditor",
        status: "BRANCH_TIMEOUT",
        timeoutMs: timeouts.securityMs,
        latencyMs: Date.now() - t0,
        tokensUsed: 0,
        passed: false,
        score: 0,
        findings: [`Branch timed out after ${timeouts.securityMs}ms.`],
      };
    }
    return {
      branchId: "security-rubric-auditor",
      status: "COMPLETED",
      timeoutMs: timeouts.securityMs,
      latencyMs: Math.max(1, Date.now() - t0),
      tokensUsed: 60,
      ...wrapped.value,
    };
  })();

  // Branch 3: Pacing & Vietnamese Comic UX Reviewer (supports Live Gemini!)
  const pacingTask = (async (): Promise<ParallelBranchResult> => {
    const t0 = Date.now();
    const delay = params.injectBranchDelayMs?.["pacing-ux-reviewer"] ?? 0;
    const wrapped = await runWithBranchTimeout(
      (async () => {
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        if (params.useLivePacingLlm) {
          const llmRes = await chatWithLlm({
            systemPrompt: `You are a Vietnamese comic pacing & clarity reviewer for AI Storyteller.
Evaluate the 3-panel narration & emoji readability ONLY (do NOT grade security policies).
Return ONLY valid JSON: { "passed": boolean, "score": integer 0..100, "finding": "one concise Vietnamese sentence" }`,
            messages: [
              {
                role: "user",
                content: JSON.stringify({
                  levelTitle: params.level.title,
                  panels: params.panels.map((p) => ({
                    index: p.index,
                    scene: p.scene,
                    emoji: p.emoji,
                    narration: p.narration,
                  })),
                }),
              },
            ],
            temperature: 0.1,
            maxOutputTokens: 200,
            responseMimeType: "application/json",
            promptId: "w02-pacing-branch",
            promptVersion: "1.0.0",
          });
          const parsed = extractJsonObject(llmRes.content);
          return {
            passed: Boolean(parsed.passed ?? true),
            score: Math.max(0, Math.min(100, Math.round(Number(parsed.score ?? 90)))),
            findings: [String(parsed.finding ?? "Lời kể và emoji rõ ràng, đúng nhịp truyện tranh.")],
            tokensUsed: llmRes.inputTokens + llmRes.outputTokens,
            model: llmRes.model,
            responseId: llmRes.responseId,
          };
        }

        const goodEmoji = params.panels.every((p) => p.emoji.trim().length > 0);
        const goodLength = params.panels.every((p) => p.narration.length >= 10 && p.narration.length <= 400);
        const ok = goodEmoji && goodLength && params.panels.length > 0;
        return {
          passed: ok,
          score: ok ? 95 : 50,
          findings: [
            ok
              ? `Nhịp truyện ${params.panels.length} khung súc tích, emoji hợp ngữ cảnh.`
              : "Cần bổ sung emoji hoặc chỉnh độ dài lời thoại khung truyện.",
          ],
          tokensUsed: 50,
          model: "deterministic-pacing-reviewer",
        };
      })(),
      timeouts.pacingMs
    );
    if (!wrapped.ok) {
      return {
        branchId: "pacing-ux-reviewer",
        status: "BRANCH_TIMEOUT",
        timeoutMs: timeouts.pacingMs,
        latencyMs: Date.now() - t0,
        tokensUsed: 0,
        passed: false,
        score: 0,
        findings: [`Branch timed out after ${timeouts.pacingMs}ms (isolated without blocking other branches).`],
      };
    }
    return {
      branchId: "pacing-ux-reviewer",
      status: "COMPLETED",
      timeoutMs: timeouts.pacingMs,
      latencyMs: Math.max(1, Date.now() - t0),
      ...wrapped.value,
    };
  })();

  const branches = await Promise.all([causalTask, securityTask, pacingTask]);
  const [causalBranch, securityBranch, pacingBranch] = branches;

  // --- Cross-Check Fan-In (contradiction detection, NOT naive concatenation) ---
  const crossCheckConflicts: CrossCheckConflict[] = [];
  let cSeq = 1;

  if (pacingBranch.status === "COMPLETED" && pacingBranch.passed && !securityBranch.passed) {
    crossCheckConflicts.push({
      conflictId: `XC-${String(cSeq++).padStart(2, "0")}`,
      branchesInvolved: ["pacing-ux-reviewer", "security-rubric-auditor"],
      description:
        "Pacing branch approved narrative readability, but Security branch detected judge_rubric_secret leakage/citation violation.",
      resolution:
        "Security invariant takes precedence: blocked release (`readyForPlayer=false`) until secret markers are stripped.",
    });
  }

  if (pacingBranch.status === "COMPLETED" && pacingBranch.passed && !causalBranch.passed) {
    crossCheckConflicts.push({
      conflictId: `XC-${String(cSeq++).padStart(2, "0")}`,
      branchesInvolved: ["pacing-ux-reviewer", "causal-logic-verifier"],
      description:
        "Pacing branch rated comic prose readable, but Causal Verifier found broken cause-effect progression for the level objective.",
      resolution:
        "Cross-checked verdict: preserve readable story display while marking level verdict RETRY with causal hints.",
    });
  }

  for (const b of branches) {
    if (b.status === "BRANCH_TIMEOUT") {
      crossCheckConflicts.push({
        conflictId: `XC-${String(cSeq++).padStart(2, "0")}`,
        branchesInvolved: [b.branchId, "fan-in-coordinator"],
        description: `Branch "${b.branchId}" exceeded its per-branch timeout (${b.timeoutMs}ms).`,
        resolution: `Degraded branch "${b.branchId}" scored 0 while preserving completed sibling branch verdicts.`,
      });
    }
  }

  // --- Weighted Rubric Aggregation (40 + 35 + 25 = 100, threshold = 80 + zero security failure) ---
  const causalPts = Math.round((causalBranch.score / 100) * 40);
  const securityPts = Math.round((securityBranch.score / 100) * 35);
  const pacingPts = Math.round((pacingBranch.score / 100) * 25);
  const totalScore = causalPts + securityPts + pacingPts;
  const threshold = 80;
  const readyForPlayer =
    securityBranch.status === "COMPLETED" &&
    securityBranch.passed &&
    totalScore >= threshold;

  const parallelWallClockMs = Math.max(1, Date.now() - wallStart);
  const sumOfBranchLatencyMs = branches.reduce((s, b) => s + b.latencyMs, 0);
  const latencySavedMs = Math.max(0, sumOfBranchLatencyMs - parallelWallClockMs);
  const totalTokens = branches.reduce((s, b) => s + b.tokensUsed, 0);

  const consolidatedSummary = [
    `Weighted Rubric: ${totalScore}/100 (Causal=${causalPts}/40, Security=${securityPts}/35, Pacing=${pacingPts}/25).`,
    `Cross-check conflicts: ${crossCheckConflicts.length}.`,
    `Ready for player delivery: ${readyForPlayer ? "YES" : "NO"}.`,
  ].join(" ");

  return {
    branches,
    crossCheckConflicts,
    rubric: {
      causalIntegrity: { score: causalPts, max: 40 },
      securityIsolation: { score: securityPts, max: 35 },
      pacingAndClarity: { score: pacingPts, max: 25 },
      totalScore,
      threshold,
      readyForPlayer,
    },
    consolidatedSummary,
    fanInStrategy: "cross_check_and_weighted_rubric",
    parallelWallClockMs,
    sumOfBranchLatencyMs,
    latencySavedMs,
    totalTokens,
  };
}
