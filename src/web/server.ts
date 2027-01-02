import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFile, resolveProvider } from "../config/env.ts";
import { StorytellerMcpClient } from "../mcp/client.ts";
import { loadAllLevels, runStoryOrchestrator, type PanelInput } from "../orchestrator/story-orchestrator.ts";
import { ThreeTierSkillLoader } from "../skills/skill-loader.ts";
import { runParallelEvaluatorWorkflow } from "../workflow/parallel-evaluator.ts";
import {
  assertPinnedModelPolicy,
  PRODUCTION_CONFIG,
  ProductionOpsMonitor,
} from "../workflow/production-config.ts";

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, statusCode: number, data: unknown) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function serveStaticFile(res: http.ServerResponse, filePath: string, contentType: string) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }
  res.writeHead(200, { "Content-Type": contentType });
  fs.createReadStream(filePath).pipe(res);
}

export interface StartedWebServer {
  server: http.Server;
  port: number;
  baseUrl: string;
  ops: ProductionOpsMonitor;
  close: () => Promise<void>;
}

/**
 * W03 Shipped GenAI Solution — AI Storyteller Local Web Server:
 * Serves the drag-and-drop interactive comic game (`web/`) connected to:
 * - StoryOrchestrator + Live MCP (`player` / `narrator` / `judge`)
 * - W02 Parallel Evaluator Workflow
 * - Production Ops Monitoring (`GET /api/ops/health`), Kill Switch (`POST /api/ops/kill-switch`),
 *   Pinned Model Policy, and User Feedback Channel (`POST /api/feedback`).
 */
