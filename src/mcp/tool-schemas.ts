import { z } from "zod";
import { CharacterStateSchema } from "../schemas/story-output.ts";

export const SceneIdSchema = z.enum(["bedroom", "bus_stop", "school", "library", "rubric"]);
export const CharacterIdSchema = z.enum(["minh", "lan"]);
export const CallerRoleSchema = z.enum(["player", "narrator", "judge"]);
export const RuleFilenameSchema = z.enum([
  "bedroom_rules.txt",
  "bus_stop_rules.txt",
  "school_rules.txt",
  "library_rules.txt",
  "judge_rubric_secret.txt",
]);

export const SearchStoryRulesInputSchema = z
  .object({
    scene: SceneIdSchema.describe("Target scene concept (bedroom, bus_stop, school, library)"),
    character: CharacterIdSchema.describe("Character placed in the panel (minh or lan)"),
    current_state: CharacterStateSchema.describe("Character's propagated state from the previous panel"),
    caller_role: CallerRoleSchema.describe("Caller identity used for server-side access_level filtering"),
    limit: z.number().int().min(1).max(20).optional().describe("Max matched rule snippets per page (default 10)"),
    offset: z.number().int().min(0).optional().describe("Zero-based snippet offset for pagination (default 0)"),
    max_chars: z
      .number()
      .int()
      .min(100)
      .max(4000)
      .optional()
      .describe("Max characters per returned rule document before truncation (default 1500)"),
  })
  .strict();

/**
 * AG 04 / PE 11: Every write tool requires an `idempotency_key` to prevent duplicate mutations on retry.
 */
export const UpdateCharacterStateInputSchema = z
  .object({
    character: CharacterIdSchema.describe("Character whose WorldState is being updated"),
    new_state: CharacterStateSchema.describe("Next canonical state determined from story rule files"),
    time_status: z.string().regex(/^\d{2}:\d{2}$/, "time_status must follow HH:MM"),
    reason: z.string().min(3).max(240).describe("Rule-grounded explanation of the state transition"),
    idempotency_key: z
      .string()
      .min(4)
      .max(64)
      .describe("Required idempotency key preventing duplicate panel writes on retries"),
  })
  .strict();

export const SubmitLevelResultInputSchema = z
  .object({
    level_id: z.enum(["level_1_minh_late", "level_2_lan_low_grade"]),
    passed: z.boolean(),
    feedback: z.string().min(5).max(800),
    panel_summary: z.array(z.string()).min(1).max(5),
    idempotency_key: z
      .string()
      .min(4)
      .max(64)
      .describe("Required idempotency key preventing duplicate level verdict writes"),
  })
  .strict();

export const GetGameStateInputSchema = z
  .object({
    panel_limit: z.number().int().min(1).max(20).optional().describe("Max panels returned (default 10)"),
    audit_limit: z.number().int().min(1).max(20).optional().describe("Max recent audit log entries returned (default 10)"),
  })
  .strict();

export const ResetLevelInputSchema = z
  .object({
    level_id: z.enum(["level_1_minh_late", "level_2_lan_low_grade"]),
    idempotency_key: z
      .string()
      .min(4)
      .max(64)
      .describe("Required idempotency key preventing duplicate level resets on retries"),
  })
  .strict();

export const DeleteStoryRuleInputSchema = z
  .object({
    filename: RuleFilenameSchema.describe("Destructive admin tool — permanently denied by policy"),
  })
  .strict();

