import fs from "node:fs";
import path from "node:path";

let envLoaded = false;

/**
 * Lightweight zero-dependency .env loader.
 * Loads KEY=VALUE pairs from `<cwd>/.env` without overwriting existing process.env variables.
 */
export function loadEnvFile(envPath = path.join(process.cwd(), ".env")): void {
  if (envLoaded) return;
  envLoaded = true;

  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let value = trimmed.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export type ResolvedLlmProvider = "gemini" | "openai" | "mock";

export interface LiveLlmConfig {
  provider: "gemini" | "openai";
  apiKey: string;
  model: string;
  minDelayMs: number;
}

export function resolveProvider(): ResolvedLlmProvider {
  loadEnvFile();
  const explicit = (process.env.LLM_PROVIDER ?? "").trim().toLowerCase();
  if (explicit === "gemini" || explicit === "openai" || explicit === "mock") {
    return explicit;
  }
  if (process.env.GEMINI_API_KEY?.trim()) return "gemini";
  if (process.env.OPENAI_API_KEY?.trim()) return "openai";
  return "mock";
}

export function requireLiveLlmConfig(): LiveLlmConfig {
  loadEnvFile();
  const explicit = (process.env.LLM_PROVIDER ?? "").trim().toLowerCase();
  const minDelayMs = Number(process.env.LLM_MIN_DELAY_MS ?? "2500");

  if (explicit === "openai" || (!explicit && !process.env.GEMINI_API_KEY && process.env.OPENAI_API_KEY)) {
    const apiKey = (process.env.OPENAI_API_KEY ?? "").trim();
    if (!apiKey || apiKey === "sk-...") {
      throw new Error(
        "Missing OPENAI_API_KEY in .env. Please add your real API key to .env (or switch to LLM_PROVIDER=gemini with GEMINI_API_KEY)."
      );
    }
    return {
      provider: "openai",
      apiKey,
      model: (process.env.OPENAI_MODEL ?? "gpt-4o-mini").trim(),
      minDelayMs: Number.isFinite(minDelayMs) ? Math.max(0, minDelayMs) : 500,
    };
  }

  const apiKey = (process.env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    throw new Error(
      [
        "Missing GEMINI_API_KEY in .env!",
        "This evaluation requires a real LLM API call (no mock/simulated results).",
        "Setup steps:",
        "  1. Copy .env.example to .env",
        "  2. Set GEMINI_API_KEY=<your free key from https://aistudio.google.com/apikey>",
        "  3. Re-run this evaluation command.",
      ].join("\n")
    );
  }

  return {
    provider: "gemini",
    apiKey,
    model: (process.env.GEMINI_MODEL ?? "gemini-2.5-flash").trim(),
    minDelayMs: Number.isFinite(minDelayMs) ? Math.max(0, minDelayMs) : 2500,
  };
}
