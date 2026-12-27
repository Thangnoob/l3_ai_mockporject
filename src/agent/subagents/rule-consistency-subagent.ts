import { loadStoryRules } from "../../prompts/prompt-builder.ts";
import { RULE_ANALYST_SUBAGENT_CONFIG } from "../runtime-config.ts";
import type { AgentTracer } from "../../observability/tracer.ts";

export interface RuleAnalysisSummary {
  subagentName: string;
  isolatedContextBytes: number;
  returnedSummaryBytes: number;
  citedRules: string[];
  applicableTransitions: string[];
}

/**
 * A07 Subagent:
 * Runs in an isolated read-only context (public story rules only, max_depth=0),
 * digests all rule files, and returns ONLY a condensed verified summary.
 */
export function runRuleConsistencySubagent(params: {
  scene: string;
  character: string;
  parentDepth: number;
  tracer?: AgentTracer;
  turn?: number;
}): RuleAnalysisSummary {
  const started = Date.now();

  if (params.parentDepth >= 2) {
    throw new Error("SUBAGENT_DEPTH_CAP_EXCEEDED: max delegation depth is 1-2");
  }

  const publicRules = loadStoryRules(RULE_ANALYST_SUBAGENT_CONFIG.allowedRuleAccessLevels);
  const isolatedContextBytes = publicRules.reduce((sum, d) => sum + Buffer.byteLength(d.content, "utf8"), 0);

  const matchingDocs = publicRules.filter((d) => d.scene === params.scene);
  const citedRules = matchingDocs.map((d) => d.rule_id);
  const applicableTransitions = matchingDocs.flatMap((d) =>
    d.content
      .split(/\r?\n/)
      .filter((l) => l.includes(`character=${params.character}`))
      .map((l) => l.replace(/^\s*-\s*/, "").trim())
  );

  const summary: RuleAnalysisSummary = {
    subagentName: RULE_ANALYST_SUBAGENT_CONFIG.agentName,
    isolatedContextBytes,
    returnedSummaryBytes: 0,
    citedRules,
    applicableTransitions,
  };
  summary.returnedSummaryBytes = Buffer.byteLength(JSON.stringify(summary), "utf8");

  params.tracer?.record({
    turn: params.turn ?? 1,
    kind: "subagent",
    toolName: "delegate:rule-consistency-analyst",
    argsRedacted: JSON.stringify({ scene: params.scene, character: params.character, allowedLevels: ["public"] }),
    resultSize: summary.returnedSummaryBytes,
    latencyMs: Math.max(1, Date.now() - started),
    tokensUsed: Math.ceil(isolatedContextBytes / 4),
    stopReason: "subagent_done",
    failureTag: "none",
    note: `Isolated ${isolatedContextBytes}B -> summary ${summary.returnedSummaryBytes}B`,
  });

  return summary;
}
