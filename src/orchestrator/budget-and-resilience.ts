import { classifyError, type ErrorClass } from "../gateway/retry-policy.ts";

export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitTransitionEvent {
  timestamp: string;
  toolName: string;
  from: CircuitState;
  to: CircuitState;
  reason: string;
}

/**
 * O02 Three-State Circuit Breaker (`closed -> open -> half_open -> closed`):
 * Prevents cascading failures when an external tool or LLM endpoint fails repeatedly.
 */
export class ToolCircuitBreaker {
  private state: CircuitState = "closed";
  private consecutiveFailures = 0;
  private openedAtMs = 0;
  public readonly events: CircuitTransitionEvent[] = [];

  constructor(
    public readonly toolName: string,
    private readonly opts: { failureThreshold: number; cooldownMs: number } = {
      failureThreshold: 3,
      cooldownMs: 40,
    }
  ) {}

  getState(nowMs = Date.now()): CircuitState {
    if (this.state === "open" && nowMs - this.openedAtMs >= this.opts.cooldownMs) {
      this.transition("half_open", `Cooldown ${this.opts.cooldownMs}ms elapsed; allowing probe call.`);
    }
    return this.state;
  }

  canExecute(nowMs = Date.now()): boolean {
    const current = this.getState(nowMs);
    return current === "closed" || current === "half_open";
  }

  recordSuccess(): void {
    const prev = this.state;
    this.consecutiveFailures = 0;
    if (prev !== "closed") {
      this.transition("closed", "Probe call succeeded; closing circuit.");
    }
  }

  recordFailure(reason: string, nowMs = Date.now()): void {
    this.consecutiveFailures++;
    if (this.state === "half_open") {
      this.openedAtMs = nowMs;
      this.transition("open", `Half-open probe failed (${reason}); re-opening circuit.`);
      return;
    }
    if (this.state === "closed" && this.consecutiveFailures >= this.opts.failureThreshold) {
      this.openedAtMs = nowMs;
      this.transition(
        "open",
        `Reached failureThreshold=${this.opts.failureThreshold} (${reason}); opening circuit.`
      );
    }
  }

  private transition(to: CircuitState, reason: string): void {
    const from = this.state;
    this.state = to;
    this.events.push({
      timestamp: new Date().toISOString(),
      toolName: this.toolName,
      from,
      to,
      reason,
    });
  }
}

export interface OrchestratorBudgetLimits {
  maxTokens: number;
  maxCostUsd: number;
  maxTimeMs: number;
  maxSteps: number;
  maxFanOut: number;
  maxRunRetries: number;
}

export interface BudgetSnapshot {
  tokensUsed: number;
  costUsd: number;
  elapsedMs: number;
  stepsUsed: number;
  maxObservedFanOut: number;
  retriesUsed: number;
  limits: OrchestratorBudgetLimits;
  exhaustedDimension: null | "tokens" | "cost_usd" | "time_ms" | "steps" | "fan_out";
}

export const DEFAULT_ORCHESTRATOR_BUDGET: OrchestratorBudgetLimits = {
  maxTokens: 16_000,
  maxCostUsd: 0.05,
  maxTimeMs: 90_000,
  maxSteps: 14,
  maxFanOut: 4,
  maxRunRetries: 3,
};

/**
 * O02 Five-Dimension Global Budget Tracker (`tokens`, `cost_usd`, `time_ms`, `steps`, `fan_out`)
 * shared across all workers in a single orchestration run.
 */
export class GlobalBudgetTracker {
  private readonly startedAt = Date.now();
  private tokensUsed = 0;
  private costUsd = 0;
  private stepsUsed = 0;
  private maxObservedFanOut = 0;
  private retriesUsed = 0;
  private exhaustedDimension: BudgetSnapshot["exhaustedDimension"] = null;

  /** Approximate blended USD cost per 1K tokens for flash-lite tier tracking. */
  private readonly usdPer1kTokens: number;

