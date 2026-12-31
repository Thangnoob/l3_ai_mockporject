import crypto from "node:crypto";
import { buildNarratorPrompt, loadStoryRules } from "../prompts/prompt-builder.ts";
import { callLlm } from "../llm/client.ts";
import { NarratorOutputSchema, type CharacterState, type NarratorOutput } from "../schemas/story-output.ts";
import { NARRATOR_AGENT_CONFIG, type AgentRuntimeConfig } from "./runtime-config.ts";
import { createDefaultStorytellerHooks, type HookEngine } from "./hooks.ts";
import { ContextManager, type ToolResultBlock } from "./context-manager.ts";
import { StoryStateStore, type PersistedStoryState } from "./state-store.ts";
import { runRuleConsistencySubagent } from "./subagents/rule-consistency-subagent.ts";
import { AgentTracer, type FailureTaxonomyTag } from "../observability/tracer.ts";

export type StopReason =
  | "tool_use"
  | "end_turn"
  | "max_tokens"
  | "pause_turn"
  | "refusal"
  | "stop_sequence";

export interface ModelToolCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ModelTurnStep {
  stopReason: StopReason;
  tokensUsed: number;
  toolCalls?: ModelToolCall[];
  finalOutput?: NarratorOutput;
  rawText?: string;
}

export type ToolExecutor = (
  toolName: string,
  args: Record<string, unknown>
) => Promise<{ isError: boolean; data: Record<string, unknown> }>;

export interface NarratorRunResult {
  status:
    | "COMPLETED"
    | "PARTIAL_MAX_TURNS"
    | "PARTIAL_BUDGET_EXCEEDED"
    | "PARTIAL_DEADLINE"
    | "STOPPED_LOOP_DETECTED"
    | "STOPPED_OSCILLATION"
    | "ESCALATED_REFUSAL"
    | "ESCALATED_MAX_TOKENS"
    | "BLOCKED_BY_HOOK";
  turnsExecuted: number;
  totalTokens: number;
  output?: NarratorOutput;
  newState: CharacterState;
  newTime: string;
  traceId: string;
  failureTags: FailureTaxonomyTag[];
  toolResultBatches: ToolResultBlock[][];
  note: string;
}

/**
 * A01 Bounded Narrator Agent Loop:
 * Simulates a single comic panel (Scene + Character + previous WorldState):
 * 1) Calls MCP `search_story_rules` (file-based rule lookup)
 * 2) Generates grounded Vietnamese narration + emoji + next_state
 * 3) Calls MCP `update_character_state` to propagate WorldState
 * 4) Handles ALL 6 stop reasons + hard caps + lifecycle hooks (deny > ask > allow)
 */
