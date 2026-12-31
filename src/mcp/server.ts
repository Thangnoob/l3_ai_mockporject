import fs from "node:fs";
import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { TOOL_CATALOG, validateToolCall } from "./tool-schemas.ts";
import { evaluateToolPermission, scrubCredentials, type CallerRole } from "./permissions.ts";
import { loadStoryRules } from "../prompts/prompt-builder.ts";

interface StoryGameState {
  level_id: string;
  workflow_phase: "EDITING" | "SIMULATING" | "JUDGING" | "COMPLETED" | "RETRY";
  time_status: string;
  character_states: { minh: string; lan: string };
  panels: Array<{
    index: number;
    scene: string;
    character: string;
    prev_state: string;
    new_state: string;
    time_status: string;
    reason: string;
  }>;
  result: null | { passed: boolean; feedback: string; panel_summary: string[] };
  audit_log: Array<{ ts: string; tool: string; actor: string; decision: string; detail: string }>;
}

interface LevelDef {
  id: string;
  initial_time: string;
  initial_states: { minh: string; lan: string };
}

const STATE_PATH = process.env.STORYTELLER_STATE_FILE
  ? path.resolve(process.env.STORYTELLER_STATE_FILE)
  : path.join(process.cwd(), "data", "game_state.runtime.json");

const DEFAULT_STATE_PATH = path.join(process.cwd(), "data", "game_state.json");
const LEVELS_PATH = path.join(process.cwd(), "data", "levels.json");
const RULES_DIR = path.join(process.cwd(), "data", "story_rules");
const ACTOR_ROLE = (process.env.MCP_ACTOR_ROLE as CallerRole) ?? "player";
const processedIdempotencyKeys = new Map<string, string>();

function loadLevels(): LevelDef[] {
  return JSON.parse(fs.readFileSync(LEVELS_PATH, "utf8")) as LevelDef[];
}

function loadState(): StoryGameState {
  if (!fs.existsSync(STATE_PATH)) {
    fs.copyFileSync(DEFAULT_STATE_PATH, STATE_PATH);
  }
  return JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) as StoryGameState;
}

function saveState(state: StoryGameState): void {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), "utf8");
}

function appendAudit(state: StoryGameState, tool: string, decision: string, detail: string) {
  state.audit_log.push({
    ts: new Date().toISOString(),
    tool,
    actor: ACTOR_ROLE,
    decision,
    detail: scrubCredentials(detail),
  });
}

const server = new Server(
  {
    name: "ai-storyteller-mcp-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
      resources: {},
      prompts: {},
    },
  }
);