  constructor(
    public readonly limits: OrchestratorBudgetLimits = DEFAULT_ORCHESTRATOR_BUDGET,
    usdPer1kTokens = 0.0005
  ) {
    this.usdPer1kTokens = usdPer1kTokens;
  }

  checkFanOut(requestedFanOut: number): { ok: boolean; reason?: string } {
    this.maxObservedFanOut = Math.max(this.maxObservedFanOut, requestedFanOut);
    if (requestedFanOut > this.limits.maxFanOut) {
      this.exhaustedDimension = "fan_out";
      return {
        ok: false,
        reason: `Requested fan-out ${requestedFanOut} exceeds hard cap maxFanOut=${this.limits.maxFanOut}.`,
      };
    }
    return { ok: true };
  }

  canSpend(plannedSteps = 1, estimatedTokens = 0): { ok: boolean; dimension?: BudgetSnapshot["exhaustedDimension"]; reason?: string } {
    const elapsedMs = Date.now() - this.startedAt;
    if (elapsedMs >= this.limits.maxTimeMs) {
      this.exhaustedDimension = "time_ms";
      return { ok: false, dimension: "time_ms", reason: `Time budget exhausted (${elapsedMs}ms / ${this.limits.maxTimeMs}ms).` };
    }
    if (this.stepsUsed + plannedSteps > this.limits.maxSteps) {
      this.exhaustedDimension = "steps";
      return { ok: false, dimension: "steps", reason: `Step budget exhausted (${this.stepsUsed}+${plannedSteps} > ${this.limits.maxSteps}).` };
    }
    if (this.tokensUsed + estimatedTokens > this.limits.maxTokens) {
      this.exhaustedDimension = "tokens";
      return { ok: false, dimension: "tokens", reason: `Token budget exhausted (${this.tokensUsed}+${estimatedTokens} > ${this.limits.maxTokens}).` };
    }
    const projectedCost = this.costUsd + (estimatedTokens / 1000) * this.usdPer1kTokens;
    if (projectedCost > this.limits.maxCostUsd) {
      this.exhaustedDimension = "cost_usd";
      return {
        ok: false,
        dimension: "cost_usd",
        reason: `Cost budget exhausted ($${projectedCost.toFixed(5)} > $${this.limits.maxCostUsd.toFixed(5)}).`,
      };
    }
    return { ok: true };
  }

  recordUsage(params: { tokens?: number; steps?: number; retries?: number }): void {
    const tok = params.tokens ?? 0;
    this.tokensUsed += tok;
    this.costUsd = Number((this.costUsd + (tok / 1000) * this.usdPer1kTokens).toFixed(6));
    this.stepsUsed += params.steps ?? 0;
    this.retriesUsed += params.retries ?? 0;
    // Update exhausted marker if usage crossed a limit
    this.canSpend(0, 0);
  }

  canRetry(): boolean {
    return this.retriesUsed < this.limits.maxRunRetries;
  }

  snapshot(): BudgetSnapshot {
    return {
      tokensUsed: this.tokensUsed,
      costUsd: this.costUsd,
      elapsedMs: Date.now() - this.startedAt,
      stepsUsed: this.stepsUsed,
      maxObservedFanOut: this.maxObservedFanOut,
      retriesUsed: this.retriesUsed,
      limits: this.limits,
      exhaustedDimension: this.exhaustedDimension,
    };
  }
}

export interface ResilientCallAttemptLog {
  attempt: number;
  status: "ok" | "retryable_error" | "permanent_error" | "circuit_open" | "idempotent_replay" | "budget_exhausted";
  errorClass?: ErrorClass;
  backoffMs?: number;
  detail: string;
}

export interface ResilientCallOutcome<T> {
  ok: boolean;
  value?: T;
  usedFallback: boolean;
  circuitState: CircuitState;
  attempts: number;
  errorClass?: ErrorClass;
  idempotencyKey?: string;
  sideEffectCount: number;
  logs: ResilientCallAttemptLog[];
}

