import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { runBoundedNarratorAgent, type ToolExecutor } from "../agent/narrator-agent.ts";
import {
  evaluateCausalRulesDeterministic,
  runJudgeAgent,
  type JudgeRunResult,
  type LevelCriteria,
  type SimulatedPanel,
} from "../agent/judge-agent.ts";
import { runRuleConsistencySubagent } from "../agent/subagents/rule-consistency-subagent.ts";
import { NARRATOR_AGENT_CONFIG } from "../agent/runtime-config.ts";
import { AgentTracer, type TraceSpan } from "../observability/tracer.ts";
import type { CharacterState, JudgeOutput } from "../schemas/story-output.ts";
import {
  DEFAULT_ORCHESTRATOR_BUDGET,
  executeWithResilience,
  GlobalBudgetTracker,
  ToolCircuitBreaker,
  type BudgetSnapshot,
  type OrchestratorBudgetLimits,
  type ResilientCallAttemptLog,
} from "./budget-and-resilience.ts";
import { routeStoryRequest, type RoutingDecision } from "./router.ts";
import {
  buildGroundedAggregation,
  collectWorkerFacts,
  runEvaluatorOptimizerLoop,
  type AggregatedStoryReport,
  type EvaluatorOptimizerResult,
} from "./evaluator-aggregator.ts";

export const MAX_ORCHESTRATOR_WORKERS = 4;

export interface PanelInput {
  scene: string;
  character: "minh" | "lan";
  customNote?: string;
}

export interface FullLevelDefinition extends LevelCriteria {
  number: number;
  description: string;
  max_panels: number;
  available_characters: Array<{ id: "minh" | "lan"; name: string; role: string; avatar: string }>;
  available_scenes: Array<{ id: string; name: string; icon: string; hint: string }>;
  initial_time: string;
  initial_states: { minh: CharacterState; lan: CharacterState };
  presets: Array<{ label: string; panels: Array<{ scene: string; character: "minh" | "lan" }> }>;
}

export interface WorkerDispatchEntry {
  subtaskId: string;
  workerName: string;
  phase: "simulating" | "parallel_verification" | "aggregation";
  status: "COMPLETED" | "DEGRADED_FALLBACK" | "SKIPPED_BUDGET";
  tokensUsed: number;
  latencyMs: number;
  detail: string;
}

export interface OrchestratorRunResult {
  status: "COMPLETED" | "PARTIAL_BUDGET_EXHAUSTED" | "DEGRADED_WITH_FALLBACK";
  routingDecision: RoutingDecision;
  level: FullLevelDefinition;
  workflowPhase: "COMPLETED" | "RETRY";
  panels: SimulatedPanel[];
  finalStates: { minh: CharacterState; lan: CharacterState };
  finalTime: string;
  verdict: JudgeOutput;
  aggregatedReport: AggregatedStoryReport;
  evaluatorResult: EvaluatorOptimizerResult;
  dispatchLog: WorkerDispatchEntry[];
  resilienceLogs: ResilientCallAttemptLog[];
  budgetSnapshot: BudgetSnapshot;
  traceId: string;
  spans: TraceSpan[];
}

export function loadAllLevels(): FullLevelDefinition[] {
  const levelsPath = path.join(process.cwd(), "data", "levels.json");
  return JSON.parse(fs.readFileSync(levelsPath, "utf8")) as FullLevelDefinition[];
}

/**
 * O01 Non-Recursion Guard:
 * Orchestrator MUST NOT invoke itself recursively (depth > 0 is hard-blocked in code).
 */
export function assertNoRecursiveOrchestration(orchestratorDepth: number): void {
  if (orchestratorDepth > 0) {
    throw new Error(
      `ORCHESTRATOR_RECURSION_BLOCKED: Orchestrator cannot invoke itself recursively (depth=${orchestratorDepth}).`
    );
  }
}

/**
 * G6 Story Orchestrator (O01 + O02 + O03):
 * 1) Routes request via Simple-First Router (`routeStoryRequest`) and enforces non-recursion + hard worker cap (<= 4).
 * 2) Runs sequential panel simulation (`NarratorAgent` + MCP `narrator` role) propagating `WorldState` under a shared 5D `GlobalBudgetTracker` & `ToolCircuitBreaker`.
 * 3) Fans out bounded parallel verification workers (`judge-causal-worker`, `rule-grounding-worker`, `pacing-clarity-worker`), with graceful degradation if a worker errors or budget runs out.
 * 4) Synthesizes a strictly worker-grounded report via `runEvaluatorOptimizerLoop` (weighted rubric, max <= 3 rounds, best-so-far preservation).
 */
