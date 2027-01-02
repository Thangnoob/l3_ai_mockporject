import {
  checkFanOutAndDisjointOwnership,
  validateWorkerResultAgainstContract,
  WorkerResultSchema,
  type DelegationBrief,
  type EvidenceValidationReport,
  type WorkerResult,
} from "./delegation-contract.ts";
import type { AgentTracer } from "../observability/tracer.ts";

export type WorkerExecutorFn = (
  brief: DelegationBrief,
  attempt: number
) => Promise<WorkerResult>;

export interface WorkerExecutionOutcome {
  brief: DelegationBrief;
  result: WorkerResult;
  validation: EvidenceValidationReport;
  attemptsExecuted: number;
  sideEffectIdempotencyKeys: string[];
}

export interface ParallelRunSummary {
  ok: boolean;
  fanOut: number;
  outcomes: WorkerExecutionOutcome[];
  totalTokens: number;
  totalLatencyMs: number;
  escalatedWorkers: string[];
}

/**
 * Multi-Agent Parallel Worker Runner:
 * - Enforces fan-out cap (<= 4), depth cap (<= 2), acyclicity, and disjoint file ownership before launch.
 * - Runs isolated worker sessions in parallel (`Promise.all`).
 * - Max-retries policy: retries a failed/non-compliant worker AT MOST 1 time with a refined brief,
 *   preserving the exact `idempotency_key` so side effects are never duplicated, then escalates.
 */