/**
 * O02 Single Retry Owner with:
 * - Transient vs permanent error classification (`classifyError`)
 * - Exponential backoff + jitter + `retryAfterMs` support
 * - Run-level retry budget cap (`GlobalBudgetTracker.canRetry()`)
 * - Three-state circuit breaker (`ToolCircuitBreaker`)
 * - Non-idempotent side-effect guard (`idempotencyKey` + in-run replay cache)
 * - Optional graceful fallback when circuit opens or retries are exhausted
 */
export async function executeWithResilience<T>(params: {
  operationName: string;
  isSideEffect: boolean;
  idempotencyKey?: string;
  idempotencyStore?: Map<string, unknown>;
  budget: GlobalBudgetTracker;
  circuitBreaker?: ToolCircuitBreaker;
  maxRetries?: number;
  baseDelayMs?: number;
  execute: (attempt: number) => Promise<T>;
  fallback?: (reason: string) => T;
}): Promise<ResilientCallOutcome<T>> {
  const logs: ResilientCallAttemptLog[] = [];
  const cb = params.circuitBreaker;

  if (params.isSideEffect && !params.idempotencyKey) {
    const errClass = classifyError({ isIdempotent: false });
    logs.push({
      attempt: 1,
      status: "permanent_error",
      errorClass: errClass.errorClass,
      detail: "Blocked non-idempotent side effect without idempotency_key.",
    });
    return {
      ok: false,
      usedFallback: false,
      circuitState: cb?.getState() ?? "closed",
      attempts: 1,
      errorClass: errClass.errorClass,
      sideEffectCount: 0,
      logs,
    };
  }

  if (params.idempotencyKey && params.idempotencyStore?.has(params.idempotencyKey)) {
    const cached = params.idempotencyStore.get(params.idempotencyKey) as T;
    logs.push({
      attempt: 0,
      status: "idempotent_replay",
      detail: `Replayed cached result for idempotency_key=${params.idempotencyKey} (0 duplicate side effects).`,
    });
    return {
      ok: true,
      value: cached,
      usedFallback: false,
      circuitState: cb?.getState() ?? "closed",
      attempts: 0,
      idempotencyKey: params.idempotencyKey,
      sideEffectCount: 0,
      logs,
    };
  }

  if (cb && !cb.canExecute()) {
    logs.push({
      attempt: 0,
      status: "circuit_open",
      detail: `Circuit breaker OPEN for "${cb.toolName}"; routing directly to graceful fallback.`,
    });
    if (params.fallback) {
      return {
        ok: true,
        value: params.fallback(`CIRCUIT_OPEN:${cb.toolName}`),
        usedFallback: true,
        circuitState: cb.getState(),
        attempts: 0,
        idempotencyKey: params.idempotencyKey,
        sideEffectCount: 0,
        logs,
      };
    }
    return {
      ok: false,
      usedFallback: false,
      circuitState: cb.getState(),
      attempts: 0,
      idempotencyKey: params.idempotencyKey,
      sideEffectCount: 0,
      logs,
    };
  }

  const maxRetries = params.maxRetries ?? 2;
  const baseDelayMs = params.baseDelayMs ?? 15;
  let sideEffectCount = 0;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const budgetCheck = params.budget.canSpend(1, 0);
    if (!budgetCheck.ok) {
      logs.push({
        attempt,
        status: "budget_exhausted",
        detail: budgetCheck.reason ?? "Budget exhausted",
      });
      if (params.fallback) {
        return {
          ok: true,
          value: params.fallback(budgetCheck.reason ?? "BUDGET_EXHAUSTED"),
          usedFallback: true,
          circuitState: cb?.getState() ?? "closed",
          attempts: attempt - 1,
          idempotencyKey: params.idempotencyKey,
          sideEffectCount,
          logs,
        };
      }
      return {
        ok: false,
        usedFallback: false,
        circuitState: cb?.getState() ?? "closed",
        attempts: attempt - 1,
        idempotencyKey: params.idempotencyKey,
        sideEffectCount,
        logs,
      };
    }

    try {
      params.budget.recordUsage({ steps: 1 });
      const value = await params.execute(attempt);
      if (params.isSideEffect) {
        sideEffectCount++;
      }
      if (params.idempotencyKey && params.idempotencyStore) {
        params.idempotencyStore.set(params.idempotencyKey, value);
      }
      cb?.recordSuccess();
      logs.push({
        attempt,
        status: "ok",
        detail: `${params.operationName} succeeded on attempt ${attempt}${params.idempotencyKey ? ` (idempotency_key=${params.idempotencyKey})` : ""}.`,
      });
      return {
        ok: true,
        value,
        usedFallback: false,
        circuitState: cb?.getState() ?? "closed",
        attempts: attempt,
        idempotencyKey: params.idempotencyKey,
        sideEffectCount,
        logs,
      };
    } catch (err: unknown) {
      const errObj = err as { status?: number; code?: string; retryAfterMs?: number; message?: string };
      const classified = classifyError({
        status: errObj.status,
        code: errObj.code,
        isSecurityOrRefusal: errObj.code === "POLICY_DENY" || errObj.code === "REFUSAL",
      });

      if (!classified.retryable) {
        logs.push({
          attempt,
          status: "permanent_error",
          errorClass: classified.errorClass,
          detail: `Permanent error (${errObj.status ?? errObj.code ?? "error"}: ${errObj.message ?? String(err)}) -> ${classified.action} (0 retries).`,
        });
        return {
          ok: false,
          usedFallback: false,
          circuitState: cb?.getState() ?? "closed",
          attempts: attempt,
          errorClass: classified.errorClass,
          idempotencyKey: params.idempotencyKey,
          sideEffectCount,
          logs,
        };
      }

      cb?.recordFailure(errObj.message ?? String(err));
      const circuitTripped = cb ? cb.getState() === "open" : false;
      const canRetryAgain = attempt <= maxRetries && !circuitTripped && params.budget.canRetry();

      const backoff = baseDelayMs * Math.pow(2, attempt - 1);
      const jitter = Math.floor(Math.random() * Math.max(5, Math.floor(baseDelayMs / 2)));
      const waitMs = Math.min(errObj.retryAfterMs ?? backoff + jitter, 250);

      logs.push({
        attempt,
        status: "retryable_error",
        errorClass: classified.errorClass,
        backoffMs: canRetryAgain ? waitMs : 0,
        detail: `Transient error (${errObj.status ?? errObj.code ?? "transient"}: ${errObj.message ?? String(err)})${
          errObj.retryAfterMs ? ` [retry-after=${errObj.retryAfterMs}ms]` : ""
        }; circuit=${cb?.getState() ?? "closed"}${canRetryAgain ? `; waiting ${waitMs}ms` : "; stopping retries"}.`,
      });

      if (!canRetryAgain) {
        if (params.fallback) {
          return {
            ok: true,
            value: params.fallback(errObj.message ?? "TRANSIENT_FAILURE_EXHAUSTED"),
            usedFallback: true,
            circuitState: cb?.getState() ?? "closed",
            attempts: attempt,
            errorClass: classified.errorClass,
            idempotencyKey: params.idempotencyKey,
            sideEffectCount,
            logs,
          };
        }
        return {
          ok: false,
          usedFallback: false,
          circuitState: cb?.getState() ?? "closed",
          attempts: attempt,
          errorClass: classified.errorClass,
          idempotencyKey: params.idempotencyKey,
          sideEffectCount,
          logs,
        };
      }

      params.budget.recordUsage({ retries: 1 });
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  return {
    ok: false,
    usedFallback: false,
    circuitState: cb?.getState() ?? "closed",
    attempts: maxRetries + 1,
    idempotencyKey: params.idempotencyKey,
    sideEffectCount,
    logs,
  };
}