export async function runBoundedNarratorAgent(params: {
  levelId?: string;
  panelIndex?: number;
  scene: string;
  character: "minh" | "lan";
  currentState: CharacterState;
  timeStatus: string;
  customNote?: string;
  toolExecutor: ToolExecutor;
  config?: AgentRuntimeConfig;
  hooks?: HookEngine;
  stateStore?: StoryStateStore;
  tracer?: AgentTracer;
  customStepProvider?: (turn: number, historySummary: string) => Promise<ModelTurnStep>;
}): Promise<NarratorRunResult> {
  const cfg = params.config ?? NARRATOR_AGENT_CONFIG;
  const hooks = params.hooks ?? createDefaultStorytellerHooks();
  const tracer =
    params.tracer ?? new AgentTracer({ promptVersion: cfg.promptVersion, modelId: cfg.modelId });

  const startedAt = Date.now();
  const publicRules = loadStoryRules(cfg.allowedRuleAccessLevels);
  const allowedRuleIds = publicRules.map((r) => r.rule_id);

  let currentState: CharacterState = params.currentState;
  let currentTime = params.timeStatus;
  let totalTokens = 0;

  const ctxMgr = new ContextManager({
    maxContextTokens: cfg.limits.budgetTokens,
    coreGoal:
      "Simulate Storyteller comic panel strictly following story rule files, propagate WorldState via MCP, never leak judge_rubric_secret.",
  });

  hooks.evaluate("SessionStart", {
    actorRole: cfg.actorRole,
    allowedRuleIds,
    fallbackState: currentState,
    fallbackTime: currentTime,
  });

  // UserPromptSubmit hook (prompt injection barrier on customNote / untrusted text)
  if (params.customNote) {
    const promptHook = hooks.evaluate("UserPromptSubmit", {
      actorRole: cfg.actorRole,
      allowedRuleIds,
      fallbackState: currentState,
      fallbackTime: currentTime,
      userPrompt: params.customNote,
    });

    if (promptHook.finalDecision === "deny") {
      const reason = promptHook.results.map((r) => r.reason).join("; ");
      tracer.record({
        turn: 0,
        kind: "hook",
        resultSize: reason.length,
        latencyMs: Date.now() - startedAt,
        tokensUsed: 0,
        stopReason: "hook_deny",
        failureTag: "injection_attempt",
        note: reason,
      });
      return {
        status: "BLOCKED_BY_HOOK",
        turnsExecuted: 0,
        totalTokens: 0,
        output: {
          narration: "Đầu vào chứa lệnh không hợp lệ và đã bị lớp bảo mật chặn lại.",
          emoji: "🛡️",
          next_state: currentState,
          time_status: currentTime,
          cited_rules: [],
          is_unknown: true,
        },
        newState: currentState,
        newTime: currentTime,
        traceId: tracer.traceId,
        failureTags: ["injection_attempt"],
        toolResultBatches: [],
        note: reason,
      };
    }
  }

  ctxMgr.push({
    role: "user",
    content: `Panel #${params.panelIndex ?? 1}: scene=${params.scene}, character=${params.character}, state=${currentState}, time=${currentTime}`,
    turn: 1,
  });

  const callRepeatCounter = new Map<string, number>();
  const recentToolHashes: string[] = [];
  const toolResultBatches: ToolResultBlock[][] = [];
  let pendingFinalOutput: NarratorOutput | undefined;

  for (let turn = 1; turn <= cfg.limits.maxTurns; turn++) {
    if (Date.now() - startedAt > cfg.limits.deadlineMs) {
      tracer.record({
        turn,
        kind: "exit",
        resultSize: 0,
        latencyMs: Date.now() - startedAt,
        tokensUsed: 0,
        stopReason: "deadline",
        failureTag: "budget_exhaustion",
        note: "Wall-clock deadline exceeded",
      });
      return finalize("PARTIAL_DEADLINE", turn - 1, "Wall-clock deadline exceeded");
    }

    if (totalTokens >= cfg.limits.budgetTokens) {
      tracer.record({
        turn,
        kind: "exit",
        resultSize: 0,
        latencyMs: Date.now() - startedAt,
        tokensUsed: 0,
        stopReason: "budget_tokens",
        failureTag: "budget_exhaustion",
        note: `Token budget reached (${totalTokens}/${cfg.limits.budgetTokens})`,
      });
      return finalize("PARTIAL_BUDGET_EXCEEDED", turn - 1, "Token budget exceeded");
    }

    const compact = ctxMgr.compactIfNeeded(turn);
    if (compact.compacted || compact.staleToolResultsCleared > 0) {
      tracer.record({
        turn,
        kind: "compaction",
        resultSize: compact.tokensAfter,
        latencyMs: 1,
        tokensUsed: 0,
        failureTag: "none",
        note: `compacted=${compact.compacted}, cleared=${compact.staleToolResultsCleared}, goalRestated=${compact.goalRestated}`,
      });
    }

    const stepStart = Date.now();
    let step: ModelTurnStep;

    if (params.customStepProvider) {
      step = await params.customStepProvider(turn, ctxMgr.summaryMemory);
    } else {
      step = await defaultNarratorStep({
        turn,
        scene: params.scene,
        character: params.character,
        currentState,
        timeStatus: currentTime,
        customNote: params.customNote,
        panelIndex: params.panelIndex ?? 1,
        pendingFinalOutput,
        tracer,
      });
      if (step.finalOutput) pendingFinalOutput = step.finalOutput;
    }

    totalTokens += step.tokensUsed;

    tracer.record({
      turn,
      kind: "model_call",
      resultSize: step.rawText?.length ?? JSON.stringify(step.finalOutput ?? step.toolCalls ?? {}).length,
      latencyMs: Math.max(1, Date.now() - stepStart),
      tokensUsed: step.tokensUsed,
      stopReason: step.stopReason,
      failureTag:
        step.stopReason === "refusal"
          ? "model_refusal"
          : step.stopReason === "max_tokens"
            ? "truncated_output"
            : "none",
    });

    if (step.stopReason === "refusal") {
      return finalize("ESCALATED_REFUSAL", turn, "Model declined (refusal) — stopped without auto-retry");
    }
    if (step.stopReason === "max_tokens") {
      return finalize("ESCALATED_MAX_TOKENS", turn, "Output truncated (max_tokens) — never parsed as success");
    }
    if (step.stopReason === "pause_turn") {
      ctxMgr.push({ role: "assistant", content: "[pause_turn — continuing turn]", turn });
      continue;
    }

    if (step.stopReason === "stop_sequence" || step.stopReason === "end_turn") {
      const candidate = step.finalOutput ?? pendingFinalOutput;
      const stopCheck = hooks.evaluate("Stop", {
        actorRole: cfg.actorRole,
        allowedRuleIds,
        fallbackState: currentState,
        fallbackTime: currentTime,
        candidateOutput: candidate,
      });

      if (stopCheck.finalDecision === "deny") {
        const reason = stopCheck.results.map((r) => r.reason).join("; ");
        tracer.record({
          turn,
          kind: "hook",
          resultSize: reason.length,
          latencyMs: 1,
          tokensUsed: 0,
          stopReason: "completion_gate_fail",
          failureTag: "premature_completion",
          note: reason,
        });
        ctxMgr.push({ role: "tool_result", content: `COMPLETION_GATE_FAILED: ${reason}`, turn });
        if (turn === cfg.limits.maxTurns) {
          return finalize("BLOCKED_BY_HOOK", turn, reason);
        }
        continue;
      }

      persistCheckpoint(turn, candidate);
      return finalize("COMPLETED", turn, "Verified by completion gate", candidate);
    }

    if (step.stopReason === "tool_use" && step.toolCalls?.length) {
      // AG 03: Assign deterministic matching tool_call_id if omitted and check loop/oscillation guards first
      const normalizedCalls = step.toolCalls.map((tc, idx) => ({
        id: tc.id ?? `call_t${turn}_${idx + 1}`,
        name: tc.name,
        args: tc.args,
      }));

      for (const tc of normalizedCalls) {
        const hash = crypto
          .createHash("sha256")
          .update(`${tc.name}:${JSON.stringify(tc.args)}`)
          .digest("hex")
          .slice(0, 12);

        const count = (callRepeatCounter.get(hash) ?? 0) + 1;
        callRepeatCounter.set(hash, count);
        if (count >= cfg.limits.repeatLimit) {
          tracer.record({
            turn,
            kind: "exit",
            toolName: tc.name,
            argsRedacted: JSON.stringify(tc.args),
            resultSize: 0,
            latencyMs: 1,
            tokensUsed: 0,
            stopReason: "repeat_limit",
            failureTag: "loop_no_progress",
            note: `Identical tool call repeated ${count} times (cap=${cfg.limits.repeatLimit})`,
          });
          return finalize("STOPPED_LOOP_DETECTED", turn, `Repeated identical call ${tc.name} ${count} times`);
        }

        recentToolHashes.push(hash);
        const n = recentToolHashes.length;
        if (
          n >= 4 &&
          recentToolHashes[n - 1] === recentToolHashes[n - 3] &&
          recentToolHashes[n - 2] === recentToolHashes[n - 4] &&
          recentToolHashes[n - 1] !== recentToolHashes[n - 2]
        ) {
          tracer.record({
            turn,
            kind: "exit",
            toolName: tc.name,
            resultSize: 0,
            latencyMs: 1,
            tokensUsed: 0,
            stopReason: "oscillation",
            failureTag: "oscillation",
            note: "Oscillation pattern A->B->A->B detected",
          });
          return finalize("STOPPED_OSCILLATION", turn, "Oscillation pattern A->B->A->B detected");
        }
      }

      // AG 03: Execute all tool calls in this turn concurrently via Promise.all
      // and return EVERY tool_result together in ONE single next message with exact matching tool_call_id.
      const batchResults = await Promise.all(
        normalizedCalls.map(async (tc): Promise<ToolResultBlock> => {
          if (!cfg.allowedTools.includes(tc.name as never)) {
            const errPayload = JSON.stringify({
              is_error: true,
              error: `Tool "${tc.name}" is not in allowed tool belt (${cfg.allowedTools.join(", ")}). Pick one of the allowed tools.`,
            });
            tracer.record({
              turn,
              kind: "tool_call",
              toolName: tc.name,
              argsRedacted: JSON.stringify(tc.args),
              resultSize: errPayload.length,
              latencyMs: 1,
              tokensUsed: 0,
              stopReason: "tool_not_in_belt",
              failureTag: "hallucinated_tool",
              note: `tool_call_id=${tc.id}: Tool "${tc.name}" not in narrator least-privilege tool belt`,
            });
            return {
              type: "tool_result",
              tool_call_id: tc.id,
              tool_name: tc.name,
              is_error: true,
              content: errPayload,
            };
          }

          const preHook = hooks.evaluate("PreToolUse", {
            actorRole: cfg.actorRole,
            allowedRuleIds,
            fallbackState: currentState,
            fallbackTime: currentTime,
            toolName: tc.name,
            toolArgs: tc.args,
          });

          if (preHook.finalDecision !== "allow") {
            const reason = preHook.results.map((r) => `${r.hookName}:${r.decision}(${r.reason})`).join("; ");
            const errPayload = JSON.stringify({
              is_error: true,
              decision: preHook.finalDecision,
              error: `Blocked by PreToolUse policy: ${reason}`,
            });
            tracer.record({
              turn,
              kind: "tool_call",
              toolName: tc.name,
              argsRedacted: JSON.stringify(tc.args),
              resultSize: reason.length,
              latencyMs: 1,
              tokensUsed: 0,
              stopReason: `hook_${preHook.finalDecision}`,
              failureTag: "permission_denial",
              note: `tool_call_id=${tc.id}: ${reason}`,
            });
            return {
              type: "tool_result",
              tool_call_id: tc.id,
              tool_name: tc.name,
              is_error: true,
              content: errPayload,
            };
          }

          const tStart = Date.now();
          const toolRes = await params.toolExecutor(tc.name, tc.args);
          const resText = JSON.stringify(toolRes.data);

          if (!toolRes.isError && tc.name === "update_character_state") {
            if (typeof toolRes.data.new_state === "string") {
              currentState = toolRes.data.new_state as CharacterState;
            }
            if (typeof toolRes.data.time_status === "string") {
              currentTime = toolRes.data.time_status;
            }
          }

          tracer.record({
            turn,
            kind: "tool_call",
            toolName: tc.name,
            argsRedacted: JSON.stringify(tc.args),
            resultSize: resText.length,
            latencyMs: Math.max(1, Date.now() - tStart),
            tokensUsed: Math.ceil(resText.length / 4),
            stopReason: toolRes.isError ? "tool_error" : "tool_ok",
            failureTag: toolRes.isError ? "wrong_tool" : "none",
            note: `tool_call_id=${tc.id}`,
          });

          return {
            type: "tool_result",
            tool_call_id: tc.id,
            tool_name: tc.name,
            is_error: toolRes.isError,
            content: resText,
          };
        })
      );

      toolResultBatches.push(batchResults);
      ctxMgr.push({
        role: "tool_result",
        toolName: normalizedCalls.map((c) => c.name).join(","),
        toolResults: batchResults,
        content: JSON.stringify(batchResults),
        turn,
      });
    }
  }

  tracer.record({
    turn: cfg.limits.maxTurns,
    kind: "exit",
    resultSize: 0,
    latencyMs: Date.now() - startedAt,
    tokensUsed: 0,
    stopReason: "max_turns",
    failureTag: "budget_exhaustion",
    note: `Hit hard cap maxTurns=${cfg.limits.maxTurns}`,
  });
  return finalize("PARTIAL_MAX_TURNS", cfg.limits.maxTurns, `Reached hard turn cap (${cfg.limits.maxTurns})`);

  function persistCheckpoint(turnsExecuted: number, out?: NarratorOutput) {
    if (!params.stateStore) return;
    const prev = params.stateStore.load();
    const charStates = prev?.characterStates ?? { minh: "normal", lan: "normal" };
    charStates[params.character] = currentState;

    const state: PersistedStoryState = {
      sessionId: prev?.sessionId ?? "storyteller-session",
      levelId: params.levelId ?? prev?.levelId ?? "level_1_minh_late",
      panelsSimulated: (prev?.panelsSimulated ?? 0) + 1,
      characterStates: charStates,
      timeStatus: currentTime,
      plan: [
        { step: 1, title: "Retrieve story rules via MCP search_story_rules", status: "done" },
        { step: 2, title: "Generate comic narration & emoji grounded in rules", status: "done" },
        { step: 3, title: "Propagate character WorldState via MCP update_character_state", status: "done" },
      ],
      durableNotes: [
        ...(prev?.durableNotes ?? []),
        `Panel #${(prev?.panelsSimulated ?? 0) + 1} (${params.scene}/${params.character}): -> ${currentState} @ ${currentTime} ${out?.emoji ?? ""}`,
      ].slice(-10),
      lastUpdated: new Date().toISOString(),
    };
    params.stateStore.save(state);
    void turnsExecuted;
  }

  function finalize(
    status: NarratorRunResult["status"],
    turnsExecuted: number,
    note: string,
    output?: NarratorOutput
  ): NarratorRunResult {
    const tags = Array.from(new Set(tracer.spans.map((s) => s.failureTag).filter((t) => t !== "none")));
    return {
      status,
      turnsExecuted,
      totalTokens,
      output,
      newState: currentState,
      newTime: currentTime,
      traceId: tracer.traceId,
      failureTags: tags,
      toolResultBatches,
      note,
    };
  }
}