export async function runParallelWorkers(params: {
  briefs: DelegationBrief[];
  executors: Record<string, WorkerExecutorFn>;
  tracer?: AgentTracer;
}): Promise<ParallelRunSummary> {
  const startedAll = Date.now();
  const guard = checkFanOutAndDisjointOwnership(params.briefs);
  if (!guard.ok) {
    throw new Error(`${guard.code}: ${guard.reason}`);
  }

  const outcomes = await Promise.all(
    params.briefs.map(async (initialBrief): Promise<WorkerExecutionOutcome> => {
      const execFn = params.executors[initialBrief.worker_id];
      if (!execFn) {
        throw new Error(`MISSING_WORKER_EXECUTOR: no executor registered for "${initialBrief.worker_id}"`);
      }

      const maxAttempts = 1 + initialBrief.effort_budget.max_retries; // max 2 total (attempt 0 + 1 retry)
      let currentBrief: DelegationBrief = { ...initialBrief };
      let lastResult: WorkerResult | undefined;
      let lastValidation: EvidenceValidationReport | undefined;
      const seenKeys: string[] = [];

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const t0 = Date.now();
        seenKeys.push(currentBrief.idempotency_key);

        try {
          const rawResult = await execFn(currentBrief, attempt);
          const parsed = WorkerResultSchema.parse({
            ...rawResult,
            retry_attempt: attempt,
            idempotency_key: currentBrief.idempotency_key,
          });
          const validation = validateWorkerResultAgainstContract(currentBrief, parsed);
          lastResult = parsed;
          lastValidation = validation;

          params.tracer?.record({
            turn: attempt + 1,
            kind: "subagent",
            toolName: `worker:${currentBrief.worker_id}`,
            argsRedacted: JSON.stringify({
              contract_id: currentBrief.contract_id,
              attempt,
              idempotency_key: currentBrief.idempotency_key,
            }),
            resultSize: JSON.stringify(parsed).length,
            latencyMs: Math.max(1, Date.now() - t0),
            tokensUsed: parsed.metrics.tokens_used,
            stopReason: validation.ok ? "worker_completed" : "worker_contract_violation",
            failureTag: validation.ok
              ? "none"
              : validation.rejectedFindings.length > 0
                ? "fabricated_fact"
                : "premature_completion",
            note: `attempt=${attempt}, verifiedFindings=${validation.verifiedFindings.length}, rejected=${validation.rejectedFindings.length}`,
          });

          if (validation.ok) {
            return {
              brief: currentBrief,
              result: parsed,
              validation,
              attemptsExecuted: attempt + 1,
              sideEffectIdempotencyKeys: Array.from(new Set(seenKeys)),
            };
          }

          const violationSummary = [
            ...validation.scopeViolations,
            ...validation.budgetViolations,
            ...validation.rejectedFindings.map((r) => `${r.finding.finding_id}: ${r.reason}`),
          ].join(" | ");

          if (attempt + 1 < maxAttempts) {
            currentBrief = {
              ...currentBrief,
              refinement_note: `RETRY_REFINEMENT (attempt ${attempt + 1}/${initialBrief.effort_budget.max_retries}): Fix contract violations while keeping same idempotency_key=${currentBrief.idempotency_key}: ${violationSummary}`,
            };
            continue;
          }

          // Exhausted max 1 retry -> escalate cleanly without silent pass
          const escalated: WorkerResult = {
            ...parsed,
            status: "ESCALATED",
            escalation_reason: `Exceeded max_retries=${initialBrief.effort_budget.max_retries}: ${violationSummary}`,
          };
          return {
            brief: currentBrief,
            result: escalated,
            validation,
            attemptsExecuted: attempt + 1,
            sideEffectIdempotencyKeys: Array.from(new Set(seenKeys)),
          };
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          params.tracer?.record({
            turn: attempt + 1,
            kind: "subagent",
            toolName: `worker:${currentBrief.worker_id}`,
            argsRedacted: JSON.stringify({
              contract_id: currentBrief.contract_id,
              attempt,
              idempotency_key: currentBrief.idempotency_key,
            }),
            resultSize: errMsg.length,
            latencyMs: Math.max(1, Date.now() - t0),
            tokensUsed: 0,
            stopReason: "worker_exception",
            failureTag: "wrong_tool",
            note: errMsg.slice(0, 240),
          });

          if (attempt + 1 < maxAttempts) {
            currentBrief = {
              ...currentBrief,
              refinement_note: `RETRY_REFINEMENT after error (attempt ${attempt + 1}/${initialBrief.effort_budget.max_retries}): ${errMsg.slice(0, 200)}`,
            };
            continue;
          }

          const escalated: WorkerResult = {
            contract_id: currentBrief.contract_id,
            worker_id: currentBrief.worker_id,
            status: "ESCALATED",
            retry_attempt: attempt,
            idempotency_key: currentBrief.idempotency_key,
            summary: `Worker ${currentBrief.worker_id} escalated to Integration Owner after ${attempt + 1} attempts.`,
            findings: [],
            proposals: [],
            changed_files: [],
            metrics: {
              model: "escalated",
              input_tokens: 0,
              output_tokens: 0,
              tokens_used: 0,
              latency_ms: Math.max(1, Date.now() - t0),
              turns_used: attempt + 1,
            },
            escalation_reason: errMsg,
          };
          const emptyValidation: EvidenceValidationReport = {
            ok: false,
            verifiedFindings: [],
            rejectedFindings: [],
            scopeViolations: [],
            budgetViolations: [errMsg],
          };
          return {
            brief: currentBrief,
            result: escalated,
            validation: emptyValidation,
            attemptsExecuted: attempt + 1,
            sideEffectIdempotencyKeys: Array.from(new Set(seenKeys)),
          };
        }
      }

      return {
        brief: currentBrief,
        result: lastResult!,
        validation: lastValidation!,
        attemptsExecuted: maxAttempts,
        sideEffectIdempotencyKeys: Array.from(new Set(seenKeys)),
      };
    })
  );

  const totalTokens = outcomes.reduce((sum, o) => sum + o.result.metrics.tokens_used, 0);
  const escalatedWorkers = outcomes
    .filter((o) => o.result.status !== "COMPLETED")
    .map((o) => o.brief.worker_id);

  return {
    ok: escalatedWorkers.length === 0,
    fanOut: params.briefs.length,
    outcomes,
    totalTokens,
    totalLatencyMs: Math.max(1, Date.now() - startedAll),
    escalatedWorkers,
  };
}
