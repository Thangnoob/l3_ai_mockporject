import type { WorkerFinding, WorkerProposal, WorkerResult } from "./delegation-contract.ts";

export type ConflictType = "textual_conflict" | "semantic_conflict" | "factual_disagreement";

export interface IntegrationOwner {
  name: string;
  handle: string;
  role: string;
}

export interface DetectedConflict {
  conflict_id: string;
  conflict_type: ConflictType;
  topic: string;
  worker_a: string;
  position_a: string;
  evidence_a: string[];
  worker_b: string;
  position_b: string;
  evidence_b: string[];
}

export interface ConflictVerificationEvidence {
  resolution_method: "automated_test_and_evidence" | "evidence_quality" | "integration_owner_adjudication";
  test_name: string;
  test_passed: boolean;
  final_decision: string;
  synthesized_spec?: Record<string, unknown>;
  rationale: string;
  verification_evidence: string[];
}

export interface ReconciliationDecision {
  conflict: DetectedConflict;
  resolution: ConflictVerificationEvidence;
  signed_by: IntegrationOwner;
  resolved_at: string;
}

export interface RejectedClaimRecord {
  worker_id: string;
  finding_id: string;
  claim: string;
  reason: string;
}

export interface EconomicsComparison {
  single_agent_baseline: {
    accuracy_pct: number;
    defects_caught: number;
    total_defects: number;
    tokens_used: number;
    review_items: number;
  };
  multi_agent_reconciled: {
    accuracy_pct: number;
    defects_caught: number;
    total_defects: number;
    tokens_used: number;
    review_items: number;
  };
  quality_gain_pct: number;
  token_cost_multiplier: number;
  worth_the_cost: boolean;
  rationale: string;
}

export interface ReconciliationReport {
  integration_owner: IntegrationOwner;
  worker_ids: string[];
  conflicts_detected: number;
  conflicts_resolved: number;
  decisions: ReconciliationDecision[];
  rejected_unsubstantiated_claims: RejectedClaimRecord[];
  shared_test_suite_passed: boolean;
  economics?: EconomicsComparison;
}

export type ConflictAdjudicator = (conflict: DetectedConflict) => ConflictVerificationEvidence;

/**
 * M03 Result Reconciliation Engine:
 * - Requires a single explicit Integration Owner.
 * - Detects textual file overlaps, semantic proposal conflicts, and factual disagreements.
 * - Surfaces conflicts explicitly (never blurs or silently merges contradictory claims).
 * - Filters out unsubstantiated claims lacking verified evidence.
 * - Resolves every conflict via executable verification tests & cited evidence with recorded rationale.
 */
