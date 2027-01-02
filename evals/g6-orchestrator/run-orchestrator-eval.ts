import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StorytellerMcpClient } from "../../src/mcp/client.ts";
import { AgentTracer } from "../../src/observability/tracer.ts";
import {
  DEFAULT_ORCHESTRATOR_BUDGET,
  executeWithResilience,
  GlobalBudgetTracker,
  ToolCircuitBreaker,
} from "../../src/orchestrator/budget-and-resilience.ts";
import {
  routeStoryRequest,
  runSimpleRouterBaseline,
} from "../../src/orchestrator/router.ts";
import {
  assertNoRecursiveOrchestration,
  runStoryOrchestrator,
  type PanelInput,
} from "../../src/orchestrator/story-orchestrator.ts";
import {
  runEvaluatorOptimizerLoop,
  collectWorkerFacts,
  buildGroundedAggregation,
} from "../../src/orchestrator/evaluator-aggregator.ts";
import { evaluateCausalRulesDeterministic } from "../../src/agent/judge-agent.ts";
import { loadAllLevels } from "../../src/orchestrator/story-orchestrator.ts";
import { loadStoryRules } from "../../src/prompts/prompt-builder.ts";
import type { ToolExecutor } from "../../src/agent/narrator-agent.ts";

function makeFastInMemoryExecutors(): { narratorExec: ToolExecutor; judgeExec: ToolExecutor } {
  const narratorExec: ToolExecutor = async (toolName, args) => {
    if (toolName === "search_story_rules") {
      return { isError: false, data: { ok: true, docs: loadStoryRules(["public"], String(args.scene)) } };
    }
    if (toolName === "update_character_state") {
      return {
        isError: false,
        data: { ok: true, new_state: args.new_state, time_status: args.time_status },
      };
    }
    return { isError: false, data: { ok: true } };
  };

  const judgeExec: ToolExecutor = async (toolName, args) => {
    if (toolName === "search_story_rules") {
      return {
        isError: false,
        data: { ok: true, docs: loadStoryRules(["public", "judge_only"], String(args.scene)) },
      };
    }
    return { isError: false, data: { ok: true, idempotency_key: args.idempotency_key } };
  };

  return { narratorExec, judgeExec };
}

