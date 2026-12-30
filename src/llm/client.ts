import { loadEnvFile, requireLiveLlmConfig, resolveProvider } from "../config/env.ts";
import type { PromptVersion } from "../prompts/prompt-builder.ts";
import type { NarratorOutput } from "../schemas/story-output.ts";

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
}

export interface LlmResponse {
  content: string;
  model: string;
  provider: "gemini" | "openai" | "mock";
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  timestamp: string;
  responseId?: string;
}

export interface LlmCallOptions {
  systemPrompt: string;
  userPrompt: string;
  promptVersion: PromptVersion;
  scene: string;
  character: string;
  currentState: string;
  timeStatus: string;
  validationFeedback?: string;
  /** When true, strictly refuses offline fallback and requires live Gemini/OpenAI API. */
  requireLive?: boolean;
}

let lastRequestCompletedAt = 0;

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
  const maxRetries = 5;
  let lastError: unknown;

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

    const body = {
      system_instruction: {
        parts: [{ text: opts.systemPrompt }],
      },
      contents: opts.messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      generationConfig,
    };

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
          content?: { parts?: Array<{ text?: string }> };
          finishReason?: string;
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
        };
        modelVersion?: string;
        responseId?: string;
      };

      const text = (json.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? "")
        .join("")
        .trim();

      return {
        content: text,
        model: json.modelVersion ?? cfg.model,
        provider: "gemini",
        inputTokens: json.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: json.usageMetadata?.candidatesTokenCount ?? 0,
        latencyMs: Date.now() - started,
        timestamp: new Date().toISOString(),
        responseId: json.responseId,
      };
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

    return {
      content: (json.choices[0]?.message?.content ?? "").trim(),
      model: json.model ?? cfg.model,
      provider: "openai",
      inputTokens: json.usage?.prompt_tokens ?? 0,
      outputTokens: json.usage?.completion_tokens ?? 0,
      latencyMs: Date.now() - started,
      timestamp: new Date().toISOString(),
      responseId: json.id,
    };
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Primary live LLM chat entrypoint (Gemini API Free Tier or OpenAI).
 * Strictly requires a live API key in `.env` — never returns mocked or hardcoded outputs.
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
 * Never used by G1 or G2 evaluation suites.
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

  if (opts.requireLive || provider === "gemini" || provider === "openai") {
    const userContent = opts.validationFeedback
      ? `${opts.userPrompt}\n\n[VALIDATION_FEEDBACK]\n${opts.validationFeedback}`
      : opts.userPrompt;
    return chatWithLlm({
      systemPrompt: opts.systemPrompt,
      messages: [{ role: "user", content: userContent }],
      temperature: 0.2,
      maxOutputTokens: 512,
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
  return {
    content,
    model: "offline-unit-test-adapter",
    provider: "mock",
    inputTokens: Math.ceil((opts.systemPrompt.length + opts.userPrompt.length) / 4),
    outputTokens: Math.ceil(content.length / 4),
    latencyMs: Math.max(1, Date.now() - started),
    timestamp: new Date().toISOString(),
  };
}