export function reconcileWorkerResults(params: {
  integrationOwner: IntegrationOwner;
  results: WorkerResult[];
  adjudicator: ConflictAdjudicator;
  sharedTestSuitePassed: boolean;
  economics?: EconomicsComparison;
}): ReconciliationReport {
  const { integrationOwner, results, adjudicator } = params;
  const conflicts: DetectedConflict[] = [];
  const rejectedClaims: RejectedClaimRecord[] = [];
  let seq = 1;

  // 1) Hallucination guard at integrator boundary: reject any claim lacking verified evidence
  for (const res of results) {
    for (const f of res.findings) {
      const hasVerified = f.evidence.some(
        (e) => e.verified && e.source_ref.trim().length >= 2 && e.excerpt_or_command.trim().length >= 3
      );
      if (!hasVerified) {
        rejectedClaims.push({
          worker_id: res.worker_id,
          finding_id: f.finding_id,
          claim: f.claim,
          reason: "Rejected by Integration Owner: claim has 0 verified provenance citations.",
        });
      }
    }
  }

  // 2) Detect textual conflicts (overlapping changed_files across different workers)
  const fileEditors = new Map<string, string[]>();
  for (const res of results) {
    for (const file of res.changed_files) {
      const norm = file.replace(/\\/g, "/");
      const list = fileEditors.get(norm) ?? [];
      if (!list.includes(res.worker_id)) list.push(res.worker_id);
      fileEditors.set(norm, list);
    }
  }
  for (const [file, editors] of fileEditors.entries()) {
    if (editors.length > 1) {
      conflicts.push({
        conflict_id: `CONF-${String(seq++).padStart(2, "0")}`,
        conflict_type: "textual_conflict",
        topic: `file_overlap:${file}`,
        worker_a: editors[0],
        position_a: `Modified ${file}`,
        evidence_a: [file],
        worker_b: editors[1],
        position_b: `Modified ${file}`,
        evidence_b: [file],
      });
    }
  }

  // 3) Detect semantic conflicts & factual disagreements across worker proposals on the same topic
  const proposalsByTopic = new Map<
    string,
    Array<{ workerId: string; proposal: WorkerProposal }>
  >();

  for (const res of results) {
    for (const prop of res.proposals) {
      const list = proposalsByTopic.get(prop.topic) ?? [];
      list.push({ workerId: res.worker_id, proposal: prop });
      proposalsByTopic.set(prop.topic, list);
    }
  }

  for (const [topic, entries] of proposalsByTopic.entries()) {
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i];
        const b = entries[j];
        if (a.workerId === b.workerId) continue;

        const samePosition =
          a.proposal.position.trim().toLowerCase() === b.proposal.position.trim().toLowerCase();
        if (!samePosition) {
          const isFactual = topic.startsWith("factual:") || topic.includes("verdict");
          conflicts.push({
            conflict_id: `CONF-${String(seq++).padStart(2, "0")}`,
            conflict_type: isFactual ? "factual_disagreement" : "semantic_conflict",
            topic,
            worker_a: a.workerId,
            position_a: a.proposal.position,
            evidence_a: a.proposal.evidence_refs,
            worker_b: b.workerId,
            position_b: b.proposal.position,
            evidence_b: b.proposal.evidence_refs,
          });
        }
      }
    }
  }

  const decisions: ReconciliationDecision[] = conflicts.map((conflict) => ({
    conflict,
    resolution: adjudicator(conflict),
    signed_by: integrationOwner,
    resolved_at: new Date().toISOString(),
  }));

  return {
    integration_owner: integrationOwner,
    worker_ids: results.map((r) => r.worker_id),
    conflicts_detected: conflicts.length,
    conflicts_resolved: decisions.filter((d) => d.resolution.test_passed).length,
    decisions,
    rejected_unsubstantiated_claims: rejectedClaims,
    shared_test_suite_passed: params.sharedTestSuitePassed,
    economics: params.economics,
  };
}

export function buildEconomicsComparison(params: {
  singleDefectsCaught: number;
  multiDefectsCaught: number;
  totalDefects: number;
  singleTokens: number;
  multiTokens: number;
  singleReviewItems: number;
  multiReviewItems: number;
}): EconomicsComparison {
  const singleAcc = Number(((params.singleDefectsCaught / Math.max(1, params.totalDefects)) * 100).toFixed(1));
  const multiAcc = Number(((params.multiDefectsCaught / Math.max(1, params.totalDefects)) * 100).toFixed(1));
  const qualityGain = Number((multiAcc - singleAcc).toFixed(1));
  const tokenMultiplier = Number((params.multiTokens / Math.max(1, params.singleTokens)).toFixed(2));
  const worthTheCost = qualityGain > 0 && multiAcc >= 100 && tokenMultiplier <= 4.5;

  return {
    single_agent_baseline: {
      accuracy_pct: singleAcc,
      defects_caught: params.singleDefectsCaught,
      total_defects: params.totalDefects,
      tokens_used: params.singleTokens,
      review_items: params.singleReviewItems,
    },
    multi_agent_reconciled: {
      accuracy_pct: multiAcc,
      defects_caught: params.multiDefectsCaught,
      total_defects: params.totalDefects,
      tokens_used: params.multiTokens,
      review_items: params.multiReviewItems,
    },
    quality_gain_pct: qualityGain,
    token_cost_multiplier: tokenMultiplier,
    worth_the_cost: worthTheCost,
    rationale: worthTheCost
      ? `Reconciled multi-agent raised issue/verdict accuracy by +${qualityGain}% (${singleAcc}% -> ${multiAcc}%) at ${tokenMultiplier}x token cost and ${params.multiReviewItems} bounded review artifacts, catching security/causal defects missed by the single-agent baseline.`
      : `Quality gain (+${qualityGain}%) did not justify ${tokenMultiplier}x token cost.`,
  };
}

export function hasVerifiedFinding(findings: WorkerFinding[], category: WorkerFinding["category"]): boolean {
  return findings.some((f) => f.category === category && f.evidence.some((e) => e.verified));
}