// --- Server Primitive 1: Tools ---
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOL_CATALOG.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: rawArgs } = request.params;
  const metaApproval = Boolean((request.params._meta as Record<string, unknown> | undefined)?.humanApproved);
  const state = loadState();

  const validation = validateToolCall(name, rawArgs ?? {});
  if (!validation.ok) {
    appendAudit(state, name, "schema_error", validation.error);
    saveState(state);
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ is_error: true, error: validation.error }) }],
    };
  }

  const perm = evaluateToolPermission({
    toolName: validation.toolName,
    args: validation.parsedArgs,
    actorRole: ACTOR_ROLE,
    humanApproved: metaApproval,
  });

  if (perm.decision !== "allow") {
    appendAudit(state, validation.toolName, perm.decision, `${perm.ruleId}: ${perm.reason}`);
    saveState(state);
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            is_error: true,
            decision: perm.decision,
            rule_id: perm.ruleId,
            error: perm.reason,
          }),
        },
      ],
    };
  }

  const args = validation.parsedArgs;

  if (validation.toolName === "get_game_state") {
    const panelLimit = typeof args.panel_limit === "number" ? args.panel_limit : 10;
    const auditLimit = typeof args.audit_limit === "number" ? args.audit_limit : 10;
    appendAudit(state, "get_game_state", "allow", "Returned Storyteller state");
    saveState(state);

    const panelsSlice = state.panels.slice(-panelLimit);
    const auditSlice = state.audit_log.slice(-auditLimit);
    const truncated = state.panels.length > panelLimit || state.audit_log.length > auditLimit;
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            level_id: state.level_id,
            workflow_phase: state.workflow_phase,
            time_status: state.time_status,
            character_states: state.character_states,
            panels: panelsSlice,
            total_panels: state.panels.length,
            result: state.result,
            audit_log: auditSlice,
            total_audit_entries: state.audit_log.length,
            truncated,
          }),
        },
      ],
    };
  }

  if (validation.toolName === "reset_level") {
    const idemKey = `reset_level:${String(args.idempotency_key)}`;
    if (processedIdempotencyKeys.has(idemKey)) {
      return { content: [{ type: "text", text: processedIdempotencyKeys.get(idemKey)! }] };
    }

    const levelId = String(args.level_id);
    const levels = loadLevels();
    const lv = levels.find((l) => l.id === levelId) ?? levels[0];
    const fresh: StoryGameState = {
      level_id: lv.id,
      workflow_phase: "EDITING",
      time_status: lv.initial_time,
      character_states: { ...lv.initial_states },
      panels: [],
      result: null,
      audit_log: [
        {
          ts: new Date().toISOString(),
          tool: "reset_level",
          actor: ACTOR_ROLE,
          decision: "allow",
          detail: `Initialized level ${lv.id}`,
        },
      ],
    };
    saveState(fresh);
    const payload = JSON.stringify({ ok: true, idempotency_key: String(args.idempotency_key), state: fresh });
    processedIdempotencyKeys.set(idemKey, payload);
    return { content: [{ type: "text", text: payload }] };
  }

  if (validation.toolName === "search_story_rules") {
    const scene = String(args.scene);
    const character = String(args.character);
    const currentState = String(args.current_state);
    const limit = typeof args.limit === "number" ? args.limit : 10;
    const offset = typeof args.offset === "number" ? args.offset : 0;
    const maxChars = typeof args.max_chars === "number" ? args.max_chars : 1500;
    const allowedLevels: Array<"public" | "judge_only"> =
      ACTOR_ROLE === "judge" ? ["public", "judge_only"] : ["public"];

    const rawDocs = loadStoryRules(allowedLevels, scene);
    const allMatchedLines = rawDocs.flatMap((d) =>
      d.content
        .split(/\r?\n/)
        .filter((l) => l.includes(`character=${character}`) || l.includes(currentState) || l.includes("RULE-"))
        .map((l) => `[${d.rule_id}] ${l.trim()}`)
    );

    const pagedSnippets = allMatchedLines.slice(offset, offset + limit);
    const hasMore = offset + limit < allMatchedLines.length;
    let docTruncated = false;
    const docs = rawDocs.map((d) => {
      if (d.content.length > maxChars) {
        docTruncated = true;
        return {
          ...d,
          content: `${d.content.slice(0, maxChars)}\n...[TRUNCATED ${d.content.length - maxChars} chars]`,
        };
      }
      return d;
    });

    appendAudit(
      state,
      "search_story_rules",
      "allow",
      `Rule lookup scene=${scene}, char=${character}, state=${currentState} -> ${docs.length} docs (offset=${offset}, limit=${limit})`
    );
    saveState(state);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: true,
            scene,
            character,
            current_state: currentState,
            total_snippets: allMatchedLines.length,
            offset,
            limit,
            has_more: hasMore,
            truncated: docTruncated || hasMore,
            docs,
            matched_snippets: pagedSnippets,
          }),
        },
      ],
    };
  }

  if (validation.toolName === "update_character_state") {
    const idemKey = args.idempotency_key ? `update_state:${String(args.idempotency_key)}` : undefined;
    if (idemKey && processedIdempotencyKeys.has(idemKey)) {
      return { content: [{ type: "text", text: processedIdempotencyKeys.get(idemKey)! }] };
    }

    const character = args.character as "minh" | "lan";
    const newState = String(args.new_state);
    const timeStatus = String(args.time_status);
    const reason = scrubCredentials(String(args.reason));
    const prevState = state.character_states[character];

    state.workflow_phase = "SIMULATING";
    state.character_states[character] = newState;
    state.time_status = timeStatus;
    state.panels.push({
      index: state.panels.length + 1,
      scene: reason.split(":")[0] || "panel",
      character,
      prev_state: prevState,
      new_state: newState,
      time_status: timeStatus,
      reason,
    });

    appendAudit(state, "update_character_state", "allow", `${character}: ${prevState} -> ${newState} (${timeStatus})`);
    saveState(state);

    const payload = JSON.stringify({
      ok: true,
      character,
      previous_state: prevState,
      new_state: newState,
      time_status: timeStatus,
      panel_count: state.panels.length,
      workflow_phase: state.workflow_phase,
    });
    if (idemKey) processedIdempotencyKeys.set(idemKey, payload);
    return { content: [{ type: "text", text: payload }] };
  }

  if (validation.toolName === "submit_level_result") {
    const idemKey = `submit_result:${String(args.idempotency_key)}`;
    if (processedIdempotencyKeys.has(idemKey)) {
      return { content: [{ type: "text", text: processedIdempotencyKeys.get(idemKey)! }] };
    }

    const passed = Boolean(args.passed);
    const feedback = String(args.feedback);
    const panelSummary = args.panel_summary as string[];

    state.workflow_phase = passed ? "COMPLETED" : "RETRY";
    state.result = { passed, feedback, panel_summary: panelSummary };

    appendAudit(state, "submit_level_result", "allow", `level=${String(args.level_id)}, passed=${passed}`);
    saveState(state);

    const payload = JSON.stringify({
      ok: true,
      workflow_phase: state.workflow_phase,
      result: state.result,
    });
    processedIdempotencyKeys.set(idemKey, payload);
    return { content: [{ type: "text", text: payload }] };
  }

  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ is_error: true, error: "Unhandled tool" }) }],
  };
});

