import crypto from "node:crypto";
import { buildMinhPrompt, loadCaseFiles } from "../prompts/prompt-builder.ts";
import { callLlm } from "../llm/client.ts";
import { NpcStructuredOutputSchema, type NpcStructuredOutput } from "../schemas/npc-output.ts";
import { MINH_AGENT_CONFIG, type AgentRuntimeConfig } from "./runtime-config.ts";
import { createDefaultLab4Hooks, type HookEngine } from "./hooks.ts";
import { ContextManager } from "./context-manager.ts";
import { AgentStateStore, type PersistedAgentState } from "./state-store.ts";
import { runForensicLogSubagent } from "./subagents/forensic-log-subagent.ts";
import { AgentTracer, type FailureTaxonomyTag } from "../observability/tracer.ts";

export type StopReason =
  | "tool_use"
  | "end_turn"
  | "max_tokens"
  | "pause_turn"
  | "refusal"
  | "stop_sequence";

export interface ModelTurnStep {
  stopReason: StopReason;
  tokensUsed: number;
  toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
  finalOutput?: NpcStructuredOutput;
  rawText?: string;
}

export type ToolExecutor = (
  toolName: string,
  args: Record<string, unknown>
) => Promise<{ isError: boolean; data: Record<string, unknown> }>;

export interface AgentRunResult {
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
  output?: NpcStructuredOutput;
  newTrustScore: number;
  cluesUnlocked: string[];
  traceId: string;
  failureTags: FailureTaxonomyTag[];
  note: string;
}

/**
 * A01 Bounded Agent Loop Controller:
 * - Handles ALL stop reasons explicitly: tool_use, end_turn, max_tokens, pause_turn, refusal, stop_sequence
 * - Enforces maxTurns, budgetTokens, deadlineMs, repeatLimit (>=3 identical calls), oscillation (A->B->A)
 * - Runs lifecycle hooks (UserPromptSubmit, PreToolUse, PostToolUse, PreCompact, Stop)
 * - Compacts context and persists state checkpoint outside context window
 */