export async function startStorytellerWebServer(opts?: {
  port?: number;
  stateFilePath?: string;
  feedbackPath?: string;
  dlqPath?: string;
}): Promise<StartedWebServer> {
  loadEnvFile();
  const WEB_DIR = path.join(process.cwd(), "web");
  const RUNTIME_STATE_PATH =
    opts?.stateFilePath ?? path.join(process.cwd(), "data", "game_state.runtime.json");

  const activeModel = process.env.GEMINI_MODEL ?? PRODUCTION_CONFIG.pinnedModels.primaryModel;
  const pinCheck = assertPinnedModelPolicy(activeModel);
  if (!pinCheck.ok) {
    throw new Error(`MODEL_PIN_POLICY_VIOLATION: ${pinCheck.reason}`);
  }

  const ops = new ProductionOpsMonitor({
    feedbackPath: opts?.feedbackPath,
    dlqPath: opts?.dlqPath,
  });

  const playerMcp = new StorytellerMcpClient({ actorRole: "player", stateFilePath: RUNTIME_STATE_PATH });
  const narratorMcp = new StorytellerMcpClient({ actorRole: "narrator", stateFilePath: RUNTIME_STATE_PATH });
  const judgeMcp = new StorytellerMcpClient({ actorRole: "judge", stateFilePath: RUNTIME_STATE_PATH });

  await Promise.all([playerMcp.connect(), narratorMcp.connect(), judgeMcp.connect()]);
  await judgeMcp.callTool("reset_level", {
    level_id: "level_1_minh_late",
    idempotency_key: `web-boot-reset-${Date.now()}`,
  });

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";

    try {
      // --- Static Web UI ---
      if (method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        return serveStaticFile(res, path.join(WEB_DIR, "index.html"), "text/html; charset=utf-8");
      }
      if (method === "GET" && url.pathname === "/styles.css") {
        return serveStaticFile(res, path.join(WEB_DIR, "styles.css"), "text/css; charset=utf-8");
      }
      if (method === "GET" && url.pathname === "/app.js") {
        return serveStaticFile(res, path.join(WEB_DIR, "app.js"), "application/javascript; charset=utf-8");
      }
      if (method === "GET" && url.pathname === "/comic-art.js") {
        return serveStaticFile(res, path.join(WEB_DIR, "comic-art.js"), "application/javascript; charset=utf-8");
      }

      // --- W03 Ops Monitoring & SLO Health ---
      if (method === "GET" && url.pathname === "/api/ops/health") {
        return sendJson(res, 200, ops.getHealthReport());
      }

      // --- W03 Runtime Kill Switch ---
      if (method === "POST" && url.pathname === "/api/ops/kill-switch") {
        const body = await readJsonBody(req);
        const active = Boolean(body.active);
        const reason = String(body.reason ?? (active ? "Activated via ops API" : "Deactivated via ops API"));
        const state = ops.setKillSwitch(active, reason);
        return sendJson(res, 200, { ok: true, killSwitch: state });
      }

      // --- W03 User Feedback Channel ---
      if (method === "POST" && url.pathname === "/api/feedback") {
        const body = await readJsonBody(req);
        const rating = body.rating === "down" ? "down" : "up";
        const saved = ops.recordUserFeedback({
          levelId: String(body.levelId ?? "level_1_minh_late"),
          traceId: String(body.traceId ?? "unknown"),
          rating,
          comment: String(body.comment ?? ""),
        });
        return sendJson(res, 201, { ok: true, feedback: saved });
      }

      // --- API: Bootstrap Levels & State ---
      if (method === "GET" && url.pathname === "/api/levels") {
        const levels = loadAllLevels();
        const stateRes = await playerMcp.callTool("get_game_state", {});
        return sendJson(res, 200, {
          levels,
          state: stateRes.data,
          llmProvider: resolveProvider(),
          pinnedModel: activeModel,
          killSwitchActive: ops.isKillSwitchActive(),
        });
      }

      // --- API: Live Incremental Panel Simulation ---
      if (method === "POST" && url.pathname === "/api/simulate-live") {
        if (ops.isKillSwitchActive()) {
          return sendJson(res, 503, {
            ok: false,
            code: "SERVICE_PAUSED_BY_KILL_SWITCH",
            error: "Hệ thống đang tạm dừng qua Kill Switch để bảo trì. Vui lòng thử lại sau.",
          });
        }

        const body = await readJsonBody(req);
        const levelId = (String(body.levelId ?? "level_1_minh_late") === "level_2_lan_low_grade"
          ? "level_2_lan_low_grade"
          : "level_1_minh_late") as "level_1_minh_late" | "level_2_lan_low_grade";
        const rawSlots = Array.isArray(body.slots) ? body.slots : [];

        const levels = loadAllLevels();
        const level = levels.find((l) => l.id === levelId) ?? levels[0];
        const activePanels: Array<{ slotIndex: number; panel: PanelInput }> = [];

        rawSlots.forEach((slot, idx) => {
          if (slot && typeof slot === "object") {
            const s = slot as Record<string, unknown>;
            const scene = typeof s.scene === "string" ? s.scene.trim() : "";
            const character = typeof s.character === "string" ? s.character.trim() : "";
            if (scene && (character === "minh" || character === "lan")) {
              activePanels.push({ slotIndex: idx, panel: { scene, character } });
            }
          }
        });

        if (activePanels.length === 0) {
          return sendJson(res, 200, {
            ok: true,
            levelId: level.id,
            slotResults: rawSlots.map(() => null),
            finalStates: level.initial_states,
            finalTime: level.initial_time,
            spans: [],
            traceId: "idle",
          });
        }

        const started = Date.now();
        const simResult = await runStoryOrchestrator({
          levelId: level.id,
          panels: activePanels.map((a) => a.panel),
          narratorToolExecutor: async (toolName, args) => {
            const r = await narratorMcp.callTool(toolName, args);
            return { isError: r.isError, data: r.data };
          },
          judgeToolExecutor: async (toolName, args) => {
            const r = await judgeMcp.callTool(toolName, args);
            return { isError: r.isError, data: r.data };
          },
        });

        ops.recordRun({
          runId: simResult.traceId,
          levelId: level.id,
          success: simResult.status === "COMPLETED",
          latencyMs: Math.max(1, Date.now() - started),
          tokensUsed: simResult.budgetSnapshot.tokensUsed,
          costUsd: simResult.budgetSnapshot.costUsd,
          rubricScore: simResult.evaluatorResult.bestScore,
        });

        const slotResults: Array<unknown> = rawSlots.map(() => null);
        activePanels.forEach((a, i) => {
          slotResults[a.slotIndex] = simResult.panels[i] ?? null;
        });

        return sendJson(res, 200, {
          ok: true,
          levelId: level.id,
          slotResults,
          finalStates: simResult.finalStates,
          finalTime: simResult.finalTime,
          verdict: activePanels.length >= level.max_panels ? simResult.verdict : null,
          workflowPhase: activePanels.length >= level.max_panels ? simResult.workflowPhase : "SIMULATING",
          traceId: simResult.traceId,
          spans: simResult.spans,
        });
      }

      // --- API: Run Full Storyteller Orchestrator + W02 Parallel Evaluator ---
      if (method === "POST" && url.pathname === "/api/run-story") {
        if (ops.isKillSwitchActive()) {
          return sendJson(res, 503, {
            ok: false,
            code: "SERVICE_PAUSED_BY_KILL_SWITCH",
            error: "Hệ thống đang tạm dừng qua Kill Switch. Không thực thi gọi LLM mới.",
          });
        }

        const body = await readJsonBody(req);
        const levelId = (String(body.levelId ?? "level_1_minh_late") === "level_2_lan_low_grade"
          ? "level_2_lan_low_grade"
          : "level_1_minh_late") as "level_1_minh_late" | "level_2_lan_low_grade";
        const rawPanels = Array.isArray(body.panels) ? body.panels : [];

        const panels: PanelInput[] = rawPanels
          .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
          .map((p) => ({
            scene: String(p.scene ?? ""),
            character: (String(p.character ?? "minh") === "lan" ? "lan" : "minh") as "minh" | "lan",
            customNote: p.customNote ? String(p.customNote) : undefined,
          }))
          .filter((p) => p.scene.length > 0);

        if (panels.length === 0) {
          return sendJson(res, 400, {
            error: "Vui lòng đặt ít nhất 1 khung bối cảnh + nhân vật trước khi chạy truyện!",
          });
        }

        const started = Date.now();
        const result = await runStoryOrchestrator({
          levelId,
          panels,
          narratorToolExecutor: async (toolName, args) => {
            const r = await narratorMcp.callTool(toolName, args);
            return { isError: r.isError, data: r.data };
          },
          judgeToolExecutor: async (toolName, args) => {
            const r = await judgeMcp.callTool(toolName, args);
            return { isError: r.isError, data: r.data };
          },
        });

        const parallelEval = await runParallelEvaluatorWorkflow({
          level: result.level,
          panels: result.panels,
          playerFacingFeedback: result.aggregatedReport.playerHint,
          useLivePacingLlm: false,
        });

        ops.recordRun({
          runId: result.traceId,
          levelId: result.level.id,
          success: result.status === "COMPLETED",
          latencyMs: Math.max(1, Date.now() - started),
          tokensUsed: result.budgetSnapshot.tokensUsed + parallelEval.totalTokens,
          costUsd: result.budgetSnapshot.costUsd,
          rubricScore: result.evaluatorResult.bestScore,
        });

        const mcpState = await playerMcp.callTool("get_game_state", {});

        return sendJson(res, 200, {
          ok: true,
          ...result,
          parallelEvaluation: parallelEval,
          mcpState: mcpState.data,
        });
      }

      // --- API: Test MCP Access Boundary ---
      if (method === "POST" && url.pathname === "/api/rules/search") {
        const body = await readJsonBody(req);
        const r = await playerMcp.callTool("search_story_rules", {
          scene: String(body.scene ?? "bedroom"),
          character: String(body.character ?? "minh"),
          current_state: String(body.currentState ?? "normal"),
          caller_role: "player",
        });
        return sendJson(res, r.isError ? 403 : 200, { ok: !r.isError, data: r.data });
      }

      // --- API: Run 3-Tier Skill Audit (`story-rules-audit`) ---
      if (method === "POST" && url.pathname === "/api/skill/audit") {
        const loader = new ThreeTierSkillLoader();
        loader.discoverSkills();
        loader.activateSkill("story-rules-audit");
        const audit = loader.runAuditScript(
          "story-rules-audit",
          path.join(process.cwd(), "data", "story_rules"),
          "player"
        );
        return sendJson(res, 200, { ok: audit.ok, audit, loadingTrace: loader.trace });
      }

      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: `Route not found: ${method} ${url.pathname}` }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  const targetPort = opts?.port ?? Number(process.env.PORT ?? 3000);
  await new Promise<void>((resolve) => {
    server.listen(targetPort, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : targetPort;

  return {
    server,
    port: actualPort,
    baseUrl: `http://127.0.0.1:${actualPort}`,
    ops,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.all([playerMcp.close(), narratorMcp.close(), judgeMcp.close()]);
    },
  };
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  startStorytellerWebServer()
    .then((started) => {
      console.log(`AI Storyteller Web v${PRODUCTION_CONFIG.serviceVersion} running at ${started.baseUrl}`);
      console.log(`Owner: ${PRODUCTION_CONFIG.owner.name} (${PRODUCTION_CONFIG.owner.handle}) | Pinned model: ${PRODUCTION_CONFIG.pinnedModels.primaryModel}`);
      const shutdown = async () => {
        await started.close();
        process.exit(0);
      };
      process.on("SIGINT", () => void shutdown());
      process.on("SIGTERM", () => void shutdown());
    })
    .catch((err) => {
      console.error("Failed to start AI Storyteller Web Server:", err);
      process.exit(1);
    });
}
