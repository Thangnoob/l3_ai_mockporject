import { TOOL_CATALOG, type ToolName } from "./tool-schemas.ts";

export type RequestedToolChoice = "auto" | "none" | "any" | { type: "tool"; name: ToolName };
export type SafeToolChoiceMode = "auto" | "none" | "any" | { type: "tool"; name: ToolName };

export interface ResolvedToolChoicePolicy {
  model: string;
  strictToolUse: boolean;
  rejectsForcedToolChoice: boolean;
  requestedChoice: RequestedToolChoice;
  effectiveChoice: SafeToolChoiceMode;
  wasDowngradedFromForced: boolean;
  reason: string;
}

/**
 * PE 11 (Claude docs + multi-provider strict tool use):
 * Models that reject forced tool_choice (`any` / `{ type: "tool", name }`) when strict tool use
 * or extended thinking is enabled — including Claude Opus 5.5, Claude Sonnet 5.5, Claude 4.5/4.6,
 * and thinking-enabled Gemini routes.
 */
const MODELS_REJECTING_FORCED_TOOL_CHOICE: RegExp[] = [
  /claude-(?:opus|sonnet)-(?:4[.-]5|4[.-]6|5[.-]5)/i,
  /claude-3[.-]7-sonnet/i,
];

export function modelRejectsForcedToolChoice(model: string, thinkingEnabled = false): boolean {
  if (thinkingEnabled) return true;
  return MODELS_REJECTING_FORCED_TOOL_CHOICE.some((pattern) => pattern.test(model));
}

export function resolveToolChoicePolicy(params: {
  model: string;
  requestedChoice?: RequestedToolChoice;
  strictToolUse?: boolean;
  thinkingEnabled?: boolean;
}): ResolvedToolChoicePolicy {
  const strictToolUse = params.strictToolUse ?? true;
  const requestedChoice: RequestedToolChoice = params.requestedChoice ?? "auto";
  const rejectsForced = modelRejectsForcedToolChoice(params.model, Boolean(params.thinkingEnabled));
  const isForcedRequest = requestedChoice === "any" || typeof requestedChoice === "object";

  if (rejectsForced && isForcedRequest) {
    return {
      model: params.model,
      strictToolUse,
      rejectsForcedToolChoice: true,
      requestedChoice,
      effectiveChoice: "auto",
      wasDowngradedFromForced: true,
      reason: `Model "${params.model}" rejects forced tool_choice with strict/thinking tool use; enforced safe tool_choice="auto".`,
    };
  }

  return {
    model: params.model,
    strictToolUse,
    rejectsForcedToolChoice: rejectsForced,
    requestedChoice,
    effectiveChoice: requestedChoice,
    wasDowngradedFromForced: false,
    reason:
      requestedChoice === "none"
        ? `Using tool_choice="none" (tools disabled for this turn).`
        : `Using tool_choice="${typeof requestedChoice === "string" ? requestedChoice : requestedChoice.name}" with strict=${strictToolUse}.`,
  };
}

/**
 * Strips fields not accepted by Gemini FunctionDeclaration parameters (e.g. additionalProperties)
 * while preserving strict schema semantics on Anthropic/OpenAI wire formats.
 */
function toGeminiParameters(schema: Record<string, unknown>): Record<string, unknown> {
  const clone: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "additionalProperties" || k === "minLength" || k === "maxLength" || k === "pattern" || k === "minimum" || k === "maximum" || k === "minItems" || k === "maxItems") {
      continue;
    }
    if (v && typeof v === "object" && !Array.isArray(v)) {
      clone[k] = toGeminiParameters(v as Record<string, unknown>);
    } else {
      clone[k] = v;
    }
  }
  return clone;
}

export function buildProviderToolPayload(params: {
  provider: "anthropic" | "openai" | "gemini";
  model: string;
  allowedTools: ToolName[];
  requestedChoice?: RequestedToolChoice;
  strictToolUse?: boolean;
  thinkingEnabled?: boolean;
}) {
  const policy = resolveToolChoicePolicy({
    model: params.model,
    requestedChoice: params.requestedChoice,
    strictToolUse: params.strictToolUse ?? true,
    thinkingEnabled: params.thinkingEnabled,
  });

  const selectedTools = TOOL_CATALOG.filter((t) => params.allowedTools.includes(t.name));

  if (params.provider === "anthropic") {
    const tool_choice =
      policy.effectiveChoice === "auto"
        ? { type: "auto" as const }
        : policy.effectiveChoice === "none"
          ? { type: "none" as const }
          : policy.effectiveChoice === "any"
            ? { type: "any" as const }
            : { type: "tool" as const, name: policy.effectiveChoice.name };

    return {
      policy,
      payload: {
        model: params.model,
        tool_choice,
        tools: selectedTools.map((t) => ({
          name: t.name,
          description: t.description,
          strict: policy.strictToolUse,
          input_schema: {
            ...t.inputSchema,
            additionalProperties: false,
          },
        })),
      },
    };
  }

  if (params.provider === "openai") {
    const tool_choice =
      policy.effectiveChoice === "auto"
        ? "auto"
        : policy.effectiveChoice === "none"
          ? "none"
          : policy.effectiveChoice === "any"
            ? "required"
            : { type: "function", function: { name: policy.effectiveChoice.name } };

    return {
      policy,
      payload: {
        model: params.model,
        tool_choice,
        tools: selectedTools.map((t) => ({
          type: "function" as const,
          function: {
            name: t.name,
            description: t.description,
            strict: policy.strictToolUse,
            parameters: {
              ...t.inputSchema,
              additionalProperties: false,
            },
          },
        })),
      },
    };
  }

  // Gemini native function calling config (AUTO / NONE)
  const mode =
    policy.effectiveChoice === "none"
      ? "NONE"
      : policy.effectiveChoice === "auto"
        ? "AUTO"
        : "ANY";

  return {
    policy,
    payload: {
      tools: [
        {
          functionDeclarations: selectedTools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: toGeminiParameters(t.inputSchema),
          })),
        },
      ],
      toolConfig: {
        functionCallingConfig: {
          mode,
        },
      },
    },
  };
}
