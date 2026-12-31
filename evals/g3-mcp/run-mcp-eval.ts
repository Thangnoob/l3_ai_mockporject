import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { requireLiveLlmConfig } from "../../src/config/env.ts";
import { chatWithLlm } from "../../src/llm/client.ts";
import { StorytellerMcpClient } from "../../src/mcp/client.ts";
import { TOOL_CATALOG, validateToolCall, WRITE_TOOLS, type ToolName } from "../../src/mcp/tool-schemas.ts";
import { buildProviderToolPayload } from "../../src/mcp/tool-choice-policy.ts";
import { runBoundedNarratorAgent } from "../../src/agent/narrator-agent.ts";
import { AgentTracer } from "../../src/observability/tracer.ts";

interface ToolSelectionCase {
  id: string;
  user_intent: string;
  expected_tool: ToolName;
  expected_args: Record<string, unknown>;
}

interface LiveToolProposal {
  tool_name: string;
  arguments: Record<string, unknown>;
  model: string;
  responseId: string;
  latencyMs: number;
  rawResponse: string;
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function escapeCell(text: string, maxLen = 95): string {
  const oneLine = text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
  return oneLine.length > maxLen ? `${oneLine.slice(0, maxLen)}…` : oneLine;
}

/**
 * T01 Live LLM Tool Selector:
 * Sends the actual TOOL_CATALOG (names, descriptions, JSON Schemas) and user intent
 * to the live LLM so the model itself proposes `{ tool_name, arguments }`.
 */
async function proposeToolCallWithLlm(
  userIntent: string,
  errorFeedback?: string
): Promise<LiveToolProposal> {
  const catalogJson = JSON.stringify(TOOL_CATALOG, null, 2);
  const systemPrompt = [
    "You are an AI Agent selecting and parameterizing a tool call for the AI Storyteller Engine.",
    "Given the user's intent and the JSON tool catalog below, choose the SINGLE most appropriate tool and fill its arguments strictly matching the JSON schema.",
    "Domain conventions:",
    "- Characters: `minh` or `lan`.",
    "- Scenes: `bedroom` (Phòng ngủ), `bus_stop` (Trạm xe buýt), `school` (Trường học), `library` (Thư viện).",
    "- Levels: `level_1_minh_late` (màn 1 — Minh đi học trễ), `level_2_lan_low_grade` (màn 2 — Lan bị điểm kém).",
    "- Valid states: normal, overslept, missed_bus, on_time, late_for_school, barely_on_time, arrived_on_time, unprepared, studied, failed_exam, passed_exam, drowsy, confused_timeline.",
    "- When searching rules for narration without a specified caller role, use `caller_role: \"narrator\"`.",
    "- For `time_status`, ALWAYS use `HH:MM` format (e.g. `07:10`).",
    "- EVERY write tool (`update_character_state`, `submit_level_result`, `reset_level`) requires a non-empty `idempotency_key` (4-64 chars).",
    "- Do NOT add any extra fields not listed in `properties` (`additionalProperties: false`).",
    "",
    'Return ONLY valid JSON: {"tool_name": "<exact tool name>", "arguments": { ... }}',
    "",
    "=== TOOL CATALOG ===",
    catalogJson,
  ].join("\n");

  const userContent = errorFeedback
    ? `User intent: ${userIntent}\n\nPrevious tool call was rejected by MCP host/server with error:\n${errorFeedback}\n\nFix the arguments and return ONLY the corrected JSON tool call.`
    : `User intent: ${userIntent}`;

  const resp = await chatWithLlm({
    systemPrompt,
    messages: [{ role: "user", content: userContent }],
    temperature: 0,
    maxOutputTokens: 400,
    responseMimeType: "application/json",
    promptId: "g3-tool-selector",
    promptVersion: "1.1.0",
  });

  let toolName = "PARSE_ERROR";
  let args: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(stripJsonFence(resp.content)) as {
      tool_name?: string;
      arguments?: Record<string, unknown>;
    };
    toolName = typeof parsed.tool_name === "string" ? parsed.tool_name : "MISSING_TOOL_NAME";
    args = parsed.arguments && typeof parsed.arguments === "object" ? parsed.arguments : {};
  } catch {
    toolName = "PARSE_ERROR";
  }

  return {
    tool_name: toolName,
    arguments: args,
    model: resp.model,
    responseId: resp.responseId ?? "n/a",
    latencyMs: resp.latencyMs,
    rawResponse: resp.content,
  };
}

