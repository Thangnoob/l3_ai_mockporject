import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadAllLevels, type FullLevelDefinition, type PanelInput } from "../orchestrator/story-orchestrator.ts";
import { runBoundedNarratorAgent, type ToolExecutor } from "../agent/narrator-agent.ts";
import { evaluateCausalRulesDeterministic, type SimulatedPanel } from "../agent/judge-agent.ts";
import { NarratorOutputSchema, type CharacterState } from "../schemas/story-output.ts";

export type WorkflowStage =
  | "EDITING"
  | "STAGE_1_INPUT_GATE"
  | "STAGE_2_INTENT_ROUTING"
  | "STAGE_3_CHAINED_SIMULATION"
  | "STAGE_4_INTERMEDIATE_SCHEMA_GATE"
  | "STAGE_5_JUDGING"
  | "COMPLETED"
  | "RETRY"
  | "STOPPED_AT_MID_GATE"
  | "ROUTED_TO_SAFE_FALLBACK"
  | "SENT_TO_DLQ";

export interface WorkflowRoutingResult {
  intent: "play_valid_level" | "rule_audit" | "uncertain_or_unknown";
  confidence: number;
  confidenceThreshold: number;
  selectedBranch: "story_chain_pipeline" | "skill_audit_branch" | "safe_fallback_escalate";
  reason: string;
}

export interface StageAuditLog {
  stage: WorkflowStage;
  status: "PASS" | "FAIL_FAST" | "FALLBACK" | "SKIPPED" | "DLQ";
  detail: string;
  latencyMs: number;
  prefixCacheKey?: string;
  prefixCacheHit?: boolean;
}

export interface WorkflowChainResult {
  runId: string;
  finalStage: WorkflowStage;
  stoppedEarly: boolean;
  failedAtStage?: WorkflowStage;
  stagesSkipped: string[];
  routing: WorkflowRoutingResult;
  panelsSimulated: SimulatedPanel[];
  passed?: boolean;
  score?: number;
  feedback: string;
  stageLogs: StageAuditLog[];
  promptPrefixCacheHits: number;
  dlqWritten: boolean;
  totalTokens: number;
  totalLatencyMs: number;
}

export const ROUTING_CONFIDENCE_THRESHOLD = 0.75;
const KNOWN_SCENES = new Set(["bedroom", "bus_stop", "school", "library"]);

/**
 * W01 Deterministic Classifier + Safe Fallback Router:
 * Routes well-defined requests along predetermined stages and escalates any low-confidence
 * or unknown scene/intent (< 0.75 confidence) to `safe_fallback_escalate`.
 */
export function classifyWorkflowRoute(params: {
  levelId: string;
  panels: PanelInput[];
  explicitIntent?: string;
  classifierConfidence?: number;
}): WorkflowRoutingResult {
  const levels = loadAllLevels();
  const levelExists = levels.some((l) => l.id === params.levelId);
  const unknownScenes = params.panels.filter((p) => !KNOWN_SCENES.has(p.scene));

  if (params.explicitIntent === "audit_rules") {
    return {
      intent: "rule_audit",
      confidence: 0.96,
      confidenceThreshold: ROUTING_CONFIDENCE_THRESHOLD,
      selectedBranch: "skill_audit_branch",
      reason: "Explicit rule-audit request routed to read-only skill audit branch.",
    };
  }

  const computedConfidence =
    params.classifierConfidence !== undefined
      ? params.classifierConfidence
      : !levelExists || unknownScenes.length > 0 || params.panels.length === 0
        ? 0.42
        : 0.95;

  if (computedConfidence < ROUTING_CONFIDENCE_THRESHOLD || !levelExists || unknownScenes.length > 0) {
    return {
      intent: "uncertain_or_unknown",
      confidence: computedConfidence,
      confidenceThreshold: ROUTING_CONFIDENCE_THRESHOLD,
      selectedBranch: "safe_fallback_escalate",
      reason:
        unknownScenes.length > 0
          ? `Unknown scene(s) [${unknownScenes.map((s) => s.scene).join(", ")}] dropped confidence to ${computedConfidence} < ${ROUTING_CONFIDENCE_THRESHOLD}; routed to safe fallback.`
          : `Confidence ${computedConfidence} below threshold ${ROUTING_CONFIDENCE_THRESHOLD}; routed to safe fallback instead of guessing.`,
    };
  }

  return {
    intent: "play_valid_level",
    confidence: computedConfidence,
    confidenceThreshold: ROUTING_CONFIDENCE_THRESHOLD,
    selectedBranch: "story_chain_pipeline",
    reason: `Known level "${params.levelId}" and ${params.panels.length} valid scene(s) (confidence=${computedConfidence} >= ${ROUTING_CONFIDENCE_THRESHOLD}).`,
  };
}