export async function runStoryOrchestrator(params: {
  levelId: "level_1_minh_late" | "level_2_lan_low_grade";
  panels: PanelInput[];
  narratorToolExecutor: ToolExecutor;
  judgeToolExecutor: ToolExecutor;
  budgetLimits?: Partial<OrchestratorBudgetLimits>;
  orchestratorDepth?: number;
  useLiveJudgeLlm?: boolean;
  useLiveEvaluatorLlm?: boolean;
  /** Optional fault injector for testing O02/O03 graceful degradation when a verification worker fails. */
  injectWorkerFault?: (workerName: string, attempt: number) => void;
  /** Optional initial draft mutator for testing O03 Evaluator-Optimizer before/after correction. */
  mutateInitialDraftForEval?: (draft: AggregatedStoryReport) => AggregatedStoryReport;
}): Promise<OrchestratorRunResult> {
  assertNoRecursiveOrchestration(params.orchestratorDepth ?? 0);

  const levels = loadAllLevels();
  const level = levels.find((l) => l.id === params.levelId) ?? levels[0];

  const limits: OrchestratorBudgetLimits = {
    ...DEFAULT_ORCHESTRATOR_BUDGET,
    ...params.budgetLimits,
    maxFanOut: Math.min(MAX_ORCHESTRATOR_WORKERS, params.budgetLimits?.maxFanOut ?? MAX_ORCHESTRATOR_WORKERS),
  };
  const budget = new GlobalBudgetTracker(limits);
  const idempotencyStore = new Map<string, unknown>();
  const dispatchLog: WorkerDispatchEntry[] = [];
  const resilienceLogs: ResilientCallAttemptLog[] = [];
  const degradedWorkers: string[] = [];

  const runHash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ levelId: level.id, panels: params.panels }))
    .digest("hex")
    .slice(0, 10);

  const routingDecision = routeStoryRequest({
    requestId: `req-${runHash}`,
    levelId: level.id,
    panels: params.panels,
    requireJudgeGrading: true,
    requireQualityReview: true,
  });

  const tracer = new AgentTracer({
    promptId: "story-orchestrator",
    promptVersion: NARRATOR_AGENT_CONFIG.promptVersion,
    modelId: process.env.GEMINI_MODEL ?? NARRATOR_AGENT_CONFIG.modelId,
  });

  // Reset level via MCP using idempotency key under O02 resilience guard
  const resetCb = new ToolCircuitBreaker("mcp:reset_level");
  const resetOutcome = await executeWithResilience({
    operationName: "mcp:reset_level",
    isSideEffect: true,
    idempotencyKey: `orch-reset-${level.id}-${runHash}`,
    idempotencyStore,
    budget,
    circuitBreaker: resetCb,
    maxRetries: 1,
    execute: async () =>
      params.judgeToolExecutor("reset_level", {
        level_id: level.id,
        idempotency_key: `orch-reset-${level.id}-${runHash}`,
      }),
    fallback: () => ({ isError: false, data: { ok: true, fallback: true } }),
  });
  resilienceLogs.push(...resetOutcome.logs);

  const worldStates: { minh: CharacterState; lan: CharacterState } = { ...level.initial_states };
  let clock = level.initial_time;
  const simulatedPanels: SimulatedPanel[] = [];
  const sceneNameMap = new Map(level.available_scenes.map((s) => [s.id, s.name]));
  let partialBudgetReason: string | undefined;

  // --- Phase 1: SIMULATING (Sequential WorldState propagation across panels) ---
  const narratorCb = new ToolCircuitBreaker("worker:narrator");
  for (let i = 0; i < params.panels.length; i++) {
    const p = params.panels[i];
    const check = budget.canSpend(1, 300);
    if (!check.ok) {
      partialBudgetReason = check.reason;
      dispatchLog.push({
        subtaskId: `SUB-NAR-${i + 1}`,
        workerName: "narrator-worker",
        phase: "simulating",
        status: "SKIPPED_BUDGET",
        tokensUsed: 0,
        latencyMs: 0,
        detail: `Skipped panel #${i + 1} (${p.scene}): ${check.reason}`,
      });
      break;
    }

    const t0 = Date.now();
    const prevState = worldStates[p.character];
    const resOutcome = await executeWithResilience({
      operationName: `narrator-panel-${i + 1}`,
      isSideEffect: false,
      budget,
      circuitBreaker: narratorCb,
      maxRetries: 1,
      execute: async (attempt) => {
        params.injectWorkerFault?.(`narrator-panel-${i + 1}`, attempt);
        return runBoundedNarratorAgent({
          levelId: level.id,
          panelIndex: i + 1,
          scene: p.scene,
          character: p.character,
          currentState: prevState,
          timeStatus: clock,
          customNote: p.customNote,
          toolExecutor: params.narratorToolExecutor,
          tracer,
        });
      },
    });
    resilienceLogs.push(...resOutcome.logs);

    if (resOutcome.ok && resOutcome.value) {
      const res = resOutcome.value;
      budget.recordUsage({ tokens: res.totalTokens });
      const out = res.output;
      const nextState = out?.next_state ?? res.newState;
      const nextTime = out?.time_status ?? res.newTime;
      worldStates[p.character] = nextState;
      clock = nextTime;

      simulatedPanels.push({
        index: i + 1,
        scene: p.scene,
        sceneName: sceneNameMap.get(p.scene) ?? p.scene,
        character: p.character,
        prevState,
        nextState,
        timeStatus: nextTime,
        emoji: out?.emoji ?? "📖",
        narration: out?.narration ?? res.note,
        citedRules: out?.cited_rules ?? [],
      });

      dispatchLog.push({
        subtaskId: `SUB-NAR-${i + 1}`,
        workerName: "narrator-worker",
        phase: "simulating",
        status: "COMPLETED",
        tokensUsed: res.totalTokens,
        latencyMs: Math.max(1, Date.now() - t0),
        detail: `Panel #${i + 1} ${p.scene}(${p.character}): ${prevState} -> ${nextState} @ ${nextTime}`,
      });
    } else {
      degradedWorkers.push(`narrator-panel-${i + 1}`);
      dispatchLog.push({
        subtaskId: `SUB-NAR-${i + 1}`,
        workerName: "narrator-worker",
        phase: "simulating",
        status: "DEGRADED_FALLBACK",
        tokensUsed: 0,
        latencyMs: Math.max(1, Date.now() - t0),
        detail: `Panel #${i + 1} degraded after ${resOutcome.attempts} attempt(s).`,
      });
    }
  }

  // --- Phase 2: PARALLEL VERIFICATION WORKERS (Hard fan-out cap <= 4) ---
  const parallelWorkersCount = 3; // judge-causal-worker, rule-grounding-worker, pacing-clarity-worker
  const fanOutCheck = budget.checkFanOut(parallelWorkersCount);
  if (!fanOutCheck.ok) {
    throw new Error(`ORCHESTRATOR_FANOUT_CAP_EXCEEDED: ${fanOutCheck.reason}`);
  }

  const judgeCb = new ToolCircuitBreaker("worker:judge-causal");
  const groundingCb = new ToolCircuitBreaker("worker:rule-grounding");
  const pacingCb = new ToolCircuitBreaker("worker:pacing-clarity");

  const [judgeRes, groundingRes, pacingRes] = await Promise.all([
    // Worker 1: Independent Judge Agent (reads judge_only rubric & submits idempotent verdict via MCP)
    (async () => {
      const t0 = Date.now();
      const budgetOk = budget.canSpend(1, 200);
      if (!budgetOk.ok) {
        partialBudgetReason = partialBudgetReason ?? budgetOk.reason;
        degradedWorkers.push("judge-causal-worker");
        const fallbackVerdict = evaluateCausalRulesDeterministic({ level, panels: simulatedPanels });
        dispatchLog.push({
          subtaskId: "SUB-VER-01",
          workerName: "judge-causal-worker",
          phase: "parallel_verification",
          status: "SKIPPED_BUDGET",
          tokensUsed: 0,
          latencyMs: Math.max(1, Date.now() - t0),
          detail: `Budget exhausted (${budgetOk.reason}); used deterministic causal oracle fallback.`,
        });
        return fallbackVerdict;
      }

      const outcome = await executeWithResilience<JudgeRunResult>({
        operationName: "judge-causal-worker",
        isSideEffect: true,
        idempotencyKey: `orch-judge-${level.id}-${runHash}`,
        idempotencyStore,
        budget,
        circuitBreaker: judgeCb,
        maxRetries: 1,
        execute: async (attempt) => {
          params.injectWorkerFault?.("judge-causal-worker", attempt);
          const r = await runJudgeAgent({
            level,
            panels: simulatedPanels,
            toolExecutor: params.judgeToolExecutor,
            tracer,
            useLiveLlm: params.useLiveJudgeLlm ?? false,
            idempotencyKey: `orch-judge-${level.id}-${runHash}`,
          });
          budget.recordUsage({ tokens: r.inputTokens + r.outputTokens });
          return r;
        },
        fallback: () => ({
          verdict: evaluateCausalRulesDeterministic({ level, panels: simulatedPanels }),
          rubricAccessed: false,
          submittedViaMcp: false,
          idempotencyKey: `orch-judge-${level.id}-${runHash}`,
          rubricLeakDetected: false,
          mode: "deterministic" as const,
          model: "deterministic-fallback",
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: 1,
        }),
      });
      resilienceLogs.push(...outcome.logs);
      if (outcome.usedFallback) degradedWorkers.push("judge-causal-worker");

      const val = outcome.value!;
      dispatchLog.push({
        subtaskId: "SUB-VER-01",
        workerName: "judge-causal-worker",
        phase: "parallel_verification",
        status: outcome.usedFallback ? "DEGRADED_FALLBACK" : "COMPLETED",
        tokensUsed: val.inputTokens + val.outputTokens,
        latencyMs: Math.max(1, Date.now() - t0),
        detail: `mode=${val.mode}, passed=${val.verdict.passed}, score=${val.verdict.score}, fallback=${outcome.usedFallback}`,
      });
      return val.verdict;
    })(),

    // Worker 2: Rule Grounding Auditor (verifies each panel cites valid public rules)
    (async () => {
      const t0 = Date.now();
      const outcome = await executeWithResilience<string[]>({
        operationName: "rule-grounding-worker",
        isSideEffect: false,
        budget,
        circuitBreaker: groundingCb,
        maxRetries: 1,
        execute: async (attempt) => {
          params.injectWorkerFault?.("rule-grounding-worker", attempt);
          const issues: string[] = [];
          for (const p of simulatedPanels) {
            const sub = runRuleConsistencySubagent({
              scene: p.scene,
              character: p.character,
              parentDepth: 0,
              tracer,
              turn: p.index,
            });
            if (sub.citedRules.length === 0) {
              issues.push(`Khung #${p.index} (${p.scene}) không tìm thấy file luật công khai tương ứng.`);
            }
          }
          return issues;
        },
        fallback: (reason) => [`Rule grounding worker degraded (${reason}); skipped secondary rule cross-check.`],
      });
      resilienceLogs.push(...outcome.logs);
      if (outcome.usedFallback) degradedWorkers.push("rule-grounding-worker");

      dispatchLog.push({
        subtaskId: "SUB-VER-02",
        workerName: "rule-grounding-worker",
        phase: "parallel_verification",
        status: outcome.usedFallback ? "DEGRADED_FALLBACK" : "COMPLETED",
        tokensUsed: 60,
        latencyMs: Math.max(1, Date.now() - t0),
        detail: `issues=${outcome.value?.length ?? 0}, fallback=${outcome.usedFallback}`,
      });
      return outcome.value ?? [];
    })(),

    // Worker 3: Pacing & Clarity Reviewer (checks concise comic narration & emoji completeness)
    (async () => {
      const t0 = Date.now();
      const outcome = await executeWithResilience<string[]>({
        operationName: "pacing-clarity-worker",
        isSideEffect: false,
        budget,
        circuitBreaker: pacingCb,
        maxRetries: 1,
        execute: async (attempt) => {
          params.injectWorkerFault?.("pacing-clarity-worker", attempt);
          const notes: string[] = [];
          const allHaveEmoji = simulatedPanels.every((p) => p.emoji.trim().length > 0);
          const allConcise = simulatedPanels.every((p) => p.narration.length >= 10 && p.narration.length <= 400);
          notes.push(
            allHaveEmoji && allConcise
              ? `Nhịp truyện ${simulatedPanels.length} khung mạch lạc, emoji phù hợp và lời kể súc tích.`
              : "Một số khung truyện thiếu emoji hoặc lời kể chưa đạt chuẩn độ dài."
          );
          return notes;
        },
        fallback: (reason) => [`Pacing worker degraded (${reason}); skipped stylistic pacing check.`],
      });
      resilienceLogs.push(...outcome.logs);
      if (outcome.usedFallback) degradedWorkers.push("pacing-clarity-worker");

      dispatchLog.push({
        subtaskId: "SUB-VER-03",
        workerName: "pacing-clarity-worker",
        phase: "parallel_verification",
        status: outcome.usedFallback ? "DEGRADED_FALLBACK" : "COMPLETED",
        tokensUsed: 40,
        latencyMs: Math.max(1, Date.now() - t0),
        detail: `notes=${outcome.value?.length ?? 0}, fallback=${outcome.usedFallback}`,
      });
      return outcome.value ?? [];
    })(),
  ]);

  // --- Phase 3: O03 GROUNDED AGGREGATION & EVALUATOR-OPTIMIZER LOOP ---
  const workerFacts = collectWorkerFacts({
    panels: simulatedPanels,
    verdict: judgeRes,
    groundingIssues: groundingRes,
    pacingNotes: pacingRes,
  });

  let initialDraft = buildGroundedAggregation({
    level,
    panels: simulatedPanels,
    verdict: judgeRes,
    workerFacts,
    degradedWorkers,
    partialReason: partialBudgetReason,
  });

  if (params.mutateInitialDraftForEval) {
    initialDraft = params.mutateInitialDraftForEval(initialDraft);
  }

  const tAgg = Date.now();
  const evaluatorResult = await runEvaluatorOptimizerLoop({
    initialDraft,
    level,
    panels: simulatedPanels,
    authoritativeVerdict: judgeRes,
    workerFacts,
    degradedWorkers,
    partialReason: partialBudgetReason,
    maxRounds: 3,
    useLiveEvaluator: params.useLiveEvaluatorLlm ?? false,
  });
  budget.recordUsage({ tokens: evaluatorResult.evaluatorTokensUsed, steps: evaluatorResult.roundsExecuted });

  dispatchLog.push({
    subtaskId: "SUB-AGG-01",
    workerName: "evaluator-aggregator",
    phase: "aggregation",
    status: "COMPLETED",
    tokensUsed: evaluatorResult.evaluatorTokensUsed,
    latencyMs: Math.max(1, Date.now() - tAgg),
    detail: `rounds=${evaluatorResult.roundsExecuted}/${evaluatorResult.maxRounds}, bestScore=${evaluatorResult.bestScore}/100, stop=${evaluatorResult.stopReason}`,
  });

  const snap = budget.snapshot();
  const status: OrchestratorRunResult["status"] =
    partialBudgetReason || snap.exhaustedDimension
      ? "PARTIAL_BUDGET_EXHAUSTED"
      : degradedWorkers.length > 0
        ? "DEGRADED_WITH_FALLBACK"
        : "COMPLETED";

  tracer.record({
    turn: simulatedPanels.length + 2,
    kind: "exit",
    toolName: "story-orchestrator:complete",
    argsRedacted: JSON.stringify({
      levelId: level.id,
      status,
      bestScore: evaluatorResult.bestScore,
      degradedWorkers,
    }),
    resultSize: JSON.stringify(evaluatorResult.finalReport).length,
    latencyMs: snap.elapsedMs,
    tokensUsed: snap.tokensUsed,
    stopReason: status,
    failureTag: status === "PARTIAL_BUDGET_EXHAUSTED" ? "budget_exhaustion" : "none",
    note: `workers=${dispatchLog.length}, passed=${judgeRes.passed}, confidence=${evaluatorResult.finalReport.confidence}`,
  });

  return {
    status,
    routingDecision,
    level,
    workflowPhase: judgeRes.passed ? "COMPLETED" : "RETRY",
    panels: simulatedPanels,
    finalStates: worldStates,
    finalTime: clock,
    verdict: judgeRes,
    aggregatedReport: evaluatorResult.finalReport,
    evaluatorResult,
    dispatchLog,
    resilienceLogs,
    budgetSnapshot: snap,
    traceId: tracer.traceId,
    spans: tracer.spans,
  };
}
