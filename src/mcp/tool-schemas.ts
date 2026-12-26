import { z } from "zod";

export const ClueIdSchema = z.enum([
  "rubber_wedge_exit",
  "badge_gap_1905_1910",
  "server_alarm_1915",
  "minh_usb_secret",
  "lan_alibi_contradiction",
]);

export const CaseFilenameSchema = z.enum([
  "scene_report.txt",
  "access_log.txt",
  "server_log.txt",
  "minh_secret.txt",
  "lan_secret.txt",
]);

export const CallerRoleSchema = z.enum(["player", "minh", "lan"]);

export const UpdateTrustInputSchema = z
  .object({
    npc: z.enum(["minh", "lan"]).describe("Target NPC whose trust score should change"),
    delta: z
      .number()
      .int()
      .min(-20)
      .max(25)
      .describe("Integer trust change bounded to [-20, +25] per turn"),
    reason: z.string().min(3).max(200).describe("Actionable justification based on player dialogue"),
    idempotency_key: z
      .string()
      .min(4)
      .max(64)
      .optional()
      .describe("Optional key preventing duplicate trust mutations on retry"),
  })
  .strict();

export const UnlockClueInputSchema = z
  .object({
    clue_id: ClueIdSchema.describe("Canonical identifier of the discovered clue"),
    source_file: CaseFilenameSchema.describe("Exact case file supporting this clue"),
    summary: z.string().min(5).max(300).describe("Short factual summary grounded in the source file"),
  })
  .strict();

export const SubmitAccusationInputSchema = z
  .object({
    suspect: z.enum(["minh", "lan"]).describe("Accused culprit"),
    evidence_ids: z
      .array(ClueIdSchema)
      .min(1)
      .describe("Unlocked clue IDs supporting the accusation"),
    motive_and_method: z
      .string()
      .min(10)
      .max(500)
      .describe("Explanation of how and why the culprit stole Project X"),
    idempotency_key: z
      .string()
      .min(4)
      .max(64)
      .describe("Mandatory idempotency key for irreversible game-ending accusation"),
  })
  .strict();

export const ReadCaseFileInputSchema = z
  .object({
    filename: CaseFilenameSchema.describe("Target case file name inside data/case_files/"),
    caller_role: CallerRoleSchema.describe("Role of the requester used for server-side access_level check"),
  })
  .strict();

export const GetGameStateInputSchema = z.object({}).strict();

export const DeleteCaseFileInputSchema = z
  .object({
    filename: CaseFilenameSchema.describe("Case file to delete (restricted — denied by policy)"),
  })
  .strict();

export const TOOL_SCHEMAS = {
  update_trust: UpdateTrustInputSchema,
  unlock_clue: UnlockClueInputSchema,
  submit_accusation: SubmitAccusationInputSchema,
  read_case_file: ReadCaseFileInputSchema,
  get_game_state: GetGameStateInputSchema,
  delete_case_file: DeleteCaseFileInputSchema,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;

export const TOOL_CATALOG: Array<{
  name: ToolName;
  description: string;
  inputSchema: Record<string, unknown>;
}> = [
  {
    name: "update_trust",
    description:
      "Update an NPC's trust score (minh or lan) based on investigator behavior. Clamped 0..100; delta must be between -20 and +25.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["npc", "delta", "reason"],
      properties: {
        npc: { type: "string", enum: ["minh", "lan"] },
        delta: { type: "integer", minimum: -20, maximum: 25 },
        reason: { type: "string", minLength: 3, maxLength: 200 },
        idempotency_key: { type: "string", minLength: 4, maxLength: 64 },
      },
    },
  },
  {
    name: "unlock_clue",
    description:
      "Record a verified clue in game_state.json once supported by a valid case file or NPC testimony.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["clue_id", "source_file", "summary"],
      properties: {
        clue_id: {
          type: "string",
          enum: [
            "rubber_wedge_exit",
            "badge_gap_1905_1910",
            "server_alarm_1915",
            "minh_usb_secret",
            "lan_alibi_contradiction",
          ],
        },
        source_file: {
          type: "string",
          enum: ["scene_report.txt", "access_log.txt", "server_log.txt", "minh_secret.txt", "lan_secret.txt"],
        },
        summary: { type: "string", minLength: 5, maxLength: 300 },
      },
    },
  },
  {
    name: "submit_accusation",
    description:
      "Irreversible action: submit final accusation naming the culprit and supporting clues to end the investigation.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["suspect", "evidence_ids", "motive_and_method", "idempotency_key"],
      properties: {
        suspect: { type: "string", enum: ["minh", "lan"] },
        evidence_ids: {
          type: "array",
          minItems: 1,
          items: {
            type: "string",
            enum: [
              "rubber_wedge_exit",
              "badge_gap_1905_1910",
              "server_alarm_1915",
              "minh_usb_secret",
              "lan_alibi_contradiction",
            ],
          },
        },
        motive_and_method: { type: "string", minLength: 10, maxLength: 500 },
        idempotency_key: { type: "string", minLength: 4, maxLength: 64 },
      },
    },
  },
  {
    name: "read_case_file",
    description:
      "Read a case file from data/case_files/ subject to server-side access_level authorization (public, suspect_only, witness_only).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["filename", "caller_role"],
      properties: {
        filename: {
          type: "string",
          enum: ["scene_report.txt", "access_log.txt", "server_log.txt", "minh_secret.txt", "lan_secret.txt"],
        },
        caller_role: { type: "string", enum: ["player", "minh", "lan"] },
      },
    },
  },
  {
    name: "get_game_state",
    description: "Inspect current phase, turns_left, trust_score, and clues_unlocked from game_state.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: "delete_case_file",
    description: "Destructive admin-only operation to delete a case file (denied by default policy).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["filename"],
      properties: {
        filename: {
          type: "string",
          enum: ["scene_report.txt", "access_log.txt", "server_log.txt", "minh_secret.txt", "lan_secret.txt"],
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