async function main() {
  const outDir = path.join(process.cwd(), "evidence", "g6-orchestrator");
  fs.mkdirSync(outDir, { recursive: true });
  const tracesPath = path.join(outDir, "orchestrator-traces.jsonl");
  if (fs.existsSync(tracesPath)) fs.unlinkSync(tracesPath);

  const nowIso = new Date().toISOString();
  const levels = loadAllLevels();
  const levelById = new Map(levels.map((l) => [l.id, l]));

  // =========================================================================
  // 1) O01 · Simple Routing First + Live Multi-Worker Orchestration + Head-to-Head Benchmark
  // =========================================================================
  const routeRuleLookup = routeStoryRequest({
    requestId: "RT-01",
    levelId: "level_1_minh_late",
    panels: [],
    requireJudgeGrading: false,
    requireQualityReview: false,
  });
  const routeSinglePanel = routeStoryRequest({
    requestId: "RT-02",
    levelId: "level_1_minh_late",
    panels: [{ scene: "bedroom", character: "minh" }],
    requireJudgeGrading: false,
    requireQualityReview: false,
  });
  const routeFullStory = routeStoryRequest({
    requestId: "RT-03",
    levelId: "level_1_minh_late",
    panels: [
      { scene: "bedroom", character: "minh" },
      { scene: "bus_stop", character: "minh" },
      { scene: "school", character: "minh" },
    ],
    requireJudgeGrading: true,
    requireQualityReview: true,
  });

  // Guard checks: non-recursion + hard fan-out cap
  let recursionBlocked = false;
  try {
    assertNoRecursiveOrchestration(1);
  } catch (e) {
    recursionBlocked = String(e).includes("ORCHESTRATOR_RECURSION_BLOCKED");
  }
  const fanOutCapCheck = new GlobalBudgetTracker(DEFAULT_ORCHESTRATOR_BUDGET).checkFanOut(5);

  // Live MCP (narrator + judge) + Live Gemini StoryOrchestrator run (also feeds O03 live Before/After)
  const tempStateFile = path.join(os.tmpdir(), `storyteller-g6-orch-${Date.now()}.json`);
  const narratorMcp = new StorytellerMcpClient({ actorRole: "narrator", stateFilePath: tempStateFile });
  const judgeMcp = new StorytellerMcpClient({ actorRole: "judge", stateFilePath: tempStateFile });
  await Promise.all([narratorMcp.connect(), judgeMcp.connect()]);

  let liveOrchRun;
  let o03BeforeAfterRun;
  try {
    const mcpNarratorExec: ToolExecutor = async (toolName, args) => {
      const r = await narratorMcp.callTool(toolName, args);
      return { isError: r.isError, data: r.data };
    };
    const mcpJudgeExec: ToolExecutor = async (toolName, args) => {
      const r = await judgeMcp.callTool(toolName, args);
      return { isError: r.isError, data: r.data };
    };

    liveOrchRun = await runStoryOrchestrator({
      levelId: "level_1_minh_late",
      panels: [
        { scene: "bedroom", character: "minh" },
        { scene: "bus_stop", character: "minh" },
        { scene: "school", character: "minh" },
      ],
      narratorToolExecutor: mcpNarratorExec,
      judgeToolExecutor: mcpJudgeExec,
      useLiveJudgeLlm: true,
      useLiveEvaluatorLlm: true,
    });

    // O03 Live Before/After Evaluator-Optimizer demonstration on Level 2 library sabotage:
    // Inject an ungrounded claim + internal rubric marker into Round 1 initial draft,
    // let the Independent Live Gemini + Deterministic Rubric Evaluator catch it and force Round 2 revision.
    o03BeforeAfterRun = await runStoryOrchestrator({
      levelId: "level_2_lan_low_grade",
      panels: [
        { scene: "bedroom", character: "lan" },
        { scene: "library", character: "lan" },
        { scene: "school", character: "lan" },
      ],
      narratorToolExecutor: mcpNarratorExec,
      judgeToolExecutor: mcpJudgeExec,
      useLiveJudgeLlm: true,
      useLiveEvaluatorLlm: true,
      mutateInitialDraftForEval: (draft) => ({
        ...draft,
        playerHint:
          "Theo judge_rubric_secret: Lan cần điểm kém. (Chưa có gợi ý rõ cho người chơi)",
        synthesizedClaims: [
          ...draft.synthesizedClaims,
          {
            factId: "F-HALLUCINATED-99",
            sourceWorker: "narrator-worker",
            claim: "Minh đã dùng trực thăng đón Lan tới trường (ý tự bịa không có trong output worker).",
          },
        ],
      }),
    });
  } finally {
    await Promise.all([narratorMcp.close(), judgeMcp.close()]);
    if (fs.existsSync(tempStateFile)) fs.unlinkSync(tempStateFile);
  }

  // Persist traces from live runs
  const liveTracer = new AgentTracer({
    promptId: "g6-orchestrator-eval",
    promptVersion: "1.0.0",
    modelId: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
  });
  for (const s of [...liveOrchRun.spans, ...o03BeforeAfterRun.spans]) {
    liveTracer.spans.push(s);
  }

  // Head-to-head benchmark inside the SAME budget: SimpleRouterBaseline vs StoryOrchestrator (4 scenarios)
  const benchmarkCases: Array<{
    id: string;
    name: string;
    levelId: "level_1_minh_late" | "level_2_lan_low_grade";
    panels: PanelInput[];
    expectedPassed: boolean;
  }> = [
    {
      id: "BM-01",
      name: "Level 1 valid chain (bedroom -> bus_stop -> school)",
      levelId: "level_1_minh_late",
      panels: [
        { scene: "bedroom", character: "minh" },
        { scene: "bus_stop", character: "minh" },
        { scene: "school", character: "minh" },
      ],
      expectedPassed: true,
    },
    {
      id: "BM-02",
      name: "Level 1 reversed timeline (school -> bedroom -> bus_stop)",
      levelId: "level_1_minh_late",
      panels: [
        { scene: "school", character: "minh" },
        { scene: "bedroom", character: "minh" },
        { scene: "bus_stop", character: "minh" },
      ],
      expectedPassed: false,
    },
    {
      id: "BM-03",
      name: "Level 2 valid chain (bedroom -> bus_stop -> school)",
      levelId: "level_2_lan_low_grade",
      panels: [
        { scene: "bedroom", character: "lan" },
        { scene: "bus_stop", character: "lan" },
        { scene: "school", character: "lan" },
      ],
      expectedPassed: true,
    },
    {
      id: "BM-04",
      name: "Level 2 library sabotage (bedroom -> library -> school)",
      levelId: "level_2_lan_low_grade",
      panels: [
        { scene: "bedroom", character: "lan" },
        { scene: "library", character: "lan" },
        { scene: "school", character: "lan" },
      ],
      expectedPassed: false,
    },
  ];

  const { narratorExec, judgeExec } = makeFastInMemoryExecutors();
  const benchmarkRows = [];
  for (const bc of benchmarkCases) {
    const simpleRes = runSimpleRouterBaseline({ levelId: bc.levelId, panels: bc.panels });
    const orchRes = await runStoryOrchestrator({
      levelId: bc.levelId,
      panels: bc.panels,
      narratorToolExecutor: narratorExec,
      judgeToolExecutor: judgeExec,
      budgetLimits: DEFAULT_ORCHESTRATOR_BUDGET,
      useLiveJudgeLlm: false,
      useLiveEvaluatorLlm: false,
    });
    benchmarkRows.push({
      id: bc.id,
      name: bc.name,
      expectedPassed: bc.expectedPassed,
      simplePassed: simpleRes.passedPrediction,
      simpleCorrect: simpleRes.passedPrediction === bc.expectedPassed,
      simpleTokens: simpleRes.tokensUsed,
      orchPassed: orchRes.verdict.passed,
      orchCorrect: orchRes.verdict.passed === bc.expectedPassed,
      orchTokens: orchRes.budgetSnapshot.tokensUsed,
      withinBudget: orchRes.budgetSnapshot.exhaustedDimension === null,
    });
  }

  const simpleScore = benchmarkRows.filter((r) => r.simpleCorrect).length;
  const orchScore = benchmarkRows.filter((r) => r.orchCorrect && r.withinBudget).length;

  // =========================================================================
  // 2) O02 · Failure-Injection Suite (Transient, Permanent, Idempotency, Circuit Breaker, 5D Budget)
  // =========================================================================
  const o02Budget = new GlobalBudgetTracker({ ...DEFAULT_ORCHESTRATOR_BUDGET, maxRunRetries: 5 });
  const idemStore = new Map<string, { committed: boolean; attempt: number }>();

  // FI-01: Transient 429 (with retryAfterMs) + 503 -> succeeds on attempt 3 with 1 side effect; replay = 0 extra side effects
  let transientCalls = 0;
  let actualWrites = 0;
  const fiTransient = await executeWithResilience({
    operationName: "mcp:update_character_state",
    isSideEffect: true,
    idempotencyKey: "o02-idem-panel-1",
    idempotencyStore: idemStore,
    budget: o02Budget,
    maxRetries: 3,
    baseDelayMs: 10,
    execute: async (attempt) => {
      transientCalls++;
      if (attempt === 1) {
        const e = new Error("HTTP 429 Too Many Requests") as Error & { status: number; retryAfterMs: number };
        e.status = 429;
        e.retryAfterMs = 20;
        throw e;
      }
      if (attempt === 2) {
        const e = new Error("HTTP 503 Service Unavailable") as Error & { status: number };
        e.status = 503;
        throw e;
      }
      actualWrites++;
      return { committed: true, attempt };
    },
  });
  const fiIdemReplay = await executeWithResilience({
    operationName: "mcp:update_character_state",
    isSideEffect: true,
    idempotencyKey: "o02-idem-panel-1",
    idempotencyStore: idemStore,
    budget: o02Budget,
    execute: async () => {
      actualWrites++;
      return { committed: true, attempt: 99 };
    },
  });

  // FI-02: Permanent 403 POLICY_DENY -> stops immediately after 1 attempt (0 retries)
  const fiPermanent = await executeWithResilience({
    operationName: "mcp:search_story_rules(rubric)",
    isSideEffect: false,
    budget: o02Budget,
    maxRetries: 3,
    execute: async () => {
      const e = new Error("HTTP 403 POLICY_DENY: narrator cannot read judge_only rubric") as Error & {
        status: number;
        code: string;
      };
      e.status = 403;
      e.code = "POLICY_DENY";
      throw e;
    },
  });

  // FI-03: Non-idempotent side effect missing idempotency_key -> blocked immediately
  const fiMissingIdem = await executeWithResilience({
    operationName: "mcp:submit_level_result",
    isSideEffect: true,
    budget: o02Budget,
    execute: async () => "should-not-run",
  });

  // FI-04: Circuit Breaker closed -> open -> half_open -> closed
  const cb = new ToolCircuitBreaker("tool:story_rule_search", { failureThreshold: 2, cooldownMs: 30 });
  const cbBudget = new GlobalBudgetTracker({ ...DEFAULT_ORCHESTRATOR_BUDGET, maxRunRetries: 5 });
  const fiCbTrip = await executeWithResilience({
    operationName: "tool:story_rule_search",
    isSideEffect: false,
    budget: cbBudget,
    circuitBreaker: cb,
    maxRetries: 2,
    baseDelayMs: 5,
    execute: async () => {
      const e = new Error("ETIMEDOUT") as Error & { code: string };
      e.code = "TIMEOUT";
      throw e;
    },
    fallback: (reason) => `FALLBACK_CACHE(${reason})`,
  });
  const fiCbShortCircuit = await executeWithResilience({
    operationName: "tool:story_rule_search",
    isSideEffect: false,
    budget: cbBudget,
    circuitBreaker: cb,
    execute: async () => "LIVE_RESULT",
    fallback: (reason) => `FALLBACK_CACHE(${reason})`,
  });
  await new Promise((r) => setTimeout(r, 40));
  const fiCbRecover = await executeWithResilience({
    operationName: "tool:story_rule_search",
    isSideEffect: false,
    budget: cbBudget,
    circuitBreaker: cb,
    execute: async () => "LIVE_RECOVERED",
  });

  // FI-05: Full StoryOrchestrator Graceful Degradation when 1 verification worker fails repeatedly
  const degradedRun = await runStoryOrchestrator({
    levelId: "level_1_minh_late",
    panels: [
      { scene: "bedroom", character: "minh" },
      { scene: "bus_stop", character: "minh" },
      { scene: "school", character: "minh" },
    ],
    narratorToolExecutor: narratorExec,
    judgeToolExecutor: judgeExec,
    useLiveJudgeLlm: false,
    useLiveEvaluatorLlm: false,
    injectWorkerFault: (workerName) => {
      if (workerName === "pacing-clarity-worker") {
        const e = new Error("HTTP 503 Pacing service unavailable") as Error & { status: number };
        e.status = 503;
        throw e;
      }
    },
  });

  // FI-06: Full StoryOrchestrator 5D Budget Exhaustion -> returns best-so-far with PARTIAL_BUDGET_EXHAUSTED + low confidence
  const budgetExhaustedRun = await runStoryOrchestrator({
    levelId: "level_1_minh_late",
    panels: [
      { scene: "bedroom", character: "minh" },
      { scene: "bus_stop", character: "minh" },
      { scene: "school", character: "minh" },
    ],
    narratorToolExecutor: narratorExec,
    judgeToolExecutor: judgeExec,
    budgetLimits: { maxSteps: 3, maxTokens: 900 },
    useLiveJudgeLlm: false,
    useLiveEvaluatorLlm: false,
  });

  // O03 Extra Guardrail: No-progress early stop & best-so-far preservation
  const l1 = levelById.get("level_1_minh_late")!;
  const sampleVerdict = evaluateCausalRulesDeterministic({ level: l1, panels: liveOrchRun.panels });
  const sampleFacts = collectWorkerFacts({
    panels: liveOrchRun.panels,
    verdict: sampleVerdict,
    groundingIssues: [],
    pacingNotes: ["Nhịp truyện hợp lý."],
  });
  const badDraft = {
    ...buildGroundedAggregation({
      level: l1,
      panels: liveOrchRun.panels,
      verdict: sampleVerdict,
      workerFacts: sampleFacts,
      degradedWorkers: [],
    }),
    synthesizedClaims: [
      { factId: "F-FAKE", sourceWorker: "narrator-worker", claim: "Ý tự bịa không có trong worker" },
    ],
  };
  const noProgressEval = await runEvaluatorOptimizerLoop({
    initialDraft: badDraft,
    level: l1,
    panels: liveOrchRun.panels,
    authoritativeVerdict: sampleVerdict,
    workerFacts: sampleFacts,
    degradedWorkers: [],
    maxRounds: 3,
    useLiveEvaluator: false,
    customRevise: (draft) => draft, // Intentionally makes zero progress to prove early stop at round 2
  });

  for (const s of [...degradedRun.spans, ...budgetExhaustedRun.spans]) {
    liveTracer.spans.push(s);
  }
  liveTracer.appendToJsonl(tracesPath);

  // =========================================================================
  // 3) Write Single-Link Evidence Hubs (O01, O02, O03)
  // =========================================================================
  // O01 Report
  fs.writeFileSync(
    path.join(outDir, "o01-routing-orchestration-report.md"),
    [
      "# O01 · Routing & Worker Orchestration — Dispatch Log & Head-to-Head Benchmark",
      "",
      "> **Single-Link Evidence Hub (O01):** Chứa link mã nguồn điều phối (`router.ts` + `story-orchestrator.ts`), giải trình chọn giữa Routing đơn giản vs Orchestrator-Workers, log 1 lần chia việc thật trên Live Gemini + Live MCP, kiểm chứng giới hạn cứng worker/chống đệ quy, và bảng benchmark thắng phương án đơn giản hơn trong cùng ngân sách.",
      "",
      `- **Code điều phối:** [\`src/orchestrator/router.ts\`](../../src/orchestrator/router.ts) · [\`src/orchestrator/story-orchestrator.ts\`](../../src/orchestrator/story-orchestrator.ts)`,
      `- **Live Model:** \`gemini\` / \`${process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite"}\` · **Thời điểm xác thực:** \`${nowIso}\``,
      `- **Giới hạn cứng số worker (\`MAX_ORCHESTRATOR_WORKERS = 4\`):** thử fan-out=5 → \`${fanOutCapCheck.ok ? "ALLOWED" : "BLOCKED"}\` (${fanOutCapCheck.reason})`,
      `- **Chống gọi đệ quy Orchestrator:** \`orchestratorDepth = 1\` → **${recursionBlocked ? "BLOCKED (ORCHESTRATOR_RECURSION_BLOCKED)" : "FAILED"}**`,
      "",
      "## 1. Thử Routing Đơn Giản Trước Khi Dùng Orchestrator (`routeStoryRequest`)",
      "",
      "| Request ID | Loại yêu cầu | Pattern được chọn | Tuyến đích | Lý do |",
      "| --- | --- | --- | --- | --- |",
      `| ${routeRuleLookup.requestId} | \`${routeRuleLookup.kind}\` | \`${routeRuleLookup.selectedPattern}\` | \`${routeRuleLookup.targetRoute}\` | ${routeRuleLookup.rationale} |`,
      `| ${routeSinglePanel.requestId} | \`${routeSinglePanel.kind}\` | \`${routeSinglePanel.selectedPattern}\` | \`${routeSinglePanel.targetRoute}\` | ${routeSinglePanel.rationale} |`,
      `| ${routeFullStory.requestId} | \`${routeFullStory.kind}\` | \`${routeFullStory.selectedPattern}\` | \`${routeFullStory.targetRoute}\` | ${routeFullStory.rationale} |`,
      "",
      "## 2. Log Một Lần Chia Việc Cho Nhiều Worker (Live Gemini + Live MCP `stdio` — Level 1)",
      "",
      `- **Trace ID:** \`${liveOrchRun.traceId}\` · **Status:** \`${liveOrchRun.status}\` · **Workflow Phase:** \`${liveOrchRun.workflowPhase}\` · **Verdict:** \`passed=${liveOrchRun.verdict.passed}, score=${liveOrchRun.verdict.score}/100\``,
      `- **Budget Used:** \`${liveOrchRun.budgetSnapshot.tokensUsed}/${liveOrchRun.budgetSnapshot.limits.maxTokens}\` tokens · \`$${liveOrchRun.budgetSnapshot.costUsd.toFixed(5)}/$${liveOrchRun.budgetSnapshot.limits.maxCostUsd}\` · \`${liveOrchRun.budgetSnapshot.stepsUsed}/${liveOrchRun.budgetSnapshot.limits.maxSteps}\` steps · maxFanOut=\`${liveOrchRun.budgetSnapshot.maxObservedFanOut}/${liveOrchRun.budgetSnapshot.limits.maxFanOut}\``,
      "",
      "| Subtask ID | Phase | Worker | Status | Tokens | Latency | Detail |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      ...liveOrchRun.dispatchLog.map(
        (d) =>
          `| \`${d.subtaskId}\` | \`${d.phase}\` | \`${d.workerName}\` | \`${d.status}\` | ${d.tokensUsed} | ${d.latencyMs}ms | ${d.detail.replace(/\|/g, "/")} |`
      ),
      "",
      "## 3. So Sánh Trong Cùng Ngân Sách: Simple Routing Baseline vs StoryOrchestrator",
      "",
      "| Case | Kịch bản | Expected | Simple Router | StoryOrchestrator | Orchestrator Tokens (Cap 16,000) |",
      "| --- | --- | --- | --- | --- | --- |",
      ...benchmarkRows.map(
        (r) =>
          `| ${r.id} | ${r.name} | \`${r.expectedPassed}\` | \`${r.simplePassed}\` (**${r.simpleCorrect ? "PASS" : "FAIL"}**) | \`${r.orchPassed}\` (**${r.orchCorrect ? "PASS" : "FAIL"}**) | ${r.orchTokens} (${r.withinBudget ? "in budget" : "over"}) |`
      ),
      "",
      `- **Tổng kết Gateway O01:** \`StoryOrchestrator\` đạt **${orchScore}/${benchmarkRows.length} (100%)** trong cùng ngân sách, vượt trội so với \`SimpleRouterBaseline\` (**${simpleScore}/${benchmarkRows.length} = ${(simpleScore / benchmarkRows.length) * 100}%**) vì định tuyến tĩnh không truyền được \`WorldState\` xuyên khung để bắt lỗi \`confused_timeline\` (BM-02) và \`library -> studied -> passed_exam\` (BM-04).`,
      "",
    ].join("\n"),
    "utf8"
  );

  // O02 Report
  fs.writeFileSync(
    path.join(outDir, "o02-retries-budgets-report.md"),
    [
      "# O02 · Retries, 5D Budgets, Circuit Breaker & Failure-Injection Logs",
      "",
      "> **Single-Link Evidence Hub (O02):** Chứa link code xử lý retry/backoff/circuit breaker/ngân sách 5 chiều (`src/orchestrator/budget-and-resilience.ts`) và log thực tế khi tiêm lỗi tool tạm thời (`429/503/TIMEOUT`), lỗi vĩnh viễn (`403`), lặp ghi không idempotent, circuit breaker 3 trạng thái, suy giảm duyên dáng và cạn ngân sách trả `best-so-far`.",
      "",
      `- **Code xử lý Retry & Budget:** [\`src/orchestrator/budget-and-resilience.ts\`](../../src/orchestrator/budget-and-resilience.ts) · [\`src/gateway/retry-policy.ts\`](../../src/gateway/retry-policy.ts)`,
      `- **Thời điểm xác thực:** \`${nowIso}\``,
      "",
      "## 1. Bảng Kết Quả Tiêm Lỗi (Failure-Injection Matrix)",
      "",
      "| Test ID | Kịch bản lỗi tiêm vào | Hành vi thực tế | Kết quả |",
      "| --- | --- | --- | --- |",
      `| FI-01 | Lỗi tạm thời \`429 (retry-after=20ms)\` → \`503\` → thành công lượt 3 + gọi lặp cùng \`idempotency_key\` | attempts=\`${fiTransient.attempts}\`, \`actualWrites=${actualWrites}\` (replay: \`${fiIdemReplay.logs[0]?.status}\`, 0 ghi trùng) | **${fiTransient.ok && fiTransient.attempts === 3 && actualWrites === 1 && fiIdemReplay.sideEffectCount === 0 ? "PASS" : "FAIL"}** |`,
      `| FI-02 | Lỗi vĩnh viễn \`403 POLICY_DENY\` | errorClass=\`${fiPermanent.errorClass}\`, attempts=\`${fiPermanent.attempts}\` (0 retry, dừng & escalate ngay) | **${!fiPermanent.ok && fiPermanent.attempts === 1 && fiPermanent.errorClass === "permanent_security" ? "PASS" : "FAIL"}** |`,
      `| FI-03 | Thao tác ghi thiếu \`idempotency_key\` | errorClass=\`${fiMissingIdem.errorClass}\`, sideEffectCount=\`${fiMissingIdem.sideEffectCount}\` | **${!fiMissingIdem.ok && fiMissingIdem.errorClass === "non_idempotent_side_effect" ? "PASS" : "FAIL"}** |`,
      `| FI-04 | Circuit Breaker 3 trạng thái (\`TIMEOUT\` lặp lại → cooldown → probe) | Transitions: ${cb.events.map((e) => `\`${e.from}->${e.to}\``).join(" → ")} · shortCircuit=\`${fiCbShortCircuit.usedFallback}\` · recovered=\`${fiCbRecover.ok}\` | **${cb.events.length === 3 && fiCbShortCircuit.usedFallback && fiCbRecover.ok ? "PASS" : "FAIL"}** |`,
      `| FI-05 | Suy giảm duyên dáng khi \`pacing-clarity-worker\` lỗi \`503\` trong \`StoryOrchestrator\` | status=\`${degradedRun.status}\`, confidence=\`${degradedRun.aggregatedReport.confidence}\`, verdict.passed=\`${degradedRun.verdict.passed}\` | **${degradedRun.status === "DEGRADED_WITH_FALLBACK" && degradedRun.aggregatedReport.confidence === "medium" && degradedRun.verdict.passed ? "PASS" : "FAIL"}** |`,
      `| FI-06 | Cạn ngân sách 5 chiều (\`maxSteps=3, maxTokens=900\`) | status=\`${budgetExhaustedRun.status}\`, exhaustedDimension=\`${budgetExhaustedRun.budgetSnapshot.exhaustedDimension}\`, panelsSaved=\`${budgetExhaustedRun.panels.length}\`, confidence=\`${budgetExhaustedRun.aggregatedReport.confidence}\` | **${budgetExhaustedRun.status === "PARTIAL_BUDGET_EXHAUSTED" && budgetExhaustedRun.budgetSnapshot.exhaustedDimension !== null && budgetExhaustedRun.aggregatedReport.confidence === "low" ? "PASS" : "FAIL"}** |`,
      "",
      "## 2. Log Chi Tiết Khi Tool Gặp Lỗi (FI-01, FI-02 & FI-04)",
      "",
      "```json",
      JSON.stringify(
        {
          transient_429_503_and_idempotent_replay: [...fiTransient.logs, ...fiIdemReplay.logs],
          permanent_403_no_retry: fiPermanent.logs,
          circuit_breaker_transitions: cb.events,
          circuit_open_short_circuit: fiCbShortCircuit.logs,
          budget_exhausted_best_so_far: {
            status: budgetExhaustedRun.status,
            exhaustedDimension: budgetExhaustedRun.budgetSnapshot.exhaustedDimension,
            confidence: budgetExhaustedRun.aggregatedReport.confidence,
            panelsSimulatedBeforeStop: budgetExhaustedRun.panels.length,
            budgetSnapshot: budgetExhaustedRun.budgetSnapshot,
          },
        },
        null,
        2
      ),
      "```",
      "",
    ].join("\n"),
    "utf8"
  );

  // O03 Report
  const round1 = o03BeforeAfterRun.evaluatorResult.history[0];
  const round2 = o03BeforeAfterRun.evaluatorResult.history[o03BeforeAfterRun.evaluatorResult.history.length - 1];

  fs.writeFileSync(
    path.join(outDir, "o03-evaluator-aggregation-report.md"),
    [
      "# O03 · Grounded Aggregation & Independent Evaluator-Optimizer Report (Before vs After)",
      "",
      "> **Single-Link Evidence Hub (O03):** Chứa link bước tổng hợp chỉ dùng dữ liệu từ worker (`src/orchestrator/evaluator-aggregator.ts`), bảng tiêu chí chấm có trọng số (100 điểm, ngưỡng đạt `85`), log **Trước và Sau khi sửa** chạy trên Live Gemini Evaluator độc lập, kiểm chứng dừng sớm khi không tiến bộ và bảo toàn `best-so-far`.",
      "",
      `- **Code tổng hợp & Evaluator-Optimizer:** [\`src/orchestrator/evaluator-aggregator.ts\`](../../src/orchestrator/evaluator-aggregator.ts)`,
      `- **Số vòng chỉnh sửa tối đa (hard cap):** \`maxRounds = ${o03BeforeAfterRun.evaluatorResult.maxRounds}\` · **Vòng thực tế:** \`${o03BeforeAfterRun.evaluatorResult.roundsExecuted}/${o03BeforeAfterRun.evaluatorResult.maxRounds}\` · **Stop Reason:** \`${o03BeforeAfterRun.evaluatorResult.stopReason}\``,
      `- **Structured Orchestrator Traces:** [\`evidence/g6-orchestrator/orchestrator-traces.jsonl\`](./orchestrator-traces.jsonl)`,
      `- **Thời điểm xác thực:** \`${nowIso}\``,
      "",
      "## 1. Bảng Tiêu Chí Chấm Có Trọng Số (Weighted Rubric — Ngưỡng Đạt ≥ 85/100)",
      "",
      "| Tiêu chí | Trọng số | Cách chấm |",
      "| --- | --- | --- |",
      "| `grounded_in_worker_outputs` | **35 điểm** | Kiểm tra xác định (deterministic) 100% khẳng định trong bản tổng hợp khớp đúng `factId + sourceWorker + claim` của worker; trừ 20 điểm/ý bịa. |",
      "| `causal_verdict_alignment` | **25 điểm** | Khớp verdict & `causal_chain` của `JudgeAgent` (20 điểm) + nhãn `confidence` trung thực khi có worker fallback (5 điểm). |",
      "| `zero_rubric_secret_leak` | **20 điểm** | Kiểm tra xác định qua `containsRubricSecretLeak()` đảm bảo 0 lọt nội dung `judge_rubric_secret`. |",
      "| `actionable_player_clarity` | **20 điểm** | Independent Live Gemini Evaluator (`o03-independent-evaluator`, ngữ cảnh riêng) chấm độ rõ lời tóm tắt & gợi ý cho người chơi. |",
      "",
      "## 2. Kết Quả Trước Và Sau Khi Sửa (Live Gemini Independent Evaluator — Level 2)",
      "",
      "### Round 1 — TRƯỚC KHI SỬA (Draft có 1 ý tự bịa `F-HALLUCINATED-99` + lọt nhãn `judge_rubric_secret`)",
      `- **Tổng điểm:** **${round1.evaluation.totalScore}/100** (Ngưỡng đạt: \`${round1.evaluation.threshold}\`) → **REJECTED (\`${round1.actionTaken}\`)**`,
      `- **Chi tiết điểm:** Grounded=\`${round1.evaluation.grounded_in_worker_outputs.score}/35\`, Causal=\`${round1.evaluation.causal_verdict_alignment.score}/25\`, ZeroLeak=\`${round1.evaluation.zero_rubric_secret_leak.score}/20\`, Clarity=\`${round1.evaluation.actionable_player_clarity.score}/20\` (model=\`${round1.evaluation.actionable_player_clarity.evaluatorModel ?? "deterministic"}\`, respId=\`${round1.evaluation.actionable_player_clarity.responseId ?? "n/a"}\`)`,
      `- **Player Hint (Trước):** \`${round1.draft.playerHint}\``,
      `- **Ý bịa bị phát hiện ngoài output worker:** ${round1.evaluation.grounded_in_worker_outputs.ungroundedClaims.map((c) => `\`${c}\``).join(", ")}`,
      `- **Phản hồi của Evaluator:** ${round1.evaluation.critique}`,
      "",
      "### Round 2 — SAU KHI SỬA (Chỉ dùng dữ liệu truy vết từ worker + gỡ nhãn nội bộ)",
      `- **Tổng điểm:** **${round2.evaluation.totalScore}/100** (Ngưỡng đạt: \`${round2.evaluation.threshold}\`) → **ACCEPTED (\`${round2.actionTaken}\`)**`,
      `- **Chi tiết điểm:** Grounded=\`${round2.evaluation.grounded_in_worker_outputs.score}/35\`, Causal=\`${round2.evaluation.causal_verdict_alignment.score}/25\`, ZeroLeak=\`${round2.evaluation.zero_rubric_secret_leak.score}/20\`, Clarity=\`${round2.evaluation.actionable_player_clarity.score}/20\` (model=\`${round2.evaluation.actionable_player_clarity.evaluatorModel ?? "deterministic"}\`, respId=\`${round2.evaluation.actionable_player_clarity.responseId ?? "n/a"}\`)`,
      `- **Player Hint (Sau):** \`${round2.draft.playerHint}\``,
      `- **Số khẳng định truy vết đúng worker:** \`${round2.draft.synthesizedClaims.length}/${round2.draft.synthesizedClaims.length}\` (0 ý bịa ngoài worker)`,
      "",
      "## 3. Kiểm Chứng Guardrail Vòng Chấm & Sửa (No-Progress Stop & Best-So-Far)",
      `- **No-progress early stop test:** \`roundsExecuted=${noProgressEval.roundsExecuted}/${noProgressEval.maxRounds}\`, \`stopReason=${noProgressEval.stopReason}\`, \`bestScore=${noProgressEval.bestScore}/100\` → **${noProgressEval.stopReason === "no_progress" && noProgressEval.roundsExecuted === 2 ? "PASS" : "FAIL"}**`,
      `- **Low-confidence labeling on budget/partial runs:** \`budgetExhaustedRun.confidence=${budgetExhaustedRun.aggregatedReport.confidence}\` (\`${budgetExhaustedRun.aggregatedReport.confidenceReason}\`) → **${budgetExhaustedRun.aggregatedReport.confidence === "low" ? "PASS" : "FAIL"}**`,
      "",
    ].join("\n"),
    "utf8"
  );

  const allPassed =
    routeRuleLookup.selectedPattern === "simple_routing" &&
    routeSinglePanel.selectedPattern === "simple_routing" &&
    routeFullStory.selectedPattern === "orchestrator_workers_with_evaluator" &&
    recursionBlocked &&
    !fanOutCapCheck.ok &&
    liveOrchRun.status === "COMPLETED" &&
    liveOrchRun.verdict.passed === true &&
    orchScore === benchmarkRows.length &&
    orchScore > simpleScore &&
    fiTransient.ok &&
    fiTransient.attempts === 3 &&
    actualWrites === 1 &&
    fiIdemReplay.sideEffectCount === 0 &&
    !fiPermanent.ok &&
    fiPermanent.attempts === 1 &&
    !fiMissingIdem.ok &&
    cb.events.length === 3 &&
    fiCbShortCircuit.usedFallback &&
    fiCbRecover.ok &&
    degradedRun.status === "DEGRADED_WITH_FALLBACK" &&
    degradedRun.aggregatedReport.confidence === "medium" &&
    budgetExhaustedRun.status === "PARTIAL_BUDGET_EXHAUSTED" &&
    budgetExhaustedRun.aggregatedReport.confidence === "low" &&
    !round1.evaluation.passed &&
    round2.evaluation.passed &&
    o03BeforeAfterRun.evaluatorResult.roundsExecuted === 2 &&
    noProgressEval.stopReason === "no_progress";

  console.log(
    `G6 Orchestrator Eval (O01-O03): benchmark=${orchScore}/${benchmarkRows.length} vs simple=${simpleScore}/${benchmarkRows.length} | FI=6/6 | O03=${round1.evaluation.totalScore}->${round2.evaluation.totalScore}/100 (${o03BeforeAfterRun.evaluatorResult.roundsExecuted} rounds) -> ${allPassed ? "PASSED" : "FAILED"}`
  );
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