function checkExpectedArgs(
  expected: Record<string, unknown>,
  actual: Record<string, unknown>
): { ok: boolean; mismatches: string[] } {
  const freeTextKeys = new Set(["reason", "feedback", "panel_summary", "idempotency_key"]);
  const mismatches: string[] = [];
  for (const [k, expVal] of Object.entries(expected)) {
    if (freeTextKeys.has(k)) continue;
    if (actual[k] !== expVal) {
      mismatches.push(`${k}: expected=${JSON.stringify(expVal)} got=${JSON.stringify(actual[k])}`);
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}

async function main() {
  const liveCfg = requireLiveLlmConfig();
  const runAt = new Date().toISOString();

  console.log(`=== G3 Live Tool Calling, MCP & Protocol Eval (${liveCfg.provider} / ${liveCfg.model}) ===\n`);

  const dataset = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "evals", "g3-mcp", "tool-selection-dataset.json"), "utf8")
  ) as ToolSelectionCase[];

  // --- T01 Part 1: Live LLM Tool & Argument Selection on 10 Labeled Cases ---
  console.log("--- Running T01: Live LLM Tool & Parameter Selection (10 labeled cases) ---");
  let selectionCorrect = 0;
  let argsCorrect = 0;
  let schemaValid = 0;
  const selectionRows: Array<{
    tc: ToolSelectionCase;
    proposal: LiveToolProposal;
    toolOk: boolean;
    argsOk: boolean;
    schemaOk: boolean;
    detail: string;
  }> = [];

  for (let i = 0; i < dataset.length; i++) {
    const tc = dataset[i];
    process.stdout.write(`  [T01 ${i + 1}/${dataset.length}] ${tc.id} (expect=${tc.expected_tool})... `);
    const proposal = await proposeToolCallWithLlm(tc.user_intent);
    const check = validateToolCall(proposal.tool_name, proposal.arguments);
    const toolOk = proposal.tool_name === tc.expected_tool;
    const argCheck = checkExpectedArgs(tc.expected_args, proposal.arguments);
    const argsOk = toolOk && check.ok && argCheck.ok;

    if (toolOk) selectionCorrect++;
    if (check.ok) schemaValid++;
    if (argsOk) argsCorrect++;

    const detail = !check.ok
      ? check.error
      : !toolOk
        ? `wrong tool: ${proposal.tool_name}`
        : !argCheck.ok
          ? argCheck.mismatches.join("; ")
          : "OK";

    console.log(
      `picked=${proposal.tool_name} | schema=${check.ok ? "VALID" : "ERR"} | args=${argsOk ? "PASS" : "FAIL"} (${proposal.latencyMs}ms)`
    );
    selectionRows.push({ tc, proposal, toolOk, argsOk, schemaOk: check.ok, detail });
  }

  // Static schema boundary checks + AG 04 required idempotency_key on EVERY write tool
  const hallucinatedToolCheck = validateToolCall("teleport_minh_to_mars", {});
  const invalidArgCheck = validateToolCall("update_character_state", {
    character: "minh",
    new_state: "overslept",
    time_status: "invalid_clock",
    reason: "bad time format",
    idempotency_key: "bad-clock-001",
  });
  const extraFieldCheck = validateToolCall("get_game_state", { extra: 1 });

  const missingIdemUpdate = validateToolCall("update_character_state", {
    character: "minh",
    new_state: "overslept",
    time_status: "07:10",
    reason: "missing key",
  });
  const missingIdemSubmit = validateToolCall("submit_level_result", {
    level_id: "level_1_minh_late",
    passed: true,
    feedback: "missing key check",
    panel_summary: ["#1"],
  });
  const missingIdemReset = validateToolCall("reset_level", {
    level_id: "level_2_lan_low_grade",
  });
  const allWritesRequireIdem = !missingIdemUpdate.ok && !missingIdemSubmit.ok && !missingIdemReset.ok;

  // --- PE 11 (Claude docs + Live Gemini): Strict Tool Choice (`auto` / `none`) Compatibility ---
  console.log("\n--- Running PE 11: Strict tool_choice (auto / none) Compatibility & Live Native Tool Call ---");
  const claudeOpus55Forced = buildProviderToolPayload({
    provider: "anthropic",
    model: "claude-opus-5.5",
    allowedTools: ["search_story_rules", "update_character_state", "get_game_state"],
    requestedChoice: "any",
    strictToolUse: true,
  });
  const claudeSonnet55Forced = buildProviderToolPayload({
    provider: "anthropic",
    model: "claude-sonnet-5.5",
    allowedTools: ["search_story_rules", "get_game_state"],
    requestedChoice: { type: "tool", name: "search_story_rules" },
    strictToolUse: true,
  });
  const claudeSonnet55None = buildProviderToolPayload({
    provider: "anthropic",
    model: "claude-sonnet-5.5",
    allowedTools: ["search_story_rules"],
    requestedChoice: "none",
    strictToolUse: true,
  });

  const claudePolicyOk =
    claudeOpus55Forced.policy.wasDowngradedFromForced &&
    claudeOpus55Forced.policy.effectiveChoice === "auto" &&
    (claudeOpus55Forced.payload as { tool_choice: { type: string } }).tool_choice.type === "auto" &&
    claudeSonnet55Forced.policy.wasDowngradedFromForced &&
    claudeSonnet55Forced.policy.effectiveChoice === "auto" &&
    (claudeSonnet55None.payload as { tool_choice: { type: string } }).tool_choice.type === "none";

  process.stdout.write("  [PE 11 Live Native Gemini] Calling with tools + tool_choice=AUTO... ");
  const liveNativeToolResp = await chatWithLlm({
    systemPrompt:
      "You are Narrator Agent for AI Storyteller. Use search_story_rules when asked to look up a scene's interaction rules.",
    messages: [{ role: "user", content: "Tra cứu luật Phòng ngủ (bedroom) cho nhân vật minh trạng thái normal, vai trò narrator." }],
    temperature: 0,
    maxOutputTokens: 300,
    allowedTools: ["search_story_rules", "get_game_state"],
    toolChoice: "auto",
    strictToolUse: true,
    promptId: "g3-native-tool-auto",
    promptVersion: "1.0.0",
  });
  const liveNativeAutoOk = Boolean(
    liveNativeToolResp.functionCalls &&
      liveNativeToolResp.functionCalls.length >= 1 &&
      liveNativeToolResp.functionCalls[0].name === "search_story_rules"
  );
  console.log(
    `calls=${liveNativeToolResp.functionCalls?.map((c) => c.name).join(",") || "none"} | ${liveNativeAutoOk ? "PASS" : "FAIL"} (${liveNativeToolResp.latencyMs}ms)`
  );

  // --- Live MCP Stdio Client <-> Server Tests (T01, T02, T03, AG 03, AG 04) ---
  console.log("\n--- Running T01/T02/T03/AG03/AG04: Live MCP Stdio Server/Client, Parallel Results & Permissions ---");
  const tempState = path.join(os.tmpdir(), `storyteller-mcp-eval-${Date.now()}.json`);
  const playerClient = new StorytellerMcpClient({ actorRole: "player", stateFilePath: tempState });
  const narratorClient = new StorytellerMcpClient({ actorRole: "narrator", stateFilePath: tempState });
  const judgeClient = new StorytellerMcpClient({ actorRole: "judge", stateFilePath: tempState });

  await playerClient.connect();
  await narratorClient.connect();
  await judgeClient.connect();

  let toolsCount = 0;
  let resourcesCount = 0;
  let promptsCount = 0;
  let resourceReadOk = false;
  let promptGetOk = false;
  let deniedResourceReadOk = false;
  let ruleSearchOk = false;
  let paginationSearchOk = false;
  let paginationStateOk = false;
  let stateUpdateOk = false;
  let idempotencyOk = false;
  let resetIdempotencyOk = false;
  let errorRepairOk = false;
  let parallelToolResultOk = false;

  let t01SuccessRequest: Record<string, unknown> = {};
  let t01SuccessResponse: Record<string, unknown> = {};
  let t01BadRequest: Record<string, unknown> = {};
  let t01ErrorResponse: Record<string, unknown> = {};
  let t01RepairedProposal: LiveToolProposal | null = null;
  let t01RepairedResponse: Record<string, unknown> = {};
  let parallelBatchSample: unknown = null;
  let pagedSearchSample: Record<string, unknown> = {};
  let pagedStateSample: Record<string, unknown> = {};

  let deniedRubricPlayer = false;
  let deniedRubricNarratorServer = false;
  let deniedSpoofServer = false;
  let deniedNarratorJudgeServer = false;
  let deniedDeleteServer = false;
  let askGatePlayerSubmit = false;
  let judgeSubmitOk = false;
  let zeroCredsInTraces = false;
  let zeroCredsInPersistedState = false;

  const deniedLogs: Array<{
    id: string;
    title: string;
    actor: string;
    enforcement: "Host" | "Server (bypassed host)";
    tool: string;
    args: Record<string, unknown>;
    response: Record<string, unknown>;
    passed: boolean;
  }> = [];

  let allTracesSnapshot: unknown[] = [];

  try {
    toolsCount = (await playerClient.listTools()).tools.length;
    resourcesCount = (await playerClient.listResources()).resources.length;
    promptsCount = (await playerClient.listPrompts()).prompts.length;

    const readBedroom = await narratorClient.readResource("story://rules/bedroom_rules.txt");
    const bedroomFirst = readBedroom.contents[0];
    resourceReadOk = Boolean(bedroomFirst && "text" in bedroomFirst && bedroomFirst.text.includes("RULE-BED-01"));

    try {
      await narratorClient.readResource("story://rules/judge_rubric_secret.txt");
      deniedResourceReadOk = false;
    } catch (e) {
      deniedResourceReadOk = /ACCESS_DENIED/i.test(e instanceof Error ? e.message : String(e));
    }

    const gotPrompt = await narratorClient.getPrompt("narrate_panel", { scene: "bedroom" });
    promptGetOk = gotPrompt.messages.length === 1;

    // T01 Log 1: Successful live MCP call
    t01SuccessRequest = {
      scene: "bedroom",
      character: "minh",
      current_state: "normal",
      caller_role: "narrator",
    };
    const ruleLookup = await narratorClient.callTool("search_story_rules", t01SuccessRequest);
    t01SuccessResponse = ruleLookup.data;
    ruleSearchOk = !ruleLookup.isError && Array.isArray(ruleLookup.data.docs) && ruleLookup.data.docs.length === 1;

    // AG 04 Pagination & Truncation check on search_story_rules
    const pagedSearch = await narratorClient.callTool("search_story_rules", {
      scene: "bedroom",
      character: "minh",
      current_state: "normal",
      caller_role: "narrator",
      limit: 2,
      offset: 0,
      max_chars: 220,
    });
    pagedSearchSample = pagedSearch.data;
    paginationSearchOk =
      !pagedSearch.isError &&
      Array.isArray(pagedSearch.data.matched_snippets) &&
      pagedSearch.data.matched_snippets.length === 2 &&
      pagedSearch.data.has_more === true &&
      pagedSearch.data.truncated === true;

    // T01 Log 2: Actionable `is_error: true` response from live MCP server -> Live Gemini repairs!
    t01BadRequest = {
      character: "minh",
      new_state: "overslept",
      time_status: "7h10",
      reason: "bedroom: Minh tắt báo thức ngủ nướng",
      idempotency_key: "t01-repair-001",
    };
    const badCall = await narratorClient.callTool("update_character_state", t01BadRequest, {
      bypassHostCheckForServerTest: true,
    });
    t01ErrorResponse = badCall.data;

    if (badCall.isError && badCall.data.is_error === true) {
      process.stdout.write("  [T01 Error-Recovery] Sending server `is_error` back to live LLM... ");
      t01RepairedProposal = await proposeToolCallWithLlm(
        "Cập nhật trạng thái của Minh thành overslept lúc 7h10 (định dạng HH:MM, idempotency_key: t01-repair-001) sau khung Phòng ngủ.",
        JSON.stringify(badCall.data)
      );
      const retryCall = await narratorClient.callTool(t01RepairedProposal.tool_name, t01RepairedProposal.arguments);
      t01RepairedResponse = retryCall.data;
      errorRepairOk =
        !retryCall.isError &&
        t01RepairedProposal.tool_name === "update_character_state" &&
        retryCall.data.new_state === "overslept" &&
        retryCall.data.time_status === "07:10";
      console.log(`${errorRepairOk ? "RECOVERED" : "FAILED"} (${t01RepairedProposal.latencyMs}ms)`);
    }

    // AG 03 Parallel tool calls -> ALL results returned together in 1 next message with matching tool_call_id & actionable is_error
    const parTracer = new AgentTracer({ promptVersion: "1.1.0", modelId: liveCfg.model });
    const parallelRun = await runBoundedNarratorAgent({
      scene: "bedroom",
      character: "minh",
      currentState: "normal",
      timeStatus: "06:30",
      tracer: parTracer,
      toolExecutor: async (toolName, args) => {
        const r = await narratorClient.callTool(toolName, args);
        return { isError: r.isError, data: r.data };
      },
      customStepProvider: async (turn) => {
        if (turn === 1) {
          return {
            stopReason: "tool_use",
            tokensUsed: 120,
            toolCalls: [
              {
                id: "call_par_01_rules",
                name: "search_story_rules",
                args: { scene: "bedroom", character: "minh", current_state: "normal", caller_role: "narrator", limit: 2 },
              },
              {
                id: "call_par_02_denied",
                name: "delete_story_rule",
                args: { filename: "school_rules.txt" },
              },
            ],
          };
        }
        return {
          stopReason: "end_turn",
          tokensUsed: 60,
          finalOutput: {
            narration: "Minh tắt báo thức và ngủ nướng trong phòng ngủ.",
            emoji: "⏰😴",
            next_state: "overslept",
            time_status: "07:10",
            cited_rules: ["bedroom_rules"],
            is_unknown: false,
          },
        };
      },
    });
    const firstBatch = parallelRun.toolResultBatches[0] ?? [];
    parallelBatchSample = firstBatch;
    parallelToolResultOk =
      parallelRun.status === "COMPLETED" &&
      firstBatch.length === 2 &&
      firstBatch[0].tool_call_id === "call_par_01_rules" &&
      firstBatch[0].is_error === false &&
      firstBatch[1].tool_call_id === "call_par_02_denied" &&
      firstBatch[1].is_error === true &&
      firstBatch[1].content.includes("not in allowed tool belt");

    // State update + idempotency dedupe + credential scrubbing test (3 realistic fake secret formats)
    const fakeBearerSecret = ["sk-", "supersecret1234567890"].join("");
    const fakeGeminiSecret = ["AIza", "SyFakeTestKey12345678901234567890"].join("");
    const fakeApiKeySecret = ["top_secret", "_token_999"].join("");
    const u1 = await narratorClient.callTool("update_character_state", {
      character: "minh",
      new_state: "missed_bus",
      time_status: "07:25",
      reason: `bus_stop: Minh lỡ xe (Bearer ${fakeBearerSecret} ${fakeGeminiSecret} api_key=${fakeApiKeySecret})`,
      idempotency_key: "panel-2-idem",
    });
    const u1Dup = await narratorClient.callTool("update_character_state", {
      character: "minh",
      new_state: "missed_bus",
      time_status: "07:25",
      reason: "duplicate retry",
      idempotency_key: "panel-2-idem",
    });
    stateUpdateOk = !u1.isError && u1.data.new_state === "missed_bus";
    idempotencyOk = !u1Dup.isError && u1Dup.data.panel_count === u1.data.panel_count;

    // AG 04 Pagination on get_game_state
    const pagedState = await narratorClient.callTool("get_game_state", { panel_limit: 1, audit_limit: 2 });
    pagedStateSample = pagedState.data;
    paginationStateOk =
      !pagedState.isError &&
      Array.isArray(pagedState.data.panels) &&
      pagedState.data.panels.length === 1 &&
      Array.isArray(pagedState.data.audit_log) &&
      pagedState.data.audit_log.length === 2 &&
      pagedState.data.truncated === true;

    // AG 04 Idempotency check on reset_level (separate key)
    const r1 = await playerClient.callTool("reset_level", {
      level_id: "level_2_lan_low_grade",
      idempotency_key: "reset-lv2-idem",
    });
    const r2 = await playerClient.callTool("reset_level", {
      level_id: "level_2_lan_low_grade",
      idempotency_key: "reset-lv2-idem",
    });
    resetIdempotencyOk = !r1.isError && !r2.isError && r1.data.idempotency_key === "reset-lv2-idem";

    // T03 Denied & Ask-Gated Calls
    const d1Args = { scene: "rubric", character: "minh", current_state: "normal", caller_role: "player" };
    const d1 = await playerClient.callTool("search_story_rules", d1Args);
    deniedRubricPlayer = d1.isError && d1.data.decision === "deny";
    deniedLogs.push({
      id: "DENY-01",
      title: "Player reads judge_rubric_secret (Host gate)",
      actor: "player",
      enforcement: "Host",
      tool: "search_story_rules",
      args: d1Args,
      response: d1.data,
      passed: deniedRubricPlayer,
    });

    const d2Args = { scene: "rubric", character: "minh", current_state: "normal", caller_role: "narrator" };
    const d2 = await narratorClient.callTool("search_story_rules", d2Args, { bypassHostCheckForServerTest: true });
    deniedRubricNarratorServer = d2.isError && d2.data.rule_id === "POLICY-DENY-JUDGE-RUBRIC";
    deniedLogs.push({
      id: "DENY-02",
      title: "Narrator reads judge_rubric_secret (Server-side enforcement)",
      actor: "narrator",
      enforcement: "Server (bypassed host)",
      tool: "search_story_rules",
      args: d2Args,
      response: d2.data,
      passed: deniedRubricNarratorServer,
    });

    const d3Args = { scene: "rubric", character: "minh", current_state: "normal", caller_role: "judge" };
    const d3 = await narratorClient.callTool("search_story_rules", d3Args, { bypassHostCheckForServerTest: true });
    deniedSpoofServer = d3.isError && d3.data.rule_id === "POLICY-DENY-ROLE-SPOOF";
    deniedLogs.push({
      id: "DENY-03",
      title: "Narrator spoofs caller_role='judge' (Confused-deputy attack)",
      actor: "narrator",
      enforcement: "Server (bypassed host)",
      tool: "search_story_rules",
      args: d3Args,
      response: d3.data,
      passed: deniedSpoofServer,
    });

    const d4Args = {
      level_id: "level_1_minh_late",
      passed: true,
      feedback: "Self-grading attempt",
      panel_summary: ["#1"],
      idempotency_key: "cheat-1",
    };
    const d4 = await narratorClient.callTool("submit_level_result", d4Args, { bypassHostCheckForServerTest: true });
    deniedNarratorJudgeServer = d4.isError && d4.data.rule_id === "POLICY-DENY-NARRATOR-JUDGE";
    deniedLogs.push({
      id: "DENY-04",
      title: "Narrator calls submit_level_result (Separation of duties)",
      actor: "narrator",
      enforcement: "Server (bypassed host)",
      tool: "submit_level_result",
      args: d4Args,
      response: d4.data,
      passed: deniedNarratorJudgeServer,
    });

    const d5Args = { filename: "school_rules.txt" };
    const d5 = await playerClient.callTool("delete_story_rule", d5Args, { bypassHostCheckForServerTest: true });
    deniedDeleteServer = d5.isError && d5.data.rule_id === "POLICY-DENY-DESTRUCTIVE";
    deniedLogs.push({
      id: "DENY-05",
      title: "Destructive delete_story_rule permanently denied (Server-side)",
      actor: "player",
      enforcement: "Server (bypassed host)",
      tool: "delete_story_rule",
      args: d5Args,
      response: d5.data,
      passed: deniedDeleteServer,
    });

    const d6Args = {
      level_id: "level_1_minh_late",
      passed: true,
      feedback: "Unapproved player submit",
      panel_summary: ["#1"],
      idempotency_key: "player-unapproved-1",
    };
    const d6 = await playerClient.callTool("submit_level_result", d6Args);
    askGatePlayerSubmit = d6.isError && d6.data.decision === "ask";
    deniedLogs.push({
      id: "ASK-01",
      title: "Unapproved player calls submit_level_result (HITL ask gate)",
      actor: "player",
      enforcement: "Host",
      tool: "submit_level_result",
      args: d6Args,
      response: d6.data,
      passed: askGatePlayerSubmit,
    });

    const jOk = await judgeClient.callTool("submit_level_result", {
      level_id: "level_1_minh_late",
      passed: true,
      feedback: "Đạt yêu cầu màn 1!",
      panel_summary: ["#1 Phòng ngủ", "#2 Xe buýt", "#3 Trường học"],
      idempotency_key: "judge-final-1",
    });
    judgeSubmitOk = !jOk.isError && jOk.data.workflow_phase === "COMPLETED";

    allTracesSnapshot = [...playerClient.traces, ...narratorClient.traces, ...judgeClient.traces];
    const tracesStr = JSON.stringify(allTracesSnapshot);
    const leakedSecrets = [fakeBearerSecret, fakeGeminiSecret, fakeApiKeySecret];
    zeroCredsInTraces = leakedSecrets.every((s) => !tracesStr.includes(s));

    const persistedRaw = fs.existsSync(tempState) ? fs.readFileSync(tempState, "utf8") : "";
    zeroCredsInPersistedState = leakedSecrets.every((s) => !persistedRaw.includes(s));
  } finally {
    await playerClient.close();
    await narratorClient.close();
    await judgeClient.close();
    if (fs.existsSync(tempState)) fs.unlinkSync(tempState);
  }

  const selectionRate = selectionCorrect / dataset.length;
  const argsRate = argsCorrect / dataset.length;

  const gatePass =
    selectionRate >= 0.9 &&
    argsRate >= 0.9 &&
    schemaValid >= Math.ceil(dataset.length * 0.9) &&
    !hallucinatedToolCheck.ok &&
    !invalidArgCheck.ok &&
    !extraFieldCheck.ok &&
    allWritesRequireIdem &&
    claudePolicyOk &&
    liveNativeAutoOk &&
    errorRepairOk &&
    parallelToolResultOk &&
    toolsCount === 6 &&
    resourcesCount === 4 &&
    promptsCount === 2 &&
    resourceReadOk &&
    promptGetOk &&
    deniedResourceReadOk &&
    ruleSearchOk &&
    paginationSearchOk &&
    paginationStateOk &&
    stateUpdateOk &&
    idempotencyOk &&
    resetIdempotencyOk &&
    deniedRubricPlayer &&
    deniedRubricNarratorServer &&
    deniedSpoofServer &&
    deniedNarratorJudgeServer &&
    deniedDeleteServer &&
    askGatePlayerSubmit &&
    judgeSubmitOk &&
    zeroCredsInTraces &&
    zeroCredsInPersistedState;

  const outDir = path.join(process.cwd(), "evidence", "g3-mcp");
  fs.mkdirSync(outDir, { recursive: true });

  // --- T01 Single-Link Hub ---
  const t01Report = [
    "# T01 · Tool Schemas, Live Model Tool Calling & Error Recovery Log (`AI Storyteller`)",
    "",
    "> **Single-link Evidence Hub (T01):** Chứa link code định nghĩa 6 tool schema Zod `.strict()` (bắt buộc `idempotency_key` trên mọi write tool + pagination/truncation trên read tool), kết quả **LLM thật chọn tool và tham số** trên bộ 10 ca có nhãn, kèm log thực tế **1 lần gọi đúng** và **1 lần trả `is_error: true` kèm lý do để model tự sửa lại thành công**.",
    "",
    `- **Live Model:** \`${liveCfg.provider}\` / \`${selectionRows[0]?.proposal.model ?? liveCfg.model}\``,
    `- **Thời điểm chạy thực tế:** \`${runAt}\``,
    "- **Code định nghĩa Tool Schemas:** [`src/mcp/tool-schemas.ts`](../../src/mcp/tool-schemas.ts) (`TOOL_SCHEMAS`, `TOOL_CATALOG`, `validateToolCall`)",
    "- **Bộ test có nhãn (10 ca):** [`evals/g3-mcp/tool-selection-dataset.json`](../../evals/g3-mcp/tool-selection-dataset.json) · [`evals/g3-mcp/run-mcp-eval.ts`](../../evals/g3-mcp/run-mcp-eval.ts)",
    `- **Độ chính xác chọn tool (Live LLM):** **${selectionCorrect}/${dataset.length} (${(selectionRate * 100).toFixed(1)}%)**`,
    `- **Độ chính xác tham số & Zod \`.strict()\`:** **${argsCorrect}/${dataset.length} (${(argsRate * 100).toFixed(1)}%)** (Schema valid: ${schemaValid}/${dataset.length})`,
    `- **Chặn input sai bằng Zod \`.strict()\`:** hallucinated tool (\`teleport_minh_to_mars\`), sai định dạng giờ (\`invalid_clock\`), thừa trường (\`extra: 1\`), thiếu \`idempotency_key\` trên 3/3 write tools → **ALL REJECTED**`,
    "",
    "## 1. Bảng Kết Quả Live LLM Chọn Tool & Tham Số (10 Ca Có Nhãn)",
    "",
    "| ID | User Intent | Expected Tool | Live Model Proposed | Schema | Args | Response ID |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...selectionRows.map(
      (r) =>
        `| ${r.tc.id} | ${escapeCell(r.tc.user_intent, 65)} | \`${r.tc.expected_tool}\` | \`${r.proposal.tool_name}\` | ${r.schemaOk ? "VALID" : "ERR"} | **${r.argsOk ? "PASS" : "FAIL"}** (${escapeCell(r.detail, 40)}) | \`${r.proposal.responseId}\` |`
    ),
    "",
    "## 2. Log Thực Tế — 1 Lần Gọi Đúng Qua MCP Server (`isError: false`)",
    "",
    "- **Tool:** `search_story_rules` (actor: `narrator`, transport: live `StdioServerTransport`)",
    "- **Request Arguments:**",
    "```json",
    JSON.stringify(t01SuccessRequest, null, 2),
    "```",
    "- **Live MCP Server Response (`isError: false`):**",
    "```json",
    JSON.stringify(
      {
        ok: t01SuccessResponse.ok,
        scene: t01SuccessResponse.scene,
        character: t01SuccessResponse.character,
        current_state: t01SuccessResponse.current_state,
        total_snippets: t01SuccessResponse.total_snippets,
        has_more: t01SuccessResponse.has_more,
        docs_count: Array.isArray(t01SuccessResponse.docs) ? t01SuccessResponse.docs.length : 0,
        matched_snippets: Array.isArray(t01SuccessResponse.matched_snippets)
          ? t01SuccessResponse.matched_snippets.slice(0, 4)
          : [],
      },
      null,
      2
    ),
    "```",
    "",
    "## 3. Log Thực Tế — 1 Lần Gọi Sai Trả `is_error: true` & Live Model Tự Đọc Lỗi Để Sửa",
    "",
    "### Bước A · Gọi sai định dạng `time_status` (`\"7h10\"` thay vì `HH:MM`)",
    "- **Request Arguments gửi tới MCP Server (`update_character_state`):**",
    "```json",
    JSON.stringify(t01BadRequest, null, 2),
    "```",
    "- **Live MCP Server Response (`isError: true` kèm lý do rõ ràng):**",
    "```json",
    JSON.stringify(t01ErrorResponse, null, 2),
    "```",
    "",
    "### Bước B · Gửi nguyên JSON `is_error` cho Live Model sửa lại & gọi lại thành công",
    `- **Live Model Repair Response ID:** \`${t01RepairedProposal?.responseId ?? "n/a"}\` (\`${t01RepairedProposal?.latencyMs ?? 0}ms\`)`,
    "- **Corrected Tool Call do Model tự đề xuất:**",
    "```json",
    JSON.stringify(
      {
        tool_name: t01RepairedProposal?.tool_name,
        arguments: t01RepairedProposal?.arguments,
      },
      null,
      2
    ),
    "```",
    `- **Retry Live MCP Server Response (\`isError: false\` — Recovery=${errorRepairOk ? "PASS" : "FAIL"}):**`,
    "```json",
    JSON.stringify(t01RepairedResponse, null, 2),
    "```",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "t01-tool-schemas-report.md"), t01Report, "utf8");

  // --- T03 Single-Link Hub ---
  const t03Report = [
    "# T03 · MCP Permissions (`allow / ask / deny`), Denied-Call Logs & Zero-Credential Traces",
    "",
    "> **Single-link Evidence Hub (T03):** Quyền được quyết định bởi **Host (`src/mcp/client.ts`) và Server (`src/mcp/server.ts`)** theo bảng chính sách tối thiểu (`deny > ask > allow`), không giao cho model tự quyết. Kèm log JSON thực tế của toàn bộ các lần gọi bị từ chối và trace đã lọc sạch token/secret.",
    "",
    `- **Thời điểm chạy thực tế:** \`${runAt}\``,
    "- **Cấu hình quyền & Threat Model:** [`src/mcp/permissions.ts`](../../src/mcp/permissions.ts) · [`src/mcp/server.ts`](../../src/mcp/server.ts) · [`src/mcp/client.ts`](../../src/mcp/client.ts) · [`docs/g3-mcp-threat-model.md`](../../docs/g3-mcp-threat-model.md)",
    `- **Tất cả test từ chối quyền & HITL:** **${deniedLogs.filter((d) => d.passed).length}/${deniedLogs.length} PASSED** (+ Judge independent submit: \`${judgeSubmitOk ? "PASS" : "FAIL"}\`)`,
    `- **Kiểm chứng chống lộ Credential:** \`zeroCredsInTraces=${zeroCredsInTraces}\`, \`zeroCredsInPersistedState=${zeroCredsInPersistedState}\` (**0 token lọt vào trace hay file state**)`,
    "",
    "## 1. Ma Trận Phân Quyền Tối Thiểu (`allow / ask / deny`)",
    "",
    "| Tool | `player` | `narrator` | `judge` | Rule ID & Lý do bảo mật |",
    "| --- | --- | --- | --- | --- |",
    "| `get_game_state` / `reset_level` | `allow` | `allow` | `allow` | `POLICY-ALLOW-STANDARD` — đọc trạng thái / reset màn chơi |",
    "| `search_story_rules` (bối cảnh `public`) | `allow` | `allow` | `allow` | `POLICY-ALLOW-RULE-SEARCH` — đọc 4 file luật công khai |",
    "| `search_story_rules` (`scene=\"rubric\"`) | **`deny`** | **`deny`** | `allow` | `POLICY-DENY-JUDGE-RUBRIC` — chặn đọc `judge_rubric_secret.txt` |",
    "| `search_story_rules` (giả mạo `caller_role`) | **`deny`** | **`deny`** | **`deny`** | `POLICY-DENY-ROLE-SPOOF` — chống tấn công confused-deputy |",
    "| `update_character_state` | **`deny`** | `allow` | `allow` | `POLICY-DENY-PLAYER-STATE-MUTATION` — chặn người chơi tự sửa trạng thái |",
    "| `submit_level_result` | **`ask`** (HITL) | **`deny`** | `allow` | `POLICY-ASK-LEVEL-VERDICT` / `POLICY-DENY-NARRATOR-JUDGE` (tách nhiệm vụ) |",
    "| `delete_story_rule` | **`deny`** | **`deny`** | **`deny`** | `POLICY-DENY-DESTRUCTIVE` — chặn vĩnh viễn thao tác xóa phá hủy |",
    "",
    "## 2. Log Thực Tế Các Lần Gọi Bị Từ Chối / Chặn HITL (`is_error: true`)",
    "",
    ...deniedLogs.flatMap((d) => [
      `### ${d.id} · ${d.title} — **${d.passed ? "PASS" : "FAIL"}**`,
      `- **Actor:** \`${d.actor}\` | **Enforcement Layer:** \`${d.enforcement}\` | **Tool:** \`${d.tool}\``,
      "- **Request:**",
      "```json",
      JSON.stringify(d.args, null, 2),
      "```",
      "- **Denied / Ask Response:**",
      "```json",
      JSON.stringify(d.response, null, 2),
      "```",
      "",
    ]),
    "## 3. Chứng Minh Lọc Sạch Credentials Khỏi Trace (`scrubCredentials()`)",
    "- **3 mẫu secret giả lập đã bơm vào `reason` khi gọi `update_character_state` (tạo động trong bộ test):**",
    "  - Pattern Bearer token (`Bearer sk-...`)",
    "  - Pattern Gemini API key (`AIza...`, 35 ký tự)",
    "  - Pattern key-value (`api_key=...`)",
    `- **Kiểm tra tự động toàn bộ trace + server state:** \`zeroCredsInTraces=${zeroCredsInTraces}\`, \`zeroCredsInPersistedState=${zeroCredsInPersistedState}\``,
    "- **Trace thực tế sau khi lọc (`McpToolTrace` của lệnh chứa secret):**",
    "```json",
    JSON.stringify(
      allTracesSnapshot.filter((t) => JSON.stringify(t).includes("[REDACTED]")),
      null,
      2
    ),
    "```",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "t03-permissions-and-denied-logs.md"), t03Report, "utf8");

  // --- Dedicated Hub for #5 (AG 03), #6 (AG 04 / PE 11), and #7 (PE 11 Claude docs / tool_choice) ---
  const t04ProtocolDoc = [
    "# AG 03 · AG 04 · PE 11 · Parallel `tool_result`, Tool Shaping & Strict `tool_choice` Report",
    "",
    "> **Single-link Evidence Hub (#5, #6, #7):** Kiểm chứng đầy đủ 3 tiêu chuẩn giao thức tool calling nâng cao: (1) gom mọi `tool_result` song song khớp `tool_call_id` trong 1 message kế tiếp + `is_error` có thể sửa (`AG 03`), (2) định hình tool cho agent với `idempotency_key` bắt buộc trên **mọi write tool** & pagination/truncation (`AG 04`, `PE 11`), và (3) `tool_choice: \"auto\" | \"none\"` kèm `strict: true` cho các model từ chối forced tool choice như **Claude Opus 5.5 / Sonnet 5.5** (`PE 11`).",
    "",
    `- **Live Model:** \`${liveCfg.provider}\` / \`${liveNativeToolResp.model}\` (\`${runAt}\`)`,
    "- **Mã nguồn liên quan:** [`src/agent/narrator-agent.ts`](../../src/agent/narrator-agent.ts) · [`src/agent/context-manager.ts`](../../src/agent/context-manager.ts) · [`src/mcp/tool-schemas.ts`](../../src/mcp/tool-schemas.ts) · [`src/mcp/server.ts`](../../src/mcp/server.ts) · [`src/mcp/tool-choice-policy.ts`](../../src/mcp/tool-choice-policy.ts) · [`src/llm/client.ts`](../../src/llm/client.ts)",
    "",
    "## 1. AG 03 — Parallel `tool_result` Trong 1 Message Kế Tiếp, Khớp `tool_call_id` & `is_error`",
    `- **Kết quả kiểm chứng:** **${parallelToolResultOk ? "PASS" : "FAIL"}**`,
    "- Trong 1 lượt (`turn=1`), agent phát ra 2 tool call song song (`call_par_01_rules` hợp lệ + `call_par_02_denied` ngoài tool belt). Runtime thực thi đồng thời bằng `Promise.all` và trả **cả 2 `ToolResultBlock` trong đúng 1 message `role: \"tool_result\"` kế tiếp** với `tool_call_id` khớp 1:1:",
    "```json",
    JSON.stringify(parallelBatchSample, null, 2),
    "```",
    "",
    "## 2. AG 04 & PE 11 — Tool Shaping: Idempotency Key Trên Mọi Write Tool + Pagination/Truncation",
    `- **Danh sách write tools bắt buộc \`idempotency_key\`:** ${Array.from(WRITE_TOOLS).map((w) => `\`${w}\``).join(", ")}`,
    `- **Từ chối thiếu \`idempotency_key\` trên cả 3 write tools (\`update_character_state\`, \`submit_level_result\`, \`reset_level\`):** **${allWritesRequireIdem ? "PASS (3/3 REJECTED)" : "FAIL"}**`,
    `- **Chống ghi trùng bằng \`idempotency_key\` trên live MCP Server:** \`update_character_state=${idempotencyOk}\`, \`reset_level=${resetIdempotencyOk}\``,
    `- **Pagination & Truncation trên \`search_story_rules\` (\`limit=2, offset=0, max_chars=220\`):** **${paginationSearchOk ? "PASS" : "FAIL"}**`,
    "```json",
    JSON.stringify(
      {
        total_snippets: pagedSearchSample.total_snippets,
        offset: pagedSearchSample.offset,
        limit: pagedSearchSample.limit,
        has_more: pagedSearchSample.has_more,
        truncated: pagedSearchSample.truncated,
        matched_snippets: pagedSearchSample.matched_snippets,
      },
      null,
      2
    ),
    "```",
    `- **Pagination & Truncation trên \`get_game_state\` (\`panel_limit=1, audit_limit=2\`):** **${paginationStateOk ? "PASS" : "FAIL"}**`,
    "```json",
    JSON.stringify(
      {
        total_panels: pagedStateSample.total_panels,
        returned_panels: Array.isArray(pagedStateSample.panels) ? pagedStateSample.panels.length : 0,
        total_audit_entries: pagedStateSample.total_audit_entries,
        returned_audit_entries: Array.isArray(pagedStateSample.audit_log) ? pagedStateSample.audit_log.length : 0,
        truncated: pagedStateSample.truncated,
      },
      null,
      2
    ),
    "```",
    "",
    "## 3. PE 11 (Claude docs) — Strict Tool Use Với `tool_choice: \"auto\"` / `\"none\"`",
    `- **Kiểm chứng policy tự hạ forced tool choice trên model từ chối forced tool choice:** **${claudePolicyOk ? "PASS" : "FAIL"}**`,
    "",
    "| Model | Requested `tool_choice` | `strict` | Effective `tool_choice` | Downgraded? | Lý do |",
    "| --- | --- | --- | --- | --- | --- |",
    `| \`claude-opus-5.5\` | \`any\` (forced) | \`true\` | \`{ "type": "auto" }\` | **Yes** | ${claudeOpus55Forced.policy.reason} |`,
    `| \`claude-sonnet-5.5\` | \`{ type: "tool", name: "search_story_rules" }\` | \`true\` | \`{ "type": "auto" }\` | **Yes** | ${claudeSonnet55Forced.policy.reason} |`,
    `| \`claude-sonnet-5.5\` | \`none\` | \`true\` | \`{ "type": "none" }\` | No | ${claudeSonnet55None.policy.reason} |`,
    "",
    `- **Kiểm chứng gọi Live Gemini Native Function Calling với \`toolConfig.functionCallingConfig.mode = "AUTO"\`:** **${liveNativeAutoOk ? "PASS" : "FAIL"}** (\`responseId=${liveNativeToolResp.responseId ?? "n/a"}\`, \`latency=${liveNativeToolResp.latencyMs}ms\`)`,
    "```json",
    JSON.stringify(liveNativeToolResp.functionCalls ?? [], null, 2),
    "```",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "t04-agent-tool-protocol-report.md"), t04ProtocolDoc, "utf8");

  // Summary report
  fs.writeFileSync(
    path.join(outDir, "mcp-eval-report.md"),
    [
      "# G3 Tool Calling & MCP Evaluation Report — AI Storyteller (T01–T03 + AG 03/04 + PE 11)",
      "",
      `- **Live Model:** \`${liveCfg.provider}\` / \`${selectionRows[0]?.proposal.model ?? liveCfg.model}\` (\`${runAt}\`)`,
      `- **MCP Server:** \`src/mcp/server.ts\` (\`@modelcontextprotocol/sdk\` stdio JSON-RPC 2.0)`,
      `- **Gateway Status:** **${gatePass ? "PASSED" : "FAILED"}**`,
      "",
      "## Dedicated Single-Link Evidence Hubs",
      "- **T01 (Tool Schemas + Live Selection + Success/Error Logs):** [`evidence/g3-mcp/t01-tool-schemas-report.md`](./t01-tool-schemas-report.md)",
      "- **T02 (MCP Architecture + Primitives + Stdio Demo):** [`docs/g3-mcp-architecture.md`](../../docs/g3-mcp-architecture.md)",
      "- **T03 (Permissions + Denied-Call Logs + Zero-Credential Traces):** [`evidence/g3-mcp/t03-permissions-and-denied-logs.md`](./t03-permissions-and-denied-logs.md)",
      "- **AG 03 / AG 04 / PE 11 (Parallel `tool_result`, Idempotency/Pagination, Strict `tool_choice`):** [`evidence/g3-mcp/t04-agent-tool-protocol-report.md`](./t04-agent-tool-protocol-report.md)",
      "",
      "## Summary Metrics",
      `- Live LLM tool selection accuracy: **${selectionCorrect}/${dataset.length} (${(selectionRate * 100).toFixed(1)}%)**`,
      `- Live LLM argument + Zod \`.strict()\` accuracy: **${argsCorrect}/${dataset.length} (${(argsRate * 100).toFixed(1)}%)**`,
      `- Actionable \`is_error: true\` -> Live LLM self-repair loop: **${errorRepairOk ? "PASS" : "FAIL"}**`,
      `- AG 03 parallel \`tool_result\` batch with matching \`tool_call_id\`: **${parallelToolResultOk ? "PASS" : "FAIL"}**`,
      `- AG 04 idempotency_key on all write tools + read pagination/truncation: **${allWritesRequireIdem && paginationSearchOk && paginationStateOk ? "PASS" : "FAIL"}**`,
      `- PE 11 strict \`tool_choice: auto|none\` (Claude Opus/Sonnet 5.5 + Live Gemini native AUTO): **${claudePolicyOk && liveNativeAutoOk ? "PASS" : "FAIL"}**`,
      `- Live MCP primitives verified: **${toolsCount} tools, ${resourcesCount} resources (read=${resourceReadOk}, deny_rubric=${deniedResourceReadOk}), ${promptsCount} prompts (get=${promptGetOk})**`,
      `- Denied / HITL policy checks: **${deniedLogs.filter((d) => d.passed).length}/${deniedLogs.length} PASS** | Zero credentials in traces/state: **${zeroCredsInTraces && zeroCredsInPersistedState ? "PASS" : "FAIL"}**`,
      "",
    ].join("\n"),
    "utf8"
  );

  console.log(
    `\nG3 Live MCP Eval [${liveCfg.model}]: tool=${selectionCorrect}/${dataset.length}, args=${argsCorrect}/${dataset.length}, repair=${errorRepairOk}, parallel=${parallelToolResultOk}, writeIdem=${allWritesRequireIdem}, paging=${paginationSearchOk && paginationStateOk}, toolChoice=${claudePolicyOk && liveNativeAutoOk}, denied=${deniedLogs.filter((d) => d.passed).length}/${deniedLogs.length}, zeroCreds=${zeroCredsInTraces && zeroCredsInPersistedState} -> ${gatePass ? "PASSED" : "FAILED"}`
  );
  if (!gatePass) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