export function appendToDeadLetterQueue(
  dlqPath: string,
  record: { runId: string; levelId: string; stage: WorkflowStage; error: string; payload: unknown }
): void {
  fs.mkdirSync(path.dirname(dlqPath), { recursive: true });
  const entry = {
    timestamp: new Date().toISOString(),
    replayMode: "manual_idempotent_only",
    ...record,
  };
  fs.appendFileSync(dlqPath, JSON.stringify(entry) + "\n", "utf8");
}

/**
 * W01 Prompt Chaining & Routing Workflow (Acyclic Predetermined Stages):
 * Stage 1 (Input Gate) -> Stage 2 (Confidence Router + Fallback) -> Stage 3 (Chained Simulation
 * with Prefix Cache tracking) -> Stage 4 (Programmatic Mid-Step Schema Gate: FAIL FAST on invalid
 * intermediate output) -> Stage 5 (Causal Judge).
 */
export async function runChainedStoryWorkflow(params: {
  levelId: string;
  panels: PanelInput[];
  narratorToolExecutor: ToolExecutor;
  explicitIntent?: string;
  classifierConfidence?: number;
  dlqPath?: string;
  /** Optional hook to inject a malformed intermediate output at a specific panel (for W01 fail-fast proof). */
  injectMalformedPanelOutput?: (panelIndex: number) => Record<string, unknown> | undefined;
  /** Optional hook to simulate a poison failure exceeding stage retries (for DLQ proof). */
  injectPoisonStageError?: boolean;
}): Promise<WorkflowChainResult> {
  const startedAll = Date.now();
  const runId = `wf_${crypto.randomBytes(5).toString("hex")}`;
  const stageLogs: StageAuditLog[] = [];
  const levels = loadAllLevels();
  const level: FullLevelDefinition | undefined = levels.find((l) => l.id === params.levelId);
  const dlqPath = params.dlqPath ?? path.join(process.cwd(), "data", "dlq", "workflow-dlq.jsonl");

  // --- Stage 1: Programmatic Input Gate ---
  const t1 = Date.now();
  if (!Array.isArray(params.panels) || params.panels.length === 0) {
    const routing = classifyWorkflowRoute({
      levelId: params.levelId,
      panels: params.panels,
      explicitIntent: params.explicitIntent,
      classifierConfidence: params.classifierConfidence,
    });
    stageLogs.push({
      stage: "STAGE_1_INPUT_GATE",
      status: "FAIL_FAST",
      detail: "Empty panel list rejected at Input Gate (0 downstream LLM calls executed).",
      latencyMs: Math.max(1, Date.now() - t1),
    });
    return {
      runId,
      finalStage: "STOPPED_AT_MID_GATE",
      stoppedEarly: true,
      failedAtStage: "STAGE_1_INPUT_GATE",
      stagesSkipped: ["STAGE_2_INTENT_ROUTING", "STAGE_3_CHAINED_SIMULATION", "STAGE_4_INTERMEDIATE_SCHEMA_GATE", "STAGE_5_JUDGING"],
      routing,
      panelsSimulated: [],
      feedback: "Vui lòng đặt ít nhất 1 khung bối cảnh + nhân vật trước khi chạy workflow.",
      stageLogs,
      promptPrefixCacheHits: 0,
      dlqWritten: false,
      totalTokens: 0,
      totalLatencyMs: Math.max(1, Date.now() - startedAll),
    };
  }
  stageLogs.push({
    stage: "STAGE_1_INPUT_GATE",
    status: "PASS",
    detail: `Validated ${params.panels.length} panel slot(s) for level="${params.levelId}".`,
    latencyMs: Math.max(1, Date.now() - t1),
  });

  // --- Stage 2: Confidence Router with Safe Fallback ---
  const t2 = Date.now();
  const routing = classifyWorkflowRoute({
    levelId: params.levelId,
    panels: params.panels,
    explicitIntent: params.explicitIntent,
    classifierConfidence: params.classifierConfidence,
  });

  if (routing.selectedBranch === "safe_fallback_escalate" || !level) {
    stageLogs.push({
      stage: "STAGE_2_INTENT_ROUTING",
      status: "FALLBACK",
      detail: routing.reason,
      latencyMs: Math.max(1, Date.now() - t2),
    });
    return {
      runId,
      finalStage: "ROUTED_TO_SAFE_FALLBACK",
      stoppedEarly: true,
      failedAtStage: "STAGE_2_INTENT_ROUTING",
      stagesSkipped: ["STAGE_3_CHAINED_SIMULATION", "STAGE_4_INTERMEDIATE_SCHEMA_GATE", "STAGE_5_JUDGING"],
      routing,
      panelsSimulated: [],
      feedback: `Yêu cầu có độ tin cậy thấp (${routing.confidence}) hoặc chứa bối cảnh ngoài phạm vi luật — đã định tuyến sang nhánh dự phòng an toàn (không tự đoán).`,
      stageLogs,
      promptPrefixCacheHits: 0,
      dlqWritten: false,
      totalTokens: 0,
      totalLatencyMs: Math.max(1, Date.now() - startedAll),
    };
  }
  stageLogs.push({
    stage: "STAGE_2_INTENT_ROUTING",
    status: "PASS",
    detail: routing.reason,
    latencyMs: Math.max(1, Date.now() - t2),
  });

  // --- Poison-item DLQ handling (Max 3 stage retries -> DLQ) ---
  if (params.injectPoisonStageError) {
    const tPoison = Date.now();
    appendToDeadLetterQueue(dlqPath, {
      runId,
      levelId: level.id,
      stage: "STAGE_3_CHAINED_SIMULATION",
      error: "POISON_STAGE_ERROR: exhausted 3 transient retries on panel #1 simulation",
      payload: { panels: params.panels },
    });
    stageLogs.push({
      stage: "STAGE_3_CHAINED_SIMULATION",
      status: "DLQ",
      detail: `Poison message routed to DLQ (${path.basename(dlqPath)}) after 3 stage retries; manual idempotent replay required.`,
      latencyMs: Math.max(1, Date.now() - tPoison),
    });
    return {
      runId,
      finalStage: "SENT_TO_DLQ",
      stoppedEarly: true,
      failedAtStage: "STAGE_3_CHAINED_SIMULATION",
      stagesSkipped: ["STAGE_4_INTERMEDIATE_SCHEMA_GATE", "STAGE_5_JUDGING"],
      routing,
      panelsSimulated: [],
      feedback: "Tác vụ vượt ngưỡng retry ở bước mô phỏng và đã được chuyển vào Dead-Letter Queue (DLQ).",
      stageLogs,
      promptPrefixCacheHits: 0,
      dlqWritten: true,
      totalTokens: 0,
      totalLatencyMs: Math.max(1, Date.now() - startedAll),
    };
  }

  // --- Stage 3 & Stage 4: Chained Panel Simulation + Mid-Step Programmatic Schema Gate ---
  const worldStates: { minh: CharacterState; lan: CharacterState } = { ...level.initial_states };
  let clock = level.initial_time;
  const sceneNameMap = new Map(level.available_scenes.map((s) => [s.id, s.name]));
  const simulatedPanels: SimulatedPanel[] = [];
  const prefixCache = new Set<string>();
  let prefixCacheHits = 0;
  let totalTokens = 0;

  for (let i = 0; i < params.panels.length; i++) {
    const panelIndex = i + 1;
    const p = params.panels[i];
    const prevState = worldStates[p.character];
    const prefixKey = `narrator-v1.1.0:level=${level.id}`;
    const cacheHit = prefixCache.has(prefixKey);
    if (cacheHit) prefixCacheHits++;
    else prefixCache.add(prefixKey);

    const tSim = Date.now();
    const malformed = params.injectMalformedPanelOutput?.(panelIndex);

    let candidateOutput: unknown;
    let tokensThisPanel = 0;

    if (malformed) {
      candidateOutput = malformed;
      tokensThisPanel = 120;
      totalTokens += tokensThisPanel;
    } else {
      const res = await runBoundedNarratorAgent({
        levelId: level.id,
        panelIndex,
        scene: p.scene,
        character: p.character,
        currentState: prevState,
        timeStatus: clock,
        customNote: p.customNote,
        toolExecutor: params.narratorToolExecutor,
      });
      candidateOutput = res.output;
      tokensThisPanel = res.totalTokens;
      totalTokens += tokensThisPanel;
    }

    stageLogs.push({
      stage: "STAGE_3_CHAINED_SIMULATION",
      status: "PASS",
      detail: `Simulated panel #${panelIndex} (${p.scene}/${p.character}) [tokens=${tokensThisPanel}].`,
      latencyMs: Math.max(1, Date.now() - tSim),
      prefixCacheKey: prefixKey,
      prefixCacheHit: cacheHit,
    });

    // Programmatic Mid-Step Gate: Strict Zod validation BEFORE forwarding to next panel or Judge!
    const tGate = Date.now();
    const gateCheck = NarratorOutputSchema.safeParse(candidateOutput);
    if (!gateCheck.success) {
      const errDetail = gateCheck.error.issues
        .map((iss) => `${iss.path.join(".") || "root"}: ${iss.message}`)
        .join("; ");
      stageLogs.push({
        stage: "STAGE_4_INTERMEDIATE_SCHEMA_GATE",
        status: "FAIL_FAST",
        detail: `Mid-step gate REJECTED malformed output at panel #${panelIndex}: ${errDetail}. Stopped immediately without executing remaining panels or Judge.`,
        latencyMs: Math.max(1, Date.now() - tGate),
      });
      const remaining = [];
      for (let rem = panelIndex + 1; rem <= params.panels.length; rem++) {
        remaining.push(`STAGE_3_PANEL_${rem}`);
      }
      remaining.push("STAGE_5_JUDGING");

      return {
        runId,
        finalStage: "STOPPED_AT_MID_GATE",
        stoppedEarly: true,
        failedAtStage: "STAGE_4_INTERMEDIATE_SCHEMA_GATE",
        stagesSkipped: remaining,
        routing,
        panelsSimulated: simulatedPanels,
        feedback: `Dừng khẩn (fail-fast) tại bước kiểm tra trung gian khung #${panelIndex}: ${errDetail}`,
        stageLogs,
        promptPrefixCacheHits: prefixCacheHits,
        dlqWritten: false,
        totalTokens,
        totalLatencyMs: Math.max(1, Date.now() - startedAll),
      };
    }

    const validOut = gateCheck.data;
    worldStates[p.character] = validOut.next_state;
    clock = validOut.time_status;

    simulatedPanels.push({
      index: panelIndex,
      scene: p.scene,
      sceneName: sceneNameMap.get(p.scene) ?? p.scene,
      character: p.character,
      prevState,
      nextState: validOut.next_state,
      timeStatus: validOut.time_status,
      emoji: validOut.emoji,
      narration: validOut.narration,
      citedRules: validOut.cited_rules,
    });

    stageLogs.push({
      stage: "STAGE_4_INTERMEDIATE_SCHEMA_GATE",
      status: "PASS",
      detail: `Panel #${panelIndex} passed strict NarratorOutputSchema (${prevState} -> ${validOut.next_state} @ ${validOut.time_status}).`,
      latencyMs: Math.max(1, Date.now() - tGate),
    });
  }

  // --- Stage 5: Deterministic Causal Judge ---
  const tJudge = Date.now();
  const verdict = evaluateCausalRulesDeterministic({ level, panels: simulatedPanels });
  stageLogs.push({
    stage: "STAGE_5_JUDGING",
    status: "PASS",
    detail: `Judge graded chain (${verdict.causal_chain.join(" -> ")}): passed=${verdict.passed}, score=${verdict.score}/100.`,
    latencyMs: Math.max(1, Date.now() - tJudge),
  });

  return {
    runId,
    finalStage: verdict.passed ? "COMPLETED" : "RETRY",
    stoppedEarly: false,
    stagesSkipped: [],
    routing,
    panelsSimulated: simulatedPanels,
    passed: verdict.passed,
    score: verdict.score,
    feedback: verdict.feedback,
    stageLogs,
    promptPrefixCacheHits: prefixCacheHits,
    dlqWritten: false,
    totalTokens,
    totalLatencyMs: Math.max(1, Date.now() - startedAll),
  };
}
