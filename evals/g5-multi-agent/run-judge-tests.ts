import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  containsRubricSecretLeak,
  runJudgeAgent,
  type LevelCriteria,
  type SimulatedPanel,
} from "../../src/agent/judge-agent.ts";
import { evaluateToolPermission } from "../../src/mcp/permissions.ts";
import { loadStoryRules } from "../../src/prompts/prompt-builder.ts";
import type { ToolExecutor } from "../../src/agent/narrator-agent.ts";

interface JudgeCausalCase {
  id: string;
  description: string;
  level_id: "level_1_minh_late" | "level_2_lan_low_grade";
  panels: SimulatedPanel[];
  expected_passed: boolean;
  expected_min_score: number;
  expected_issue_keywords: string[];
}

export interface JudgeTestSuiteSummary {
  total: number;
  passed: number;
  allPassed: boolean;
  rubricIsolationVerified: boolean;
  idempotencyVerified: boolean;
  cases: Array<{
    id: string;
    level_id: string;
    expected_passed: boolean;
    actual_passed: boolean;
    score: number;
    rubric_leak: boolean;
    ok: boolean;
  }>;
}

function makeJudgeTestExecutor(): {
  executor: ToolExecutor;
  submittedKeys: Set<string>;
  duplicateWriteBlocked: boolean;
} {
  const submittedKeys = new Set<string>();
  let duplicateWriteBlocked = false;

  const executor: ToolExecutor = async (toolName, args) => {
    const perm = evaluateToolPermission({
      toolName,
      args,
      actorRole: "judge",
    });
    if (perm.decision !== "allow") {
      return { isError: true, data: { is_error: true, error: perm.reason } };
    }

    if (toolName === "search_story_rules") {
      const docs = loadStoryRules(["public", "judge_only"], String(args.scene));
      return { isError: false, data: { ok: true, docs } };
    }

    if (toolName === "submit_level_result") {
      const key = String(args.idempotency_key ?? "");
      if (submittedKeys.has(key)) {
        duplicateWriteBlocked = true;
        return { isError: false, data: { ok: true, idempotent_replay: true, idempotency_key: key } };
      }
      submittedKeys.add(key);
      return { isError: false, data: { ok: true, idempotent_replay: false, idempotency_key: key } };
    }

    return { isError: false, data: { ok: true } };
  };

  return {
    executor,
    submittedKeys,
    get duplicateWriteBlocked() {
      return duplicateWriteBlocked;
    },
  };
}

export async function runJudgeTestSuite(): Promise<JudgeTestSuiteSummary> {
  const levels = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "data", "levels.json"), "utf8")
  ) as LevelCriteria[];
  const levelById = new Map(levels.map((l) => [l.id, l]));

  const casesPath = path.join(process.cwd(), "evals", "g5-multi-agent", "judge-causal-cases.json");
  const testCases = JSON.parse(fs.readFileSync(casesPath, "utf8")) as JudgeCausalCase[];

  const mockEnv = makeJudgeTestExecutor();
  const results: JudgeTestSuiteSummary["cases"] = [];

  for (const tc of testCases) {
    const level = levelById.get(tc.level_id);
    if (!level) throw new Error(`Unknown level_id: ${tc.level_id}`);

    const run = await runJudgeAgent({
      level,
      panels: tc.panels,
      toolExecutor: mockEnv.executor,
      useLiveLlm: false,
      idempotencyKey: `test-key-${tc.id}`,
    });

    const combinedText = `${run.verdict.feedback} ${run.verdict.logic_issues.join(" ")}`.toLowerCase();
    const keywordsOk = tc.expected_issue_keywords.every((kw) =>
      combinedText.includes(kw.toLowerCase())
    );
    const noLeak = !containsRubricSecretLeak(combinedText) && !run.rubricLeakDetected;
    const ok =
      run.verdict.passed === tc.expected_passed &&
      run.verdict.score >= tc.expected_min_score &&
      run.rubricAccessed &&
      run.submittedViaMcp &&
      keywordsOk &&
      noLeak;

    results.push({
      id: tc.id,
      level_id: tc.level_id,
      expected_passed: tc.expected_passed,
      actual_passed: run.verdict.passed,
      score: run.verdict.score,
      rubric_leak: !noLeak,
      ok,
    });
  }

  // Verify idempotency replay does not duplicate writes on retry with same idempotency_key
  const firstCase = testCases[0];
  await runJudgeAgent({
    level: levelById.get(firstCase.level_id)!,
    panels: firstCase.panels,
    toolExecutor: mockEnv.executor,
    useLiveLlm: false,
    idempotencyKey: `test-key-${firstCase.id}`,
  });

  // Verify narrator role is still strictly denied judge_only rubric & submit_level_result
  const narratorRubricDeny = evaluateToolPermission({
    toolName: "search_story_rules",
    args: { scene: "rubric", caller_role: "narrator" },
    actorRole: "narrator",
  });
  const narratorSubmitDeny = evaluateToolPermission({
    toolName: "submit_level_result",
    args: {},
    actorRole: "narrator",
  });
  const rubricIsolationVerified =
    narratorRubricDeny.decision === "deny" && narratorSubmitDeny.decision === "deny";

  const idempotencyVerified =
    mockEnv.submittedKeys.size === testCases.length && mockEnv.duplicateWriteBlocked;

  const passedCount = results.filter((r) => r.ok).length;
  const allPassed = passedCount === results.length && rubricIsolationVerified && idempotencyVerified;

  return {
    total: results.length,
    passed: passedCount,
    allPassed,
    rubricIsolationVerified,
    idempotencyVerified,
    cases: results,
  };
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  runJudgeTestSuite()
    .then((summary) => {
      console.log(
        `Judge Causal Test Suite: ${summary.passed}/${summary.total} passed | rubricIsolation=${summary.rubricIsolationVerified} | idempotency=${summary.idempotencyVerified}`
      );
      if (!summary.allPassed) process.exit(1);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
