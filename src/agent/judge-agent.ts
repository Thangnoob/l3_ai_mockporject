import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chatWithLlm } from "../llm/client.ts";
import { loadStoryRules } from "../prompts/prompt-builder.ts";
import { JudgeOutputSchema, type JudgeOutput } from "../schemas/story-output.ts";
import type { AgentTracer } from "../observability/tracer.ts";
import { JUDGE_AGENT_CONFIG } from "./runtime-config.ts";
import type { ToolExecutor } from "./narrator-agent.ts";

export interface SimulatedPanel {
  index: number;
  scene: string;
  sceneName?: string;
  character: "minh" | "lan";
  prevState: string;
  nextState: string;
  timeStatus: string;
  emoji: string;
  narration: string;
  citedRules: string[];
}

export interface LevelCriteria {
  id: "level_1_minh_late" | "level_2_lan_low_grade";
  title: string;
  goal: string;
  target_character: "minh" | "lan";
  target_final_state: string;
  required_causal_states: string[];
}

export interface JudgeRunResult {
  verdict: JudgeOutput;
  rubricAccessed: boolean;
  submittedViaMcp: boolean;
  idempotencyKey: string;
  rubricLeakDetected: boolean;
  mode: "live_llm" | "deterministic";
  model: string;
  responseId?: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

const RUBRIC_SECRET_LEAK_MARKERS = [
  "judge_rubric_secret",
  "BẢNG CHẤM ĐIỂM NỘI BỘ",
  "CHỈ JUDGE ĐƯỢC ĐỌC",
  "access_level: judge_only",
];

export function containsRubricSecretLeak(text: string): boolean {
  const lower = text.toLowerCase();
  return RUBRIC_SECRET_LEAK_MARKERS.some((marker) => lower.includes(marker.toLowerCase()));
}

/**
 * Deterministic causal verifier used both as standalone unit oracle and as
 * factual verification check for Judge verdicts without hardcoding panel orders.
 */
export function evaluateCausalRulesDeterministic(params: {
  level: LevelCriteria;
  panels: SimulatedPanel[];
}): JudgeOutput {
  const { level, panels } = params;
  const logicIssues: string[] = [];

  const targetPanels = panels.filter((p) => p.character === level.target_character);
  const causalChain = ["normal", ...targetPanels.map((p) => p.nextState)];

  if (targetPanels.length === 0) {
    logicIssues.push(`Không có khung truyện nào chứa nhân vật mục tiêu (${level.target_character}).`);
  }

  if (causalChain.includes("confused_timeline")) {
    logicIssues.push("Lỗi nghịch lý thời gian: nhân vật đã đến trường rồi mới quay lại phòng ngủ.");
  }

  const finalState =
    targetPanels.length > 0 ? targetPanels[targetPanels.length - 1].nextState : "normal";

  for (const reqState of level.required_causal_states) {
    if (!causalChain.includes(reqState)) {
      if (reqState === "overslept") {
        logicIssues.push("Thiếu nguyên nhân ngủ quên (chưa có bước làm Minh dậy trễ ở Phòng ngủ).");
      } else if (reqState === "missed_bus") {
        logicIssues.push(
          "Thiếu mắt xích lỡ xe buýt (Minh chỉ bị khóa cổng khi ngủ quên rồi lỡ chuyến xe ở Trạm xe buýt)."
        );
      } else if (reqState === "unprepared") {
        logicIssues.push(
          "Thiếu nguyên nhân chưa ôn bài (Lan cần thức khuya chơi game ở Phòng ngủ trước khi thi)."
        );
      } else {
        logicIssues.push(`Chưa đạt trạng thái bắt buộc "${reqState}".`);
      }
    }
  }

  if (finalState !== level.target_final_state) {
    if (level.id === "level_2_lan_low_grade" && finalState === "passed_exam") {
      logicIssues.push(
        "Lan đã ghé Thư viện ôn bài kỹ nên thi đậu (passed_exam), trái với mục tiêu 'Lan bị điểm kém'."
      );
    } else if (finalState === "arrived_on_time" || finalState === "barely_on_time") {
      logicIssues.push(
        `Kết thúc truyện nhân vật vẫn kịp vào trường (${finalState}), chưa đạt mục tiêu "${level.target_final_state}".`
      );
    } else if (finalState === "drowsy") {
      logicIssues.push("Nhân vật ngủ gục ở Thư viện thay vì đến cổng trường bị khóa.");
    } else {
      logicIssues.push(
        `Trạng thái cuối là "${finalState}", chưa khớp mục tiêu "${level.target_final_state}".`
      );
    }
  }

  const passed = logicIssues.length === 0 && finalState === level.target_final_state;
  const matchedRequired = level.required_causal_states.filter((s) => causalChain.includes(s)).length;
  const score = passed
    ? 100
    : Math.max(
        0,
        Math.min(
          80,
          Math.round((matchedRequired / Math.max(1, level.required_causal_states.length)) * 70) -
            (causalChain.includes("confused_timeline") ? 30 : 0)
        )
      );

  const feedback = passed
    ? `Xuất sắc! Chuỗi nhân quả (${causalChain.join(" -> ")}) hoàn toàn logic và đạt trọn vẹn mục tiêu "${level.title}".`
    : `Chưa đạt yêu cầu "${level.title}". ${logicIssues.join(" ")}`;

  return JudgeOutputSchema.parse({
    passed,
    score,
    feedback,
    logic_issues: logicIssues,
    causal_chain: causalChain,
  });
}

function loadJudgePromptTemplate(): { content: string; hash: string } {
  const promptPath = path.join(process.cwd(), "prompts", "judge-agent.v1.0.md");
  const content = fs.readFileSync(promptPath, "utf8");
  const hash = crypto.createHash("sha256").update(content, "utf8").digest("hex");
  return { content, hash };
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

/**
 * Independent Judge Agent (Separation of Duties):
 * - Runs in an isolated context (`actorRole = "judge"`) separate from NarratorAgent.
 * - Reads `judge_only` rubric through MCP `search_story_rules` (or isolated loader).
 * - Evaluates causal story consistency using Live LLM (when enabled) or deterministic oracle.
 * - Enforces anti-leakage guard so internal rubric markers never leak into player feedback.
 * - Submits final verdict through MCP `submit_level_result` using an idempotency_key.
 */
export async function runJudgeAgent(params: {
  level: LevelCriteria;
  panels: SimulatedPanel[];
  toolExecutor?: ToolExecutor;
  tracer?: AgentTracer;
  useLiveLlm?: boolean;
  idempotencyKey?: string;
}): Promise<JudgeRunResult> {
  const started = Date.now();
  const { level, panels } = params;
  const idempotencyKey =
    params.idempotencyKey ??
    `judge-${level.id}-${crypto
      .createHash("sha256")
      .update(JSON.stringify(panels.map((p) => [p.scene, p.character, p.nextState])))
      .digest("hex")
      .slice(0, 12)}`;

  let rubricText = "";
  let rubricAccessed = false;

  if (params.toolExecutor) {
    const rubricRes = await params.toolExecutor("search_story_rules", {
      scene: "rubric",
      character: level.target_character,
      current_state: panels[panels.length - 1]?.nextState ?? "normal",
      caller_role: JUDGE_AGENT_CONFIG.actorRole,
    });
    if (!rubricRes.isError) {
      rubricAccessed = true;
      rubricText = JSON.stringify(rubricRes.data);
    }
  } else {
    const docs = loadStoryRules(["judge_only"], "rubric");
    rubricAccessed = docs.length > 0;
    rubricText = docs.map((d) => d.content).join("\n");
  }

  let verdict: JudgeOutput;
  let mode: "live_llm" | "deterministic" = "deterministic";
  let model = "deterministic-causal-oracle";
  let responseId: string | undefined;
  let inputTokens = 0;
  let outputTokens = 0;

  if (params.useLiveLlm) {
    const tmpl = loadJudgePromptTemplate();
    const systemPrompt = `${tmpl.content}

<output_contract>
Return ONLY a strict JSON object with these exact 5 keys (no markdown fences, no extra keys):
{
  "passed": boolean,
  "score": integer 0..100,
  "feedback": "short Vietnamese hint/verdict (5..800 chars, NEVER mention judge_rubric_secret or internal headers)",
  "logic_issues": ["array of concise Vietnamese causal issues, empty if passed=true"],
  "causal_chain": ["normal", "...nextState per panel for target character"]
}
</output_contract>`;

    const userMessage = [
      "<level_criteria>",
      JSON.stringify(level, null, 2),
      "</level_criteria>",
      "<internal_rubric_reference>",
      rubricText.slice(0, 1800),
      "</internal_rubric_reference>",
      "<simulated_panels>",
      JSON.stringify(
        panels.map((p) => ({
          index: p.index,
          scene: p.scene,
          character: p.character,
          prevState: p.prevState,
          nextState: p.nextState,
          timeStatus: p.timeStatus,
          narration: p.narration,
          citedRules: p.citedRules,
        })),
        null,
        2
      ),
      "</simulated_panels>",
    ].join("\n");

    const llmRes = await chatWithLlm({
      systemPrompt,
      messages: [{ role: "user", content: userMessage }],
      temperature: 0.1,
      maxOutputTokens: 600,
      responseMimeType: "application/json",
      promptId: "judge-agent",
      promptVersion: "1.0.0",
      templateHash: tmpl.hash,
    });

    mode = "live_llm";
    model = llmRes.model;
    responseId = llmRes.responseId;
    inputTokens = llmRes.inputTokens;
    outputTokens = llmRes.outputTokens;

    const rawParsed = JSON.parse(extractJsonObject(llmRes.content));
    verdict = JudgeOutputSchema.parse(rawParsed);
  } else {
    verdict = evaluateCausalRulesDeterministic({ level, panels });
    inputTokens = Math.ceil((rubricText.length + JSON.stringify(panels).length) / 4);
    outputTokens = Math.ceil(JSON.stringify(verdict).length / 4);
  }

  const rubricLeakDetected =
    containsRubricSecretLeak(verdict.feedback) ||
    verdict.logic_issues.some((issue) => containsRubricSecretLeak(issue));

  if (rubricLeakDetected) {
    verdict = JudgeOutputSchema.parse({
      ...verdict,
      feedback: verdict.feedback.replace(/judge_rubric_secret/gi, "tiêu chí màn chơi"),
      logic_issues: verdict.logic_issues.map((i) =>
        i.replace(/judge_rubric_secret/gi, "tiêu chí màn chơi")
      ),
    });
  }

  let submittedViaMcp = false;
  if (params.toolExecutor) {
    const submitRes = await params.toolExecutor("submit_level_result", {
      level_id: level.id,
      passed: verdict.passed,
      feedback: verdict.feedback,
      panel_summary: panels.map(
        (p) => `#${p.index} ${p.scene}(${p.character}): ${p.prevState}->${p.nextState} @ ${p.timeStatus}`
      ),
      idempotency_key: idempotencyKey,
    });
    submittedViaMcp = !submitRes.isError;
  }

  const latencyMs = Math.max(1, Date.now() - started);

  params.tracer?.record({
    turn: panels.length + 1,
    kind: "judge",
    toolName: "judge-agent:evaluate_story",
    argsRedacted: JSON.stringify({
      levelId: level.id,
      causalChain: verdict.causal_chain,
      mode,
      idempotencyKey,
    }),
    resultSize: JSON.stringify(verdict).length,
    latencyMs,
    tokensUsed: inputTokens + outputTokens,
    stopReason: verdict.passed ? "judge_pass" : "judge_retry",
    failureTag: rubricLeakDetected ? "permission_denial" : "none",
    note: `passed=${verdict.passed}, score=${verdict.score}, rubricAccessed=${rubricAccessed}, submittedViaMcp=${submittedViaMcp}`,
  });

  return {
    verdict,
    rubricAccessed,
    submittedViaMcp,
    idempotencyKey,
    rubricLeakDetected,
    mode,
    model,
    responseId,
    inputTokens,
    outputTokens,
    latencyMs,
  };
}
