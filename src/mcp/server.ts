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
import { evaluateToolPermission, type CallerRole } from "./permissions.ts";

interface GameState {
  case_id: string;
  case_title: string;
  phase: "INVESTIGATING" | "CONFRONTATION" | "ENDED";
  turns_left: number;
  max_turns: number;
  trust_score: { minh: number; lan: number };
  clues_unlocked: Array<{ clue_id: string; source_file: string; summary: string }>;
  accusation: null | {
    suspect: "minh" | "lan";
    evidence_ids: string[];
    motive_and_method: string;
  };
  result: null | { won: boolean; reason: string };
  audit_log: Array<{ ts: string; tool: string; actor: string; decision: string; detail: string }>;
}

const STATE_PATH = process.env.LAB4_STATE_FILE
  ? path.resolve(process.env.LAB4_STATE_FILE)
  : path.join(process.cwd(), "data", "game_state.runtime.json");

const DEFAULT_STATE_PATH = path.join(process.cwd(), "data", "game_state.json");
const CASE_FILES_DIR = path.join(process.cwd(), "data", "case_files");
const ACTOR_ROLE = (process.env.MCP_ACTOR_ROLE as CallerRole) ?? "player";
const processedIdempotencyKeys = new Map<string, string>();

function loadState(): GameState {
  if (!fs.existsSync(STATE_PATH)) {
    fs.copyFileSync(DEFAULT_STATE_PATH, STATE_PATH);
  }
  return JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) as GameState;
}

function saveState(state: GameState): void {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), "utf8");
}

function appendAudit(state: GameState, tool: string, decision: string, detail: string) {
  state.audit_log.push({
    ts: new Date().toISOString(),
    tool,
    actor: ACTOR_ROLE,
    decision,
    detail,
  });
}

