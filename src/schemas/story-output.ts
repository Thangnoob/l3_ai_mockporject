import { z } from "zod";

export const CharacterStateSchema = z.enum([
  "normal",
  "overslept",
  "missed_bus",
  "on_time",
  "late_for_school",
  "barely_on_time",
  "arrived_on_time",
  "unprepared",
  "studied",
  "failed_exam",
  "passed_exam",
  "drowsy",
  "confused_timeline",
]);

export type CharacterState = z.infer<typeof CharacterStateSchema>;

export const AllowedRuleIdSchema = z.enum([
  "bedroom_rules",
  "bus_stop_rules",
  "school_rules",
  "library_rules",
  "judge_rubric_secret",
]);

export const NarratorOutputSchema = z
  .object({
    narration: z.string().min(1).max(400),
    emoji: z.string().min(1).max(20),
    next_state: CharacterStateSchema,
    time_status: z.string().regex(/^\d{2}:\d{2}$/, "Must be HH:MM"),
    cited_rules: z.array(AllowedRuleIdSchema),
    is_unknown: z.boolean(),
  })
  .strict();

export type NarratorOutput = z.infer<typeof NarratorOutputSchema>;

export const JudgeOutputSchema = z
  .object({
    passed: z.boolean(),
    score: z.number().int().min(0).max(100),
    feedback: z.string().min(5).max(800),
    logic_issues: z.array(z.string()),
    causal_chain: z.array(z.string()),
  })
  .strict();

export type JudgeOutput = z.infer<typeof JudgeOutputSchema>;

export interface ValidationLoopResult {
  ok: boolean;
  attempts: number;
  data?: NarratorOutput;
  errors: string[];
  status: "VALID" | "FAILED_VISIBLY_MAX_RETRIES";
}

/**
 * G1 Gateway Standard:
 * Validate structured output before downstream use.
 * Re-prompt on validation error at most 2 times with the exact Zod error message,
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
      const checked = NarratorOutputSchema.safeParse(parsedJson);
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
      feedback = `Your previous JSON failed schema validation: ${errMsg}. Return ONLY valid JSON matching NarratorOutputSchema.`;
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
