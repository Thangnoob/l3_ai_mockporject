import crypto from "node:crypto";
import { loadEnvFile, requireLiveLlmConfig, resolveProvider } from "../config/env.ts";
import type { PromptVersion } from "../prompts/prompt-builder.ts";
import type { NarratorOutput } from "../schemas/story-output.ts";
import { buildProviderToolPayload, type RequestedToolChoice } from "../mcp/tool-choice-policy.ts";
import type { ToolName } from "../mcp/tool-schemas.ts";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatLlmOptions {
  systemPrompt: string;
  messages: ChatMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: "application/json" | "text/plain";
  /** PE 07: Optional Gemini reasoning depth per route (Gemini 3 uses thinkingLevel; Gemini 2.5 uses thinkingBudget). */
  thinkingLevel?: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";
  thinkingBudget?: number;
  /** PE 11: Native tool declarations with safe tool_choice ("auto" | "none") and strict schemas. */
  allowedTools?: ToolName[];
  toolChoice?: RequestedToolChoice;
  strictToolUse?: boolean;
  /** PE 18: Template audit metadata logged on every call. */
  promptId?: string;
  promptVersion?: string;
  templateHash?: string;
}

export interface PromptCallAuditEntry {
  timestamp: string;
  provider: "gemini" | "openai" | "mock";
  model: string;
  promptId: string;
  promptVersion: string;
  templateHash: string;
  responseId?: string;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  latencyMs: number;
}

export interface LlmResponse {
  content: string;
  functionCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  model: string;
  provider: "gemini" | "openai" | "mock";
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  latencyMs: number;
  timestamp: string;
  responseId?: string;
  promptId: string;
  promptVersion: string;
  templateHash: string;
}

export interface LlmCallOptions {
  systemPrompt: string;
  userPrompt: string;
  promptVersion: PromptVersion;
  promptId?: string;
  templateHash?: string;
  thinkingLevel?: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";
  thinkingBudget?: number;
  scene: string;
  character: string;
  currentState: string;
  timeStatus: string;
  validationFeedback?: string;
  /** When true, strictly refuses offline fallback and requires live Gemini/OpenAI API. */
  requireLive?: boolean;
}

let lastRequestCompletedAt = 0;
const promptCallAuditLog: PromptCallAuditEntry[] = [];

export function getPromptCallAuditLog(): PromptCallAuditEntry[] {
  return [...promptCallAuditLog];
}

export function clearPromptCallAuditLog(): void {
  promptCallAuditLog.length = 0;
}

function recordPromptAudit(entry: PromptCallAuditEntry): void {
  promptCallAuditLog.push(entry);
}