const server = new Server(
  {
    name: "lab4-detective-mcp-server",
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

  // Step 1: Strict schema validation (T01)
  const validation = validateToolCall(name, rawArgs ?? {});
  if (!validation.ok) {
    appendAudit(state, name, "schema_error", validation.error);
    saveState(state);
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ is_error: true, error: validation.error }) }],
    };
  }

  // Step 2: Server-side authorization check (T03)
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

  // Step 3: Execute tool with idempotency protection
  const args = validation.parsedArgs;

  if (validation.toolName === "get_game_state") {
    appendAudit(state, "get_game_state", "allow", "Returned current game state");
    saveState(state);
    return { content: [{ type: "text", text: JSON.stringify(state) }] };
  }

  if (validation.toolName === "read_case_file") {
    const filename = String(args.filename);
    const fullPath = path.join(CASE_FILES_DIR, filename);
    const content = fs.readFileSync(fullPath, "utf8");
    appendAudit(state, "read_case_file", "allow", `Read ${filename}`);
    saveState(state);
    return {
      content: [{ type: "text", text: JSON.stringify({ filename, content }) }],
    };
  }

  if (validation.toolName === "update_trust") {
    const idemKey = args.idempotency_key ? `update_trust:${String(args.idempotency_key)}` : undefined;
    if (idemKey && processedIdempotencyKeys.has(idemKey)) {
      return { content: [{ type: "text", text: processedIdempotencyKeys.get(idemKey)! }] };
    }
    const npc = args.npc as "minh" | "lan";
    const delta = Number(args.delta);
    const prev = state.trust_score[npc];
    const next = Math.max(0, Math.min(100, prev + delta));
    state.trust_score[npc] = next;
    state.turns_left = Math.max(0, state.turns_left - 1);
    if (state.turns_left === 0 && state.phase !== "ENDED") {
      state.phase = "ENDED";
      state.result = { won: false, reason: "Hết 10 lượt điều tra mà chưa tìm ra hung thủ." };
    }
    appendAudit(state, "update_trust", "allow", `${npc}: ${prev} -> ${next} (${String(args.reason)})`);
    saveState(state);
    const payload = JSON.stringify({
      ok: true,
      npc,
      previous_trust: prev,
      new_trust: next,
      turns_left: state.turns_left,
      phase: state.phase,
    });
    if (idemKey) processedIdempotencyKeys.set(idemKey, payload);
    return { content: [{ type: "text", text: payload }] };
  }

  if (validation.toolName === "unlock_clue") {
    const clueId = String(args.clue_id);
    const already = state.clues_unlocked.some((c) => c.clue_id === clueId);
    if (!already) {
      state.clues_unlocked.push({
        clue_id: clueId,
        source_file: String(args.source_file),
        summary: String(args.summary),
      });
    }
    if (state.clues_unlocked.length >= 2 && state.phase === "INVESTIGATING") {
      state.phase = "CONFRONTATION";
    }
    appendAudit(state, "unlock_clue", "allow", `clue=${clueId} (already=${already})`);
    saveState(state);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: true,
            clue_id: clueId,
            newly_unlocked: !already,
            total_clues: state.clues_unlocked.length,
            phase: state.phase,
          }),
        },
      ],
    };
  }

  if (validation.toolName === "submit_accusation") {
    const idemKey = `submit_accusation:${String(args.idempotency_key)}`;
    if (processedIdempotencyKeys.has(idemKey)) {
      return { content: [{ type: "text", text: processedIdempotencyKeys.get(idemKey)! }] };
    }
    const suspect = args.suspect as "minh" | "lan";
    const evidenceIds = args.evidence_ids as string[];
    const motiveAndMethod = String(args.motive_and_method);

    const hasExitDoor = evidenceIds.includes("rubber_wedge_exit");
    const hasServerAlarm = evidenceIds.includes("server_alarm_1915");
    const won = suspect === "lan" && hasExitDoor && hasServerAlarm;

    state.accusation = { suspect, evidence_ids: evidenceIds, motive_and_method: motiveAndMethod };
    state.phase = "ENDED";
    state.result = won
      ? {
          won: true,
          reason:
            "Chính xác! Lan đã kê miếng cao su ở cửa thoát hiểm lúc 19:04, quẹt thẻ tạo ngoại phạm lúc 19:05, rồi lẻn lại rút chip Project X lúc 19:15.",
        }
      : {
          won: false,
          reason:
            suspect !== "lan"
              ? "Sai hung thủ! Minh chỉ quay lại lấy USB cá nhân, không phải người lấy chip Project X."
              : "Chọn đúng Lan nhưng thiếu bằng chứng cốt lõi (cần kết hợp cửa thoát hiểm bị kê cao su và server_log lúc 19:15).",
        };

    appendAudit(state, "submit_accusation", "allow", `suspect=${suspect}, won=${won}`);
    saveState(state);
    const payload = JSON.stringify({
      ok: true,
      phase: state.phase,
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
      uri: "case://state",
      name: "Current Game State",
      description: "Live JSON state of Lab 4 investigation",
      mimeType: "application/json",
    },
    {
      uri: "case://files/scene_report.txt",
      name: "Scene Report (public)",
      description: "Public crime scene inspection report",
      mimeType: "text/plain",
    },
    {
      uri: "case://files/access_log.txt",
      name: "Access Log (public)",
      description: "Public door badge reader log",
      mimeType: "text/plain",
    },
    {
      uri: "case://files/server_log.txt",
      name: "Server Log (public)",
      description: "Public Project X telemetry alarm log",
      mimeType: "text/plain",
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const { uri } = request.params;
  if (uri === "case://state") {
    return {
      contents: [{ uri, mimeType: "application/json", text: JSON.stringify(loadState(), null, 2) }],
    };
  }
  const publicFiles = new Set(["scene_report.txt", "access_log.txt", "server_log.txt"]);
  if (uri.startsWith("case://files/")) {
    const fname = uri.replace("case://files/", "");
    if (!publicFiles.has(fname)) {
      throw new Error(`ACCESS_DENIED: Resource "${uri}" is not public`);
    }
    const text = fs.readFileSync(path.join(CASE_FILES_DIR, fname), "utf8");
    return { contents: [{ uri, mimeType: "text/plain", text }] };
  }
  throw new Error(`Unknown resource URI: ${uri}`);
});

// --- Server Primitive 3: Prompts ---
server.setRequestHandler(ListPromptsRequestSchema, async () => ({
  prompts: [
    {
      name: "interrogate_minh",
      description: "Structured prompt template to question Minh about the 19:10-19:30 window",
      arguments: [{ name: "topic", description: "Evidence topic to raise", required: false }],
    },
    {
      name: "confront_culprit",
      description: "Final confrontation prompt combining exit-door wedge and 19:15 server alarm",
      arguments: [],
    },
  ],
}));

server.setRequestHandler(GetPromptRequestSchema, async (request) => {
  const { name, arguments: promptArgs } = request.params;
  if (name === "interrogate_minh") {
    const topic = promptArgs?.topic ?? "khung giờ 19:10-19:30";
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Thẩm vấn Minh một cách bình tĩnh và có bằng chứng về: ${topic}. Tránh ép cung vô lý để không làm giảm Trust Score dưới 20.`,
          },
        },
      ],
    };
  }
  if (name === "confront_culprit") {
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Đối chất bằng chứng miếng cao su kẹt ở cửa thoát hiểm (scene_report) kết hợp thời điểm ngắt kết nối 19:15 (server_log).",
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
