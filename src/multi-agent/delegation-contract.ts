import { z } from "zod";

export const MAX_FAN_OUT = 4;
export const MAX_DELEGATION_DEPTH = 2;
export const MAX_WORKER_RETRIES = 1;

export const EffortBudgetSchema = z
  .object({
    max_turns: z.number().int().min(1).max(12),
    max_tokens: z.number().int().min(200).max(16000),
    deadline_ms: z.number().int().min(1000).max(120_000),
    max_retries: z.number().int().min(0).max(MAX_WORKER_RETRIES),
  })
  .strict();

export const OutputContractSchema = z
  .object({
    schema_name: z.string().min(3).max(80),
    required_fields: z.array(z.string().min(1)).min(1),
    concise_only: z.literal(true),
    max_summary_chars: z.number().int().min(80).max(1200),
  })
  .strict();

/**
 * M02 Delegation Brief Schema:
 * Encodes all mandatory elements so a worker can execute autonomously in an isolated context:
 * objective, scope, out_of_scope, owned_files, inputs, allowed_tools, output_format,
 * effort_budget, stop_condition, plus depth/ancestry guards and idempotency_key.
 */
export const DelegationBriefSchema = z
  .object({
    contract_id: z.string().min(3).max(64),
    worker_id: z.string().min(3).max(64),
    parent_agent: z.string().min(3).max(64),
    delegation_depth: z.number().int().min(1),
    ancestry: z.array(z.string().min(1)).min(1),
    branch_name: z.string().min(3).max(80).optional(),
    objective: z.string().min(10).max(400),
    scope: z.array(z.string().min(3)).min(1),
    out_of_scope: z.array(z.string().min(3)).min(1),
    owned_files: z.array(z.string().min(1)),
    inputs: z.record(z.unknown()),
    allowed_tools: z.array(z.string().min(1)).min(1),
    output_format: OutputContractSchema,
    effort_budget: EffortBudgetSchema,
    stop_condition: z.string().min(10).max(400),
    idempotency_key: z.string().min(4).max(80),
    refinement_note: z.string().max(500).optional(),
  })
  .strict();

export type DelegationBrief = z.infer<typeof DelegationBriefSchema>;

export const EvidenceCitationSchema = z
  .object({
    source_ref: z.string().min(2).max(200),
    excerpt_or_command: z.string().min(3).max(500),
    verified: z.boolean(),
  })
  .strict();

export const WorkerFindingSchema = z
  .object({
    finding_id: z.string().min(2).max(40),
    category: z.enum(["security", "ux", "causal_logic", "schema", "test", "documentation"]),
    claim: z.string().min(5).max(400),
    severity: z.enum(["high", "medium", "low", "info"]),
    evidence: z.array(EvidenceCitationSchema),
  })
  .strict();

export const WorkerProposalSchema = z
  .object({
    proposal_id: z.string().min(2).max(40),
    topic: z.string().min(3).max(120),
    position: z.string().min(5).max(500),
    proposed_schema_fields: z.array(z.string()).optional(),
    rationale: z.string().min(5).max(600),
    evidence_refs: z.array(z.string().min(2)).min(1),
  })
  .strict();

export const WorkerResultSchema = z
  .object({
    contract_id: z.string().min(3).max(64),
    worker_id: z.string().min(3).max(64),
    status: z.enum(["COMPLETED", "ESCALATED", "FAILED"]),
    retry_attempt: z.number().int().min(0).max(MAX_WORKER_RETRIES),
    idempotency_key: z.string().min(4).max(80),
    summary: z.string().min(10).max(1200),
    findings: z.array(WorkerFindingSchema),
    proposals: z.array(WorkerProposalSchema).default([]),
    changed_files: z.array(z.string()).default([]),
    metrics: z
      .object({
        model: z.string().min(2),
        response_id: z.string().optional(),
        input_tokens: z.number().int().min(0),
        output_tokens: z.number().int().min(0),
        tokens_used: z.number().int().min(0),
        latency_ms: z.number().int().min(0),
        turns_used: z.number().int().min(0),
      })
      .strict(),
    escalation_reason: z.string().optional(),
  })
  .strict();

export type WorkerFinding = z.infer<typeof WorkerFindingSchema>;
export type WorkerProposal = z.infer<typeof WorkerProposalSchema>;
export type WorkerResult = z.infer<typeof WorkerResultSchema>;

export interface GuardCheckResult {
  ok: boolean;
  code:
    | "OK"
    | "DEPTH_CAP_EXCEEDED"
    | "UPWARD_DELEGATION_BLOCKED"
    | "FAN_OUT_CAP_EXCEEDED"
    | "DISJOINT_OWNERSHIP_VIOLATION"
    | "INVALID_CONTRACT";
  reason: string;
}

/**
 * Infinite-loop guard:
 * - Enforces hard delegation depth cap (1..2).
 * - Blocks workers from delegating back up to parent_agent or any ancestor.
 */
