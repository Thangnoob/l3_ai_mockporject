import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  computeTemplateHash,
  parsePromptMetadata,
  renderStrictTemplate,
  type BuiltPrompt,
  type StoryRuleDocument,
} from "./prompt-builder.ts";

export type ReasoningRouteName = "fast_narration" | "auditable_causal_audit";
export type ReasoningEffortLevel = "low" | "medium" | "high";

export interface RouteReasoningProfile {
  route: ReasoningRouteName;
  promptId: string;
  version: string;
  effort: ReasoningEffortLevel;
  thinkingLevel: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";
  thinkingBudget: number;
  useTaggedThinking: boolean;
  rationale: string;
}

/**
 * PE 07 + PE 08 Route-Level Reasoning Policy:
 * - Fast single-panel narration uses minimal reasoning depth (`thinkingLevel: "MINIMAL"` / `thinkingBudget: 0`)
 *   and raw JSON (no `<thinking>` tags).
 * - Multi-panel causal auditing uses deeper reasoning (`thinkingLevel: "MEDIUM"` / `thinkingBudget: 512` tuned via effort sweep)
 *   and tagged `<thinking>` / `<answer>` blocks ONLY where an auditable trace is needed.
 */
export const ROUTE_REASONING_PROFILES: Record<ReasoningRouteName, RouteReasoningProfile> = {
  fast_narration: {
    route: "fast_narration",
    promptId: "narrator-agent",
    version: "1.1.0",
    effort: "low",
    thinkingLevel: "MINIMAL",
    thinkingBudget: 0,
    useTaggedThinking: false,
    rationale: "Single-panel narration prioritizes low latency and direct machine-readable JSON without verbose trace tags.",
  },
  auditable_causal_audit: {
    route: "auditable_causal_audit",
    promptId: "causal-audit-route",
    version: "1.0.0",
    effort: "medium",
    thinkingLevel: "MEDIUM",
    thinkingBudget: 512,
    useTaggedThinking: true,
    rationale:
      "Multi-panel causal chain verification requires step-by-step auditable <thinking> trace before machine-parsed <answer> JSON.",
  },
};

export const EFFORT_THINKING_LEVELS: Record<ReasoningEffortLevel, "MINIMAL" | "MEDIUM" | "HIGH"> = {
  low: "MINIMAL",
  medium: "MEDIUM",
  high: "HIGH",
};

export const EFFORT_THINKING_BUDGETS: Record<ReasoningEffortLevel, number> = {
  low: 0,
  medium: 512,
  high: 1024,
};

export const CausalAuditAnswerSchema = z
  .object({
    verdict: z.enum(["passed", "failed", "insufficient_evidence"]),
    final_state: z.string().min(1).max(64),
    causal_chain: z.array(z.string()).min(1).max(6),
    cited_rules: z.array(z.string()),
    reason: z.string().min(5).max(400),
  })
  .strict();

export type CausalAuditAnswer = z.infer<typeof CausalAuditAnswerSchema>;

export function buildCausalAuditPrompt(params: {
  levelId: string;
  levelGoal: string;
  character: "minh" | "lan";
  initialState: string;
  panelSequence: string[];
  rules: StoryRuleDocument[];
}): BuiltPrompt {
  const templatePath = path.join(process.cwd(), "prompts", "causal-audit-route.v1.0.md");
  const systemRaw = fs.readFileSync(templatePath, "utf8");
  const meta = parsePromptMetadata(systemRaw);

  const rulesBlock = params.rules
    .map(
      (r) =>
        `  <rule_document id="${r.rule_id}" scene="${r.scene}" access_level="${r.access_level}">\n${r.content}\n  </rule_document>`
    )
    .join("\n");

  const userTemplate = [
    "<story_rules_context>",
    "{{story_rules_context}}",
    "</story_rules_context>",
    "",
    "<untrusted_panel_input>",
    "{{audit_case_json}}",
    "</untrusted_panel_input>",
  ].join("\n");

  const userPrompt = renderStrictTemplate(
    userTemplate,
    {
      story_rules_context: rulesBlock || "  <!-- No public rules loaded -->",
      audit_case_json: JSON.stringify({
        level_id: params.levelId,
        level_goal: params.levelGoal,
        character: params.character,
        initial_state: params.initialState,
        panel_sequence: params.panelSequence,
      }),
    },
    { escapeKeys: ["audit_case_json"] }
  );

  return {
    promptId: meta.promptId,
    version: meta.version,
    templateHash: computeTemplateHash(`${systemRaw}\n---\n${userTemplate}`),
    modelPin: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
    systemPrompt: systemRaw,
    userPrompt,
  };
}

export function parseTaggedReasoningOutput(raw: string): {
  hasThinkingTag: boolean;
  hasAnswerTag: boolean;
  thinking: string;
  answerRaw: string;
  parsedAnswer?: CausalAuditAnswer;
  error?: string;
} {
  const thinkingMatch = raw.match(/<thinking>([\s\S]*?)<\/thinking>/i);
  const answerMatch = raw.match(/<answer>([\s\S]*?)<\/answer>/i);

  const hasThinkingTag = Boolean(thinkingMatch);
  const hasAnswerTag = Boolean(answerMatch);
  const thinking = thinkingMatch ? thinkingMatch[1].trim() : "";
  const answerRaw = answerMatch ? answerMatch[1].trim() : "";

  if (!hasThinkingTag || !hasAnswerTag) {
    return {
      hasThinkingTag,
      hasAnswerTag,
      thinking,
      answerRaw,
      error: `Missing required tags (thinking=${hasThinkingTag}, answer=${hasAnswerTag})`,
    };
  }

  const cleanedJson = answerRaw.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1").trim();
  try {
    const parsed = CausalAuditAnswerSchema.safeParse(JSON.parse(cleanedJson));
    if (!parsed.success) {
      return {
        hasThinkingTag,
        hasAnswerTag,
        thinking,
        answerRaw,
        error: parsed.error.issues.map((i) => `${i.path.join(".")}:${i.message}`).join("; "),
      };
    }
    return {
      hasThinkingTag,
      hasAnswerTag,
      thinking,
      answerRaw,
      parsedAnswer: parsed.data,
    };
  } catch (e) {
    return {
      hasThinkingTag,
      hasAnswerTag,
      thinking,
      answerRaw,
      error: `Answer JSON parse error: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