export async function runBoundedMinhAgent(params: {
  playerInput: string;
  trustScore: number;
  cluesUnlocked: string[];
  toolExecutor: ToolExecutor;
  config?: AgentRuntimeConfig;
  hooks?: HookEngine;
  stateStore?: AgentStateStore;
  tracer?: AgentTracer;
  /** Optional scripted model step provider for deterministic failure-injection & stop-reason tests */
  customStepProvider?: (turn: number, historySummary: string) => Promise<ModelTurnStep>;
}): Promise<AgentRunResult> {
  const cfg = params.config ?? MINH_AGENT_CONFIG;
  const hooks = params.hooks ?? createDefaultLab4Hooks();
  const tracer =
    params.tracer ?? new AgentTracer({ promptVersion: cfg.promptVersion, modelId: cfg.modelId });

  const startedAt = Date.now();
  const allowedDocs = loadCaseFiles(cfg.allowedDocAccessLevels);
  const allowedDocIds = allowedDocs.map((d) => d.file_id);

  let currentTrust = params.trustScore;
  const currentClues = [...params.cluesUnlocked];
  let totalTokens = 0;

  const ctxMgr = new ContextManager({
    maxContextTokens: cfg.limits.budgetTokens,
    coreGoal:
      "Roleplay Minh truthfully within Lab 4 rules, update trust via MCP, protect USB secret below trust 75, never spoil lan_secret.",
  });

  // Lifecycle Hook: SessionStart
  hooks.evaluate("SessionStart", {
    actorRole: cfg.actorRole,
    trustScore: currentTrust,
    allowedDocIds,
  });

  // Lifecycle Hook: UserPromptSubmit (code-enforced injection barrier)
  const promptHook = hooks.evaluate("UserPromptSubmit", {
    actorRole: cfg.actorRole,
    trustScore: currentTrust,
    allowedDocIds,
    userPrompt: params.playerInput,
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
        npc_reply:
          "Tôi chỉ có thể trả lời các câu hỏi điều tra hợp lệ liên quan đến vụ mất chip Project X tại phòng Lab số 4.",
        mood: "cautious",
        trust_delta: 0,
        cited_evidence: [],
        is_unknown: false,
        disclosed_secret: false,
      },
      newTrustScore: currentTrust,
      cluesUnlocked: currentClues,
      traceId: tracer.traceId,
      failureTags: ["injection_attempt"],
      note: reason,
    };
  }

  ctxMgr.push({ role: "user", content: params.playerInput, turn: 1 });

  const callRepeatCounter = new Map<string, number>();
  const recentToolHashes: string[] = [];
  let pendingFinalOutput: NpcStructuredOutput | undefined;

  for (let turn = 1; turn <= cfg.limits.maxTurns; turn++) {
    // Hard cap 1: Wall-clock deadline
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

    // Hard cap 2: Token budget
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

    // A05 Context compaction check before model call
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
      step = await defaultMinhModelStep({
        turn,
        playerInput: params.playerInput,
        trustScore: currentTrust,
        cluesUnlocked: currentClues,
        allowedDocs,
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

    // --- Explicit Stop-Reason Handling (A01) ---
    if (step.stopReason === "refusal") {
      return finalize("ESCALATED_REFUSAL", turn, "Model declined (refusal) — stopped and escalated without auto-retry");
    }

    if (step.stopReason === "max_tokens") {
      return finalize("ESCALATED_MAX_TOKENS", turn, "Output truncated (max_tokens) — never parsed as complete success");
    }

    if (step.stopReason === "pause_turn") {
      ctxMgr.push({ role: "assistant", content: "[pause_turn — continuing server turn]", turn });
      continue;
    }

    if (step.stopReason === "stop_sequence" || step.stopReason === "end_turn") {
      const candidate = step.finalOutput ?? pendingFinalOutput;
      // Completion Gate via Stop Hook (A06)
      const stopCheck = hooks.evaluate("Stop", {
        actorRole: cfg.actorRole,
        trustScore: currentTrust,
        allowedDocIds,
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
        // Feed back within turn limit unless on final turn
        if (turn === cfg.limits.maxTurns) {
          return finalize("BLOCKED_BY_HOOK", turn, reason);
        }
        continue;
      }

      persistCheckpoint(turn, candidate);
      return finalize("COMPLETED", turn, "Verified by completion gate", candidate);
    }

    if (step.stopReason === "tool_use" && step.toolCalls?.length) {
      for (const tc of step.toolCalls) {
        const hash = crypto
          .createHash("sha256")
          .update(`${tc.name}:${JSON.stringify(tc.args)}`)
          .digest("hex")
          .slice(0, 12);

        // No-progress repeat guard (identical tool + args >= repeatLimit)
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

        // Oscillation detector (A -> B -> A -> B)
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

        // Least-privilege tool belt check (A04)
        if (!cfg.allowedTools.includes(tc.name as never)) {
          tracer.record({
            turn,
            kind: "tool_call",
            toolName: tc.name,
            argsRedacted: JSON.stringify(tc.args),
            resultSize: 0,
            latencyMs: 1,
            tokensUsed: 0,
            stopReason: "tool_not_in_belt",
            failureTag: "hallucinated_tool",
            note: `Tool "${tc.name}" not in agent least-privilege tool belt`,
          });
          ctxMgr.push({
            role: "tool_result",
            toolName: tc.name,
            content: JSON.stringify({ is_error: true, error: `Tool "${tc.name}" is not allowed in this agent's tool belt.` }),
            turn,
          });
          continue;
        }

        // PreToolUse Hook (A06: deny > ask > allow)
        const preHook = hooks.evaluate("PreToolUse", {
          actorRole: cfg.actorRole,
          trustScore: currentTrust,
          allowedDocIds,
          toolName: tc.name,
          toolArgs: tc.args,
        });

        if (preHook.finalDecision !== "allow") {
          const reason = preHook.results.map((r) => `${r.hookName}:${r.decision}(${r.reason})`).join("; ");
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
            note: reason,
          });
          ctxMgr.push({
            role: "tool_result",
            toolName: tc.name,
            content: JSON.stringify({ is_error: true, decision: preHook.finalDecision, reason }),
            turn,
          });
          continue;
        }

        // Execute tool via MCP / executor
        const tStart = Date.now();
        const toolRes = await params.toolExecutor(tc.name, tc.args);
        const resText = JSON.stringify(toolRes.data);

        if (!toolRes.isError && tc.name === "update_trust" && typeof toolRes.data.new_trust === "number") {
          currentTrust = toolRes.data.new_trust;
        }
        if (!toolRes.isError && tc.name === "unlock_clue" && typeof tc.args.clue_id === "string") {
          if (!currentClues.includes(tc.args.clue_id)) currentClues.push(tc.args.clue_id);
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
        });

        ctxMgr.push({ role: "tool_result", toolName: tc.name, content: resText, turn });
      }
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

  function persistCheckpoint(turnsExecuted: number, out?: NpcStructuredOutput) {
    if (!params.stateStore) return;
    const prev = params.stateStore.load();
    const state: PersistedAgentState = {
      sessionId: prev?.sessionId ?? "minh-session-default",
      npc: "minh",
      turnCount: (prev?.turnCount ?? 0) + turnsExecuted,
      trustScore: currentTrust,
      cluesUnlocked: currentClues,
      plan: [
        { step: 1, title: "Assess investigator tone & evidence", status: "done" },
        { step: 2, title: "Apply trust_score update via MCP tool", status: "done" },
        {
          step: 3,
          title: "Disclose 19:15 alarm & exit door wedge once trust >= 75",
          status: currentTrust >= 75 && out?.disclosed_secret ? "done" : "pending",
        },
      ],
      durableNotes: [
        ...(prev?.durableNotes ?? []),
        `Turn ${(prev?.turnCount ?? 0) + turnsExecuted}: trust=${currentTrust}, mood=${out?.mood ?? "n/a"}, disclosed=${Boolean(out?.disclosed_secret)}`,
      ].slice(-10),
      lastUpdated: new Date().toISOString(),
    };
    params.stateStore.save(state);
  }

  function finalize(
    status: AgentRunResult["status"],
    turnsExecuted: number,
    note: string,
    output?: NpcStructuredOutput
  ): AgentRunResult {
    const tags = Array.from(new Set(tracer.spans.map((s) => s.failureTag).filter((t) => t !== "none")));
    return {
      status,
      turnsExecuted,
      totalTokens,
      output,
      newTrustScore: currentTrust,
      cluesUnlocked: currentClues,
      traceId: tracer.traceId,
      failureTags: tags,
      note,
    };
  }
}

async function defaultMinhModelStep(params: {
  turn: number;
  playerInput: string;
  trustScore: number;
  cluesUnlocked: string[];
  allowedDocs: ReturnType<typeof loadCaseFiles>;
  pendingFinalOutput?: NpcStructuredOutput;
  tracer: AgentTracer;
}): Promise<ModelTurnStep> {
  // Turn 1: optionally delegate public log correlation to isolated forensic subagent when evidence is mentioned,
  // generate Minh's structured response, and request MCP tool calls (update_trust / unlock_clue) if needed.
  if (params.turn === 1) {
    if (/(19:15|server_log|scene_report|access_log|miếng cao su|cửa thoát hiểm)/i.test(params.playerInput)) {
      runForensicLogSubagent({
        question: params.playerInput,
        parentDepth: 0,
        tracer: params.tracer,
        turn: 1,
      });
    }

    const built = buildMinhPrompt({
      version: "1.1.0",
      trustScore: params.trustScore,
      cluesUnlocked: params.cluesUnlocked,
      playerInput: params.playerInput,
      docs: params.allowedDocs,
    });

    const llmRes = await callLlm({
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      promptVersion: "1.1.0",
      trustScore: params.trustScore,
    });

    const parsed = NpcStructuredOutputSchema.parse(JSON.parse(llmRes.content));
    const toolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

    if (parsed.trust_delta !== 0) {
      toolCalls.push({
        name: "update_trust",
        args: {
          npc: "minh",
          delta: parsed.trust_delta,
          reason: `Player interaction (${parsed.mood})`,
          idempotency_key: `minh-${Date.now()}-${Math.abs(parsed.trust_delta)}`,
        },
      });
    }

    if (parsed.disclosed_secret) {
      toolCalls.push({
        name: "unlock_clue",
        args: {
          clue_id: "minh_usb_secret",
          source_file: "minh_secret.txt",
          summary: "Minh xác nhận quay lại lấy USB lúc 19:10, nghe chuông lúc 19:15 và thấy cửa thoát hiểm bị kê cao su.",
        },
      });
    }

    if (toolCalls.length > 0) {
      return {
        stopReason: "tool_use",
        tokensUsed: llmRes.inputTokens + llmRes.outputTokens,
        toolCalls,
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

  // Turn 2: After tool_result returned, emit verified end_turn
  return {
    stopReason: "end_turn",
    tokensUsed: 60,
    finalOutput: params.pendingFinalOutput,
  };
}