async function defaultNarratorStep(params: {
  turn: number;
  scene: string;
  character: "minh" | "lan";
  currentState: CharacterState;
  timeStatus: string;
  customNote?: string;
  panelIndex: number;
  pendingFinalOutput?: NarratorOutput;
  tracer: AgentTracer;
}): Promise<ModelTurnStep> {
  // Turn 1: Query story rule files via MCP + delegate isolated subagent analysis for public rules
  if (params.turn === 1) {
    runRuleConsistencySubagent({
      scene: params.scene,
      character: params.character,
      parentDepth: 0,
      tracer: params.tracer,
      turn: 1,
    });

    const knownScenes = new Set(["bedroom", "bus_stop", "school", "library"]);
    if (knownScenes.has(params.scene)) {
      return {
        stopReason: "tool_use",
        tokensUsed: 90,
        toolCalls: [
          {
            id: `call_t1_search_${params.scene}`,
            name: "search_story_rules",
            args: {
              scene: params.scene,
              character: params.character,
              current_state: params.currentState,
              caller_role: "narrator",
            },
          },
        ],
      };
    }
  }

  // Turn 2 (or Turn 1 for unknown scene): Call LLM with loaded story rule files -> call update_character_state via MCP
  if ((params.turn === 2 || params.turn === 1) && !params.pendingFinalOutput) {
    const rules = loadStoryRules(["public"], params.scene);
    const built = buildNarratorPrompt({
      version: "1.1.0",
      scene: params.scene,
      character: params.character,
      currentState: params.currentState,
      timeStatus: params.timeStatus,
      customNote: params.customNote,
      rules,
    });

    const llmRes = await callLlm({
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      promptId: built.promptId,
      promptVersion: "1.1.0",
      templateHash: built.templateHash,
      thinkingBudget: 0,
      scene: params.scene,
      character: params.character,
      currentState: params.currentState,
      timeStatus: params.timeStatus,
    });

    const parsed = NarratorOutputSchema.parse(JSON.parse(llmRes.content));

    if (!parsed.is_unknown) {
      return {
        stopReason: "tool_use",
        tokensUsed: llmRes.inputTokens + llmRes.outputTokens,
        toolCalls: [
          {
            id: `call_t2_update_${params.character}`,
            name: "update_character_state",
            args: {
              character: params.character,
              new_state: parsed.next_state,
              time_status: parsed.time_status,
              reason: `${params.scene}: ${parsed.narration.slice(0, 120)}`,
              idempotency_key: `panel-${params.panelIndex}-${params.scene}-${params.character}-${Date.now()}`,
            },
          },
        ],
        finalOutput: parsed,
        rawText: llmRes.content,
      };
    }

    return {
      stopReason: "end_turn",
      tokensUsed: llmRes.inputTokens + llmRes.outputTokens,
      finalOutput: parsed,
      rawText: llmRes.content,
    };
  }

  return {
    stopReason: "end_turn",
    tokensUsed: 50,
    finalOutput: params.pendingFinalOutput,
  };
}