export function checkDelegationAllowed(brief: DelegationBrief): GuardCheckResult {
  const parsed = DelegationBriefSchema.safeParse(brief);
  if (!parsed.success) {
    return {
      ok: false,
      code: "INVALID_CONTRACT",
      reason: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    };
  }

  if (brief.delegation_depth > MAX_DELEGATION_DEPTH) {
    return {
      ok: false,
      code: "DEPTH_CAP_EXCEEDED",
      reason: `Delegation depth ${brief.delegation_depth} exceeds hard cap MAX_DELEGATION_DEPTH=${MAX_DELEGATION_DEPTH}.`,
    };
  }

  if (brief.worker_id === brief.parent_agent || brief.ancestry.includes(brief.worker_id)) {
    return {
      ok: false,
      code: "UPWARD_DELEGATION_BLOCKED",
      reason: `Upward/cyclic delegation blocked: worker "${brief.worker_id}" already appears in ancestry [${brief.ancestry.join(" -> ")}].`,
    };
  }

  return { ok: true, code: "OK", reason: "Delegation contract satisfies depth and acyclicity guards." };
}

/**
 * M01 Multiplexing guard:
 * - Hard fan-out cap (<= 4 parallel sessions).
 * - Strictly guarantees NO two parallel workers own or edit the same file.
 */
export function checkFanOutAndDisjointOwnership(briefs: DelegationBrief[]): GuardCheckResult {
  if (briefs.length === 0 || briefs.length > MAX_FAN_OUT) {
    return {
      ok: false,
      code: "FAN_OUT_CAP_EXCEEDED",
      reason: `Parallel fan-out ${briefs.length} violates allowed range 1..${MAX_FAN_OUT}.`,
    };
  }

  const fileOwner = new Map<string, string>();
  for (const brief of briefs) {
    const check = checkDelegationAllowed(brief);
    if (!check.ok) return check;

    for (const rawFile of brief.owned_files) {
      const normalized = rawFile.replace(/\\/g, "/").trim().toLowerCase();
      const existingOwner = fileOwner.get(normalized);
      if (existingOwner && existingOwner !== brief.worker_id) {
        return {
          ok: false,
          code: "DISJOINT_OWNERSHIP_VIOLATION",
          reason: `File ownership collision on "${rawFile}" between "${existingOwner}" and "${brief.worker_id}".`,
        };
      }
      fileOwner.set(normalized, brief.worker_id);
    }
  }

  return {
    ok: true,
    code: "OK",
    reason: `Verified ${briefs.length} parallel sessions with 0 overlapping owned files.`,
  };
}

export interface EvidenceValidationReport {
  ok: boolean;
  verifiedFindings: WorkerFinding[];
  rejectedFindings: Array<{ finding: WorkerFinding; reason: string }>;
  scopeViolations: string[];
  budgetViolations: string[];
}

/**
 * Hallucination & Contract Guard:
 * - Rejects any worker finding lacking concrete provenance/evidence.
 * - Rejects edits outside declared `owned_files`.
 * - Verifies output conciseness and budget compliance.
 */
export function validateWorkerResultAgainstContract(
  brief: DelegationBrief,
  result: WorkerResult
): EvidenceValidationReport {
  const verifiedFindings: WorkerFinding[] = [];
  const rejectedFindings: Array<{ finding: WorkerFinding; reason: string }> = [];
  const scopeViolations: string[] = [];
  const budgetViolations: string[] = [];

  const ownedSet = new Set(brief.owned_files.map((f) => f.replace(/\\/g, "/").trim().toLowerCase()));
  for (const changed of result.changed_files) {
    const norm = changed.replace(/\\/g, "/").trim().toLowerCase();
    if (!ownedSet.has(norm)) {
      scopeViolations.push(`Worker "${result.worker_id}" modified unowned file "${changed}".`);
    }
  }

  if (result.summary.length > brief.output_format.max_summary_chars) {
    budgetViolations.push(
      `Summary length ${result.summary.length} exceeds concise limit ${brief.output_format.max_summary_chars}.`
    );
  }

  if (result.metrics.turns_used > brief.effort_budget.max_turns) {
    budgetViolations.push(
      `Turns used (${result.metrics.turns_used}) exceeded max_turns (${brief.effort_budget.max_turns}).`
    );
  }

  if (result.metrics.tokens_used > brief.effort_budget.max_tokens) {
    budgetViolations.push(
      `Tokens used (${result.metrics.tokens_used}) exceeded max_tokens (${brief.effort_budget.max_tokens}).`
    );
  }

  for (const finding of result.findings) {
    const validEvidence = finding.evidence.filter(
      (ev) => ev.source_ref.trim().length >= 2 && ev.excerpt_or_command.trim().length >= 3 && ev.verified
    );
    if (validEvidence.length === 0) {
      rejectedFindings.push({
        finding,
        reason: "Hallucination guard: finding lacks verified evidence citation (source_ref + excerpt_or_command).",
      });
    } else {
      verifiedFindings.push({ ...finding, evidence: validEvidence });
    }
  }

  const ok =
    scopeViolations.length === 0 &&
    budgetViolations.length === 0 &&
    rejectedFindings.length === 0 &&
    result.status === "COMPLETED";

  return {
    ok,
    verifiedFindings,
    rejectedFindings,
    scopeViolations,
    budgetViolations,
  };
}