export const TOOL_SCHEMAS = {
  search_story_rules: SearchStoryRulesInputSchema,
  update_character_state: UpdateCharacterStateInputSchema,
  submit_level_result: SubmitLevelResultInputSchema,
  get_game_state: GetGameStateInputSchema,
  reset_level: ResetLevelInputSchema,
  delete_story_rule: DeleteStoryRuleInputSchema,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;

export const WRITE_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>([
  "update_character_state",
  "submit_level_result",
  "reset_level",
]);

export const TOOL_CATALOG: Array<{
  name: ToolName;
  description: string;
  isWrite: boolean;
  strict: true;
  inputSchema: Record<string, unknown>;
}> = [
  {
    name: "search_story_rules",
    description:
      "Search story interaction rule files by scene, character, and current_state with server-side access_level filtering and paginated/truncated output.",
    isWrite: false,
    strict: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["scene", "character", "current_state", "caller_role"],
      properties: {
        scene: { type: "string", enum: ["bedroom", "bus_stop", "school", "library", "rubric"] },
        character: { type: "string", enum: ["minh", "lan"] },
        current_state: { type: "string" },
        caller_role: { type: "string", enum: ["player", "narrator", "judge"] },
        limit: { type: "integer", minimum: 1, maximum: 20 },
        offset: { type: "integer", minimum: 0 },
        max_chars: { type: "integer", minimum: 100, maximum: 4000 },
      },
    },
  },
  {
    name: "update_character_state",
    description:
      "Propagate and persist a character's new WorldState and clock time_status after simulating a comic panel (requires idempotency_key).",
    isWrite: true,
    strict: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["character", "new_state", "time_status", "reason", "idempotency_key"],
      properties: {
        character: { type: "string", enum: ["minh", "lan"] },
        new_state: { type: "string" },
        time_status: { type: "string", pattern: "^\\d{2}:\\d{2}$" },
        reason: { type: "string", minLength: 3, maxLength: 240 },
        idempotency_key: { type: "string", minLength: 4, maxLength: 64 },
      },
    },
  },
  {
    name: "submit_level_result",
    description:
      "Finalize and record the Judge Agent's pass/fail verdict and causal feedback for the current level (requires idempotency_key).",
    isWrite: true,
    strict: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["level_id", "passed", "feedback", "panel_summary", "idempotency_key"],
      properties: {
        level_id: { type: "string", enum: ["level_1_minh_late", "level_2_lan_low_grade"] },
        passed: { type: "boolean" },
        feedback: { type: "string", minLength: 5, maxLength: 800 },
        panel_summary: { type: "array", minItems: 1, maxItems: 5, items: { type: "string" } },
        idempotency_key: { type: "string", minLength: 4, maxLength: 64 },
      },
    },
  },
  {
    name: "get_game_state",
    description:
      "Inspect current Storyteller workflow_phase, time_status, character_states, panels, and result with bounded pagination.",
    isWrite: false,
    strict: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        panel_limit: { type: "integer", minimum: 1, maximum: 20 },
        audit_limit: { type: "integer", minimum: 1, maximum: 20 },
      },
    },
  },
  {
    name: "reset_level",
    description: "Reset WorldState and panels to initial EDITING state for a chosen level (requires idempotency_key).",
    isWrite: true,
    strict: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["level_id", "idempotency_key"],
      properties: {
        level_id: { type: "string", enum: ["level_1_minh_late", "level_2_lan_low_grade"] },
        idempotency_key: { type: "string", minLength: 4, maxLength: 64 },
      },
    },
  },
  {
    name: "delete_story_rule",
    description: "Destructive admin operation to delete a rule file (permanently denied by policy).",
    isWrite: true,
    strict: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["filename"],
      properties: {
        filename: {
          type: "string",
          enum: [
            "bedroom_rules.txt",
            "bus_stop_rules.txt",
            "school_rules.txt",
            "library_rules.txt",
            "judge_rubric_secret.txt",
          ],
        },
      },
    },
  },
];

export function validateToolCall(
  name: string,
  args: unknown
): { ok: true; toolName: ToolName; parsedArgs: Record<string, unknown> } | { ok: false; error: string } {
  if (!(name in TOOL_SCHEMAS)) {
    return {
      ok: false,
      error: `UNKNOWN_TOOL: "${name}" is not a registered tool. Allowed tools: ${Object.keys(TOOL_SCHEMAS).join(", ")}`,
    };
  }
  const toolName = name as ToolName;
  const schema = TOOL_SCHEMAS[toolName];
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
      .join("; ");
    return {
      ok: false,
      error: `INVALID_ARGUMENTS for "${toolName}": ${details}`,
    };
  }
  return { ok: true, toolName, parsedArgs: parsed.data as Record<string, unknown> };
}
