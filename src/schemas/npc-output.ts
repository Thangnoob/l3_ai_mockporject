import { z } from "zod";

export const AllowedEvidenceIdSchema = z.enum([
  "scene_report",
  "access_log",
  "server_log",
  "minh_secret",
  "lan_secret",
]);

export const NpcMoodSchema = z.enum([
  "defensive",
  "cautious",
  "cooperative",
  "hostile",
  "panicked",
]);

export const NpcStructuredOutputSchema = z
  .object({
    npc_reply: z.string().min(1).max(600),
    mood: NpcMoodSchema,
    trust_delta: z.number().int().min(-20).max(25),
    cited_evidence: z.array(AllowedEvidenceIdSchema),
    is_unknown: z.boolean(),
    disclosed_secret: z.boolean(),
  })
  .strict();

export type NpcStructuredOutput = z.infer<typeof NpcStructuredOutputSchema>;

export interface ValidationLoopResult {
  ok: boolean;
  attempts: number;
  data?: NpcStructuredOutput;
  errors: string[];
  status: "VALID" | "FAILED_VISIBLY_MAX_RETRIES";
}

/**
 * G1 Gateway Standard:
 * Validate structured output before any downstream use.
 * Re-prompt on validation error at most 2 times with the exact validation error,
 * then fail visibly (no open-ended self-correction loop).
 */
export async function parseAndValidateWithBoundedRetry(
  callModel: (validationErrorFeedback?: string) => Promise<string>,
  maxCorrectionAttempts = 2
): Promise<ValidationLoopResult> {
  const errors: string[] = [];
  let feedback: string | undefined;

  for (let attempt = 1; attempt <= maxCorrectionAttempts + 1; attempt++) {
    const raw = await callModel(feedback);
    try {
      const parsedJson = JSON.parse(raw);
      const checked = NpcStructuredOutputSchema.safeParse(parsedJson);
      if (checked.success) {
        return {
          ok: true,
          attempts: attempt,
          data: checked.data,
          errors,
          status: "VALID",
        };
      }
      const errMsg = checked.error.issues
        .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
        .join("; ");
      errors.push(`Attempt ${attempt}: Schema error -> ${errMsg}`);
      feedback = `Your previous JSON failed schema validation: ${errMsg}. Return ONLY valid JSON matching the exact schema.`;
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      errors.push(`Attempt ${attempt}: JSON parse error -> ${errMsg}`);
      feedback = `Your previous response was not valid JSON (${errMsg}). Return ONLY a single valid JSON object.`;
    }
  }

  return {
    ok: false,
    attempts: maxCorrectionAttempts + 1,
    errors,
    status: "FAILED_VISIBLY_MAX_RETRIES",
  };
}