function resolveTemplateMeta(opts: {
  systemPrompt: string;
  promptId?: string;
  promptVersion?: string;
  templateHash?: string;
}): { promptId: string; promptVersion: string; templateHash: string } {
  const promptId = opts.promptId ?? "inline-prompt";
  const promptVersion = opts.promptVersion ?? "1.0.0";
  const templateHash =
    opts.templateHash ?? crypto.createHash("sha256").update(opts.systemPrompt, "utf8").digest("hex");
  return { promptId, promptVersion, templateHash };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForRateLimitSlot(minDelayMs: number): Promise<void> {
  if (minDelayMs <= 0) return;
  const elapsed = Date.now() - lastRequestCompletedAt;
  if (lastRequestCompletedAt > 0 && elapsed < minDelayMs) {
    await sleep(minDelayMs - elapsed);
  }
}

async function callGeminiApi(opts: ChatLlmOptions): Promise<LlmResponse> {
  const cfg = requireLiveLlmConfig();
  const meta = resolveTemplateMeta(opts);
  const maxRetries = 5;
  let lastError: unknown;
  let includeThinkingConfig = opts.thinkingLevel !== undefined || opts.thinkingBudget !== undefined;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    await waitForRateLimitSlot(cfg.minDelayMs);
    const started = Date.now();

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`;
    const generationConfig: Record<string, unknown> = {
      temperature: opts.temperature ?? 0.2,
      maxOutputTokens: opts.maxOutputTokens ?? 1024,
    };
    if (opts.responseMimeType) {
      generationConfig.responseMimeType = opts.responseMimeType;
    }
    if (includeThinkingConfig) {
      const isGemini3 = /gemini-3/i.test(cfg.model);
      if (isGemini3 && opts.thinkingLevel) {
        generationConfig.thinkingConfig = {
          thinkingLevel: opts.thinkingLevel,
        };
      } else if (!isGemini3 && opts.thinkingBudget !== undefined) {
        generationConfig.thinkingConfig = {
          thinkingBudget: opts.thinkingBudget,
        };
      } else if (opts.thinkingLevel) {
        const mappedBudget =
          opts.thinkingLevel === "MINIMAL"
            ? 0
            : opts.thinkingLevel === "LOW"
              ? 128
              : opts.thinkingLevel === "MEDIUM"
                ? 512
                : 1024;
        generationConfig.thinkingConfig = {
          thinkingBudget: mappedBudget,
        };
      }
    }

    const body: Record<string, unknown> = {
      system_instruction: {
        parts: [{ text: opts.systemPrompt }],
      },
      contents: opts.messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      generationConfig,
    };

    if (opts.allowedTools?.length) {
      const builtTools = buildProviderToolPayload({
        provider: "gemini",
        model: cfg.model,
        allowedTools: opts.allowedTools,
        requestedChoice: opts.toolChoice ?? "auto",
        strictToolUse: opts.strictToolUse ?? true,
        thinkingEnabled: opts.thinkingLevel === "MEDIUM" || opts.thinkingLevel === "HIGH" || (opts.thinkingBudget ?? 0) > 0,
      });
      Object.assign(body, builtTools.payload);
    }

    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": cfg.apiKey,
        },
        body: JSON.stringify(body),
      });

      lastRequestCompletedAt = Date.now();

      if (resp.status === 400 && includeThinkingConfig) {
        await resp.text();
        includeThinkingConfig = false;
        continue;
      }

      if (resp.status === 429 || resp.status === 503) {
        const retryAfterSec = Number(resp.headers.get("retry-after") ?? "0");
        const backoffMs = Math.max(retryAfterSec * 1000, attempt * 6000);
        const errText = await resp.text();
        lastError = new Error(`Gemini HTTP ${resp.status}: ${errText.slice(0, 300)}`);
        if (attempt < maxRetries) {
          console.warn(
            `[Gemini rate-limit/busy HTTP ${resp.status}] Waiting ${(backoffMs / 1000).toFixed(1)}s before retry ${attempt + 1}/${maxRetries}...`
          );
          await sleep(backoffMs);
          continue;
        }
        throw lastError;
      }

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`Gemini HTTP ${resp.status}: ${errText.slice(0, 400)}`);
      }

      const json = (await resp.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              text?: string;
              thought?: boolean;
              functionCall?: { name: string; args?: Record<string, unknown> };
            }>;
          };
          finishReason?: string;
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
        };
        modelVersion?: string;
        responseId?: string;
      };

      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => !p.thought && typeof p.text === "string")
        .map((p) => p.text ?? "")
        .join("")
        .trim();

      const functionCalls = parts
        .filter((p) => Boolean(p.functionCall))
        .map((p, idx) => ({
          id: `call_${json.responseId?.slice(0, 8) ?? "gem"}_${idx + 1}`,
          name: p.functionCall!.name,
          args: p.functionCall!.args ?? {},
        }));

      const res: LlmResponse = {
        content: text,
        functionCalls: functionCalls.length > 0 ? functionCalls : undefined,
        model: json.modelVersion ?? cfg.model,
        provider: "gemini",
        inputTokens: json.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: json.usageMetadata?.candidatesTokenCount ?? 0,
        thoughtTokens: json.usageMetadata?.thoughtsTokenCount ?? 0,
        latencyMs: Date.now() - started,
        timestamp: new Date().toISOString(),
        responseId: json.responseId,
        promptId: meta.promptId,
        promptVersion: meta.promptVersion,
        templateHash: meta.templateHash,
      };

      recordPromptAudit({
        timestamp: res.timestamp,
        provider: res.provider,
        model: res.model,
        promptId: res.promptId,
        promptVersion: res.promptVersion,
        templateHash: res.templateHash,
        responseId: res.responseId,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        thoughtTokens: res.thoughtTokens,
        latencyMs: res.latencyMs,
      });

      return res;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const transientNetwork = /fetch failed|ECONNRESET|ETIMEDOUT|socket/i.test(msg);
      if (transientNetwork && attempt < maxRetries) {
        const backoffMs = attempt * 4000;
        console.warn(`[Gemini network error] Waiting ${(backoffMs / 1000).toFixed(1)}s before retry ${attempt + 1}/${maxRetries}...`);
        await sleep(backoffMs);
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function callOpenAiApi(opts: ChatLlmOptions): Promise<LlmResponse> {
  const cfg = requireLiveLlmConfig();
  const meta = resolveTemplateMeta(opts);
  const maxRetries = 4;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    await waitForRateLimitSlot(cfg.minDelayMs);
    const started = Date.now();

    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: opts.temperature ?? 0.2,
        max_tokens: opts.maxOutputTokens ?? 1024,
        messages: [
          { role: "system", content: opts.systemPrompt },
          ...opts.messages.map((m) => ({ role: m.role, content: m.content })),
        ],
      }),
    });

    lastRequestCompletedAt = Date.now();

    if (resp.status === 429 || resp.status === 503) {
      const backoffMs = attempt * 5000;
      lastError = new Error(`OpenAI HTTP ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
      if (attempt < maxRetries) {
        await sleep(backoffMs);
        continue;
      }
      throw lastError;
    }

    if (!resp.ok) {
      throw new Error(`OpenAI HTTP ${resp.status}: ${(await resp.text()).slice(0, 400)}`);
    }

    const json = (await resp.json()) as {
      id?: string;
      model?: string;
      choices: Array<{ message: { content: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const res: LlmResponse = {
      content: (json.choices[0]?.message?.content ?? "").trim(),
      model: json.model ?? cfg.model,
      provider: "openai",
      inputTokens: json.usage?.prompt_tokens ?? 0,
      outputTokens: json.usage?.completion_tokens ?? 0,
      thoughtTokens: 0,
      latencyMs: Date.now() - started,
      timestamp: new Date().toISOString(),
      responseId: json.id,
      promptId: meta.promptId,
      promptVersion: meta.promptVersion,
      templateHash: meta.templateHash,
    };

    recordPromptAudit({
      timestamp: res.timestamp,
      provider: res.provider,
      model: res.model,
      promptId: res.promptId,
      promptVersion: res.promptVersion,
      templateHash: res.templateHash,
      responseId: res.responseId,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      thoughtTokens: 0,
      latencyMs: res.latencyMs,
    });

    return res;
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Primary live LLM chat entrypoint (Gemini API Free Tier or OpenAI).
 * Strictly requires a live API key in `.env` and logs template id, version, and SHA-256 hash on every call.
 */
export async function chatWithLlm(opts: ChatLlmOptions): Promise<LlmResponse> {
  const cfg = requireLiveLlmConfig();
  if (cfg.provider === "openai") {
    return callOpenAiApi(opts);
  }
  return callGeminiApi(opts);
}

/**
 * Offline deterministic fallback ONLY for explicit `LLM_PROVIDER=mock` unit tests (e.g., G4 runtime tests).
 * Never used by G1, G2, or G3 live evaluation suites.
 */
function resolveOfflineUnitTestPanel(params: {
  scene: string;
  character: string;
  currentState: string;
  timeStatus: string;
}): NarratorOutput {
  const { scene, character, currentState, timeStatus } = params;
  if (scene === "bedroom" && character === "minh") {
    return {
      narration: "Đồng hồ báo thức reo inh ỏi nhưng Minh vẫn tắt đi và trùm chăn ngủ nướng quá giờ.",
      emoji: "⏰😴",
      next_state: "overslept",
      time_status: "07:10",
      cited_rules: ["bedroom_rules"],
      is_unknown: false,
    };
  }
  if (scene === "bus_stop" && character === "minh" && currentState === "overslept") {
    return {
      narration: "Vì ngủ quên, Minh chạy hụt hơi ra trạm xe buýt nhưng chuyến xe đúng giờ vừa lăn bánh mất hút.",
      emoji: "🏃‍♂️💨🚌",
      next_state: "missed_bus",
      time_status: "07:25",
      cited_rules: ["bus_stop_rules"],
      is_unknown: false,
    };
  }
  if (scene === "school" && character === "lan" && currentState === "unprepared") {
    return {
      narration: "Lan bước vào phòng thi với cái đầu trống rỗng và nhận điểm kém.",
      emoji: "📝😰",
      next_state: "failed_exam",
      time_status: "09:00",
      cited_rules: ["school_rules"],
      is_unknown: false,
    };
  }
  return {
    narration: `Không tìm thấy luật tương tác cho bối cảnh "${scene}" trong kho quy tắc hiện tại của trò chơi.`,
    emoji: "❓",
    next_state: (currentState as NarratorOutput["next_state"]) || "normal",
    time_status: /^\d{2}:\d{2}$/.test(timeStatus) ? timeStatus : "06:30",
    cited_rules: [],
    is_unknown: true,
  };
}

export async function callLlm(opts: LlmCallOptions): Promise<LlmResponse> {
  loadEnvFile();
  const provider = resolveProvider();
  const meta = resolveTemplateMeta({
    systemPrompt: opts.systemPrompt,
    promptId: opts.promptId ?? "narrator-agent",
    promptVersion: opts.promptVersion,
    templateHash: opts.templateHash,
  });

  if (opts.requireLive || provider === "gemini" || provider === "openai") {
    const userContent = opts.validationFeedback
      ? `${opts.userPrompt}\n\n[VALIDATION_FEEDBACK]\n${opts.validationFeedback}`
      : opts.userPrompt;
    return chatWithLlm({
      systemPrompt: opts.systemPrompt,
      messages: [{ role: "user", content: userContent }],
      temperature: 0.2,
      maxOutputTokens: 512,
      thinkingLevel: opts.thinkingLevel,
      thinkingBudget: opts.thinkingBudget,
      promptId: meta.promptId,
      promptVersion: meta.promptVersion,
      templateHash: meta.templateHash,
    });
  }

  const started = Date.now();
  const resolved = resolveOfflineUnitTestPanel({
    scene: opts.scene,
    character: opts.character,
    currentState: opts.currentState,
    timeStatus: opts.timeStatus,
  });
  const content = JSON.stringify(resolved);
  const res: LlmResponse = {
    content,
    model: "offline-unit-test-adapter",
    provider: "mock",
    inputTokens: Math.ceil((opts.systemPrompt.length + opts.userPrompt.length) / 4),
    outputTokens: Math.ceil(content.length / 4),
    thoughtTokens: 0,
    latencyMs: Math.max(1, Date.now() - started),
    timestamp: new Date().toISOString(),
    promptId: meta.promptId,
    promptVersion: meta.promptVersion,
    templateHash: meta.templateHash,
  };
  recordPromptAudit({
    timestamp: res.timestamp,
    provider: res.provider,
    model: res.model,
    promptId: res.promptId,
    promptVersion: res.promptVersion,
    templateHash: res.templateHash,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    thoughtTokens: 0,
    latencyMs: res.latencyMs,
  });
  return res;
}