// --- Server Primitive 2: Resources ---
server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: "story://state",
      name: "Current Storyteller WorldState",
      description: "Live JSON state of panels, character states, and workflow phase",
      mimeType: "application/json",
    },
    {
      uri: "story://rules/bedroom_rules.txt",
      name: "Bedroom Rules (public)",
      description: "Interaction rules for Bedroom scene",
      mimeType: "text/plain",
    },
    {
      uri: "story://rules/bus_stop_rules.txt",
      name: "Bus Stop Rules (public)",
      description: "Interaction rules for Bus Stop scene",
      mimeType: "text/plain",
    },
    {
      uri: "story://rules/school_rules.txt",
      name: "School Rules (public)",
      description: "Interaction rules for School scene",
      mimeType: "text/plain",
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const { uri } = request.params;
  if (uri === "story://state") {
    return {
      contents: [{ uri, mimeType: "application/json", text: JSON.stringify(loadState(), null, 2) }],
    };
  }
  const publicRules = new Set(["bedroom_rules.txt", "bus_stop_rules.txt", "school_rules.txt", "library_rules.txt"]);
  if (uri.startsWith("story://rules/")) {
    const fname = uri.replace("story://rules/", "");
    if (!publicRules.has(fname)) {
      throw new Error(`ACCESS_DENIED: Resource "${uri}" is not public`);
    }
    const text = fs.readFileSync(path.join(RULES_DIR, fname), "utf8");
    return { contents: [{ uri, mimeType: "text/plain", text }] };
  }
  throw new Error(`Unknown resource URI: ${uri}`);
});

// --- Server Primitive 3: Prompts ---
server.setRequestHandler(ListPromptsRequestSchema, async () => ({
  prompts: [
    {
      name: "narrate_panel",
      description: "Prompt template to narrate a single comic panel grounded in story rule files",
      arguments: [{ name: "scene", description: "Scene ID", required: true }],
    },
    {
      name: "judge_story_chain",
      description: "Prompt template for Judge Agent to evaluate 3-panel causal logic",
      arguments: [{ name: "level_id", description: "Level ID", required: true }],
    },
  ],
}));

server.setRequestHandler(GetPromptRequestSchema, async (request) => {
  const { name, arguments: promptArgs } = request.params;
  if (name === "narrate_panel") {
    const scene = promptArgs?.scene ?? "bedroom";
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Mô phỏng khung truyện tại bối cảnh "${scene}" đúng theo kho luật data/story_rules/ và cập nhật trạng thái nhân vật qua MCP tool.`,
          },
        },
      ],
    };
  }
  if (name === "judge_story_chain") {
    const levelId = promptArgs?.level_id ?? "level_1_minh_late";
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Đánh giá tính nhân quả chuỗi 3 khung truyện cho màn "${levelId}" và gọi submit_level_result.`,
          },
        },
      ],
    };
  }
  throw new Error(`Unknown prompt: ${name}`);
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("MCP Server fatal error:", err);
  process.exit(1);
});
