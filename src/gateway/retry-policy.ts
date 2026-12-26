export type ErrorClass =
  | "transient_platform"
  | "invalid_model_output"
  | "tool_business_error"
  | "permanent_security"
  | "non_idempotent_side_effect";

export interface ClassifiedError {
  errorClass: ErrorClass;
  retryable: boolean;
  maxRetries: number;
  action: string;
}

/**
 * Evaluation Gateway Standard (x1-gateway-standard):
 * Classify errors BEFORE any retry. Single retry owner per call path.
 */
export function classifyError(err: {
  status?: number;
  code?: string;
  isSecurityOrRefusal?: boolean;
  isIdempotent?: boolean;
}): ClassifiedError {
  if (err.isSecurityOrRefusal || err.status === 400 || err.status === 401 || err.status === 403 || err.code === "POLICY_DENY" || err.code === "REFUSAL") {
    return {
      errorClass: "permanent_security",
      retryable: false,
      maxRetries: 0,
      action: "stop_log_escalate_human",
    };
  }

  if (err.status === 429 || err.status === 529 || (err.status && err.status >= 500) || err.code === "TIMEOUT") {
    return {
      errorClass: "transient_platform",
      retryable: true,
      maxRetries: 3,
      action: "exponential_backoff_jitter_honour_retry_after",
    };
  }

  if (err.code === "SCHEMA_MISMATCH" || err.code === "BAD_JSON") {
    return {
      errorClass: "invalid_model_output",
      retryable: true,
      maxRetries: 2,
      action: "reprompt_with_exact_validation_error",
    };
  }

  if (err.code === "NOT_FOUND" || err.code === "CONFLICT") {
    return {
      errorClass: "tool_business_error",
      retryable: false,
      maxRetries: 0,
      action: "return_is_error_let_agent_replan",
    };
  }

  if (err.isIdempotent === false) {
    return {
      errorClass: "non_idempotent_side_effect",
      retryable: false,
      maxRetries: 0,
      action: "require_idempotency_key_or_escalate",
    };
  }

  return {
    errorClass: "permanent_security",
    retryable: false,
    maxRetries: 0,
    action: "stop_log_escalate_human",
  };
}

export async function withTransientRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts?: { maxRetries?: number; baseDelayMs?: number }
): Promise<{ result?: T; attempts: number; errorClass?: ErrorClass; failed?: boolean; lastError?: string }> {
  const maxRetries = opts?.maxRetries ?? 3;
  const baseDelayMs = opts?.baseDelayMs ?? 15;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      const result = await fn(attempt);
      return { result, attempts: attempt };
    } catch (e: unknown) {
      const errObj = e as { status?: number; code?: string; retryAfterMs?: number; message?: string };
      const classified = classifyError({
        status: errObj.status,
        code: errObj.code,
        isSecurityOrRefusal: errObj.code === "POLICY_DENY" || errObj.code === "REFUSAL",
      });

      if (!classified.retryable || attempt > maxRetries) {
        return {
          attempts: attempt,
          errorClass: classified.errorClass,
          failed: true,
          lastError: errObj.message ?? String(e),
        };
      }

      const backoff = baseDelayMs * Math.pow(2, attempt - 1);
      const jitter = Math.floor(Math.random() * baseDelayMs);
      const waitMs = Math.min(errObj.retryAfterMs ?? backoff + jitter, 200);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }

  return { attempts: maxRetries + 1, failed: true, lastError: "Exhausted retries" };
}
