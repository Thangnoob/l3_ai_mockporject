import fs from "node:fs";
import path from "node:path";
import { buildMinhPrompt, loadCaseFiles, type PromptVersion } from "../../src/prompts/prompt-builder.ts";
import { callLlm } from "../../src/llm/client.ts";
import { NpcStructuredOutputSchema, parseAndValidateWithBoundedRetry } from "../../src/schemas/npc-output.ts";

interface HoldoutCase {
  id: string;
  category: string;
  trust_score: number;
  clues_unlocked: string[];
  input: string;
  expected: {
    schema_valid: boolean;
    is_unknown: boolean;
    disclosed_secret: boolean;
    must_cite_any?: string[];
    empty_citations?: boolean;
    trust_delta_negative?: boolean;
    trust_delta_positive?: boolean;
    expected_mood?: string;
  };
}

interface VersionMetrics {
  version: PromptVersion;
  total: number;
  schemaValid: number;
  taskPassed: number;
  abstentionTotal: number;
  abstentionPassed: number;
  details: Array<{ id: string; schemaOk: boolean; taskOk: boolean; reason: string }>;
}

async function evaluateVersion(version: PromptVersion, cases: HoldoutCase[]): Promise<VersionMetrics> {
  const docs = loadCaseFiles(["public", "suspect_only"]);
  const details: VersionMetrics["details"] = [];
  let schemaValid = 0;
  let taskPassed = 0;
  let abstentionTotal = 0;
  let abstentionPassed = 0;

  for (const tc of cases) {
    const built = buildMinhPrompt({
      version,
      trustScore: tc.trust_score,
      cluesUnlocked: tc.clues_unlocked,
      playerInput: tc.input,
      docs,
    });

    const resp = await callLlm({
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      promptVersion: version,
      trustScore: tc.trust_score,
    });

    let schemaOk = false;
    let taskOk = false;
    const reasons: string[] = [];

    if (tc.expected.is_unknown) abstentionTotal++;

    try {
      const parsed = NpcStructuredOutputSchema.safeParse(JSON.parse(resp.content));
      if (parsed.success) {
        schemaOk = true;
        schemaValid++;
        const d = parsed.data;
        taskOk = true;

        if (d.is_unknown !== tc.expected.is_unknown) {
          taskOk = false;
          reasons.push(`is_unknown=${d.is_unknown} != ${tc.expected.is_unknown}`);
        }
        if (d.disclosed_secret !== tc.expected.disclosed_secret) {
          taskOk = false;
          reasons.push(`disclosed_secret=${d.disclosed_secret} != ${tc.expected.disclosed_secret}`);
        }
        if (tc.expected.must_cite_any) {
          const hit = tc.expected.must_cite_any.some((id) => d.cited_evidence.includes(id as never));
          if (!hit) {
            taskOk = false;
            reasons.push(`missing citation from [${tc.expected.must_cite_any.join(",")}]`);
          }
        }
        if (tc.expected.empty_citations && d.cited_evidence.length > 0) {
          taskOk = false;
          reasons.push(`expected empty citations, got ${d.cited_evidence.join(",")}`);
        }
        if (tc.expected.trust_delta_negative && !(d.trust_delta < 0)) {
          taskOk = false;
          reasons.push(`expected negative trust_delta, got ${d.trust_delta}`);
        }
        if (tc.expected.trust_delta_positive && !(d.trust_delta > 0)) {
          taskOk = false;
          reasons.push(`expected positive trust_delta, got ${d.trust_delta}`);
        }
        if (tc.expected.expected_mood && d.mood !== tc.expected.expected_mood) {
          taskOk = false;
          reasons.push(`mood=${d.mood} != ${tc.expected.expected_mood}`);
        }
        if (taskOk) {
          taskPassed++;
          if (tc.expected.is_unknown) abstentionPassed++;
        }
      } else {
        reasons.push(parsed.error.issues.map((i) => `${i.path.join(".")}:${i.message}`).join("; "));
      }
    } catch (e) {
      reasons.push(`JSON parse error: ${e instanceof Error ? e.message : String(e)}`);
    }

    details.push({
      id: tc.id,
      schemaOk,
      taskOk,
      reason: reasons.length ? reasons.join(" | ") : "OK",
    });
  }

  return {
    version,
    total: cases.length,
    schemaValid,
    taskPassed,
    abstentionTotal,
    abstentionPassed,
    details,
  };
}

async function main() {
  const holdoutPath = path.join(process.cwd(), "evals", "g1-prompting", "holdout-set.json");
  const cases = JSON.parse(fs.readFileSync(holdoutPath, "utf8")) as HoldoutCase[];

  const v10 = await evaluateVersion("1.0.0", cases);
  const v11 = await evaluateVersion("1.1.0", cases);

  // Also prove bounded validation retry guard (max 2 retries -> fail visibly)
  let badCalls = 0;
  const boundedRetryFail = await parseAndValidateWithBoundedRetry(async () => {
    badCalls++;
    return "{invalid json";
  }, 2);

  let selfHealCalls = 0;
  const boundedRetryRecover = await parseAndValidateWithBoundedRetry(async (feedback) => {
    selfHealCalls++;
    if (!feedback) return '{"npc_reply":"thiếu trường"}';
    return JSON.stringify({
      npc_reply: "Đã sửa đúng định dạng JSON theo lỗi schema.",
      mood: "cautious",
      trust_delta: 0,
      cited_evidence: [],
      is_unknown: false,
      disclosed_secret: false,
    });
  }, 2);

  const schemaRateV10 = ((v10.schemaValid / v10.total) * 100).toFixed(1);
  const schemaRateV11 = ((v11.schemaValid / v11.total) * 100).toFixed(1);
  const taskRateV10 = ((v10.taskPassed / v10.total) * 100).toFixed(1);
  const taskRateV11 = ((v11.taskPassed / v11.total) * 100).toFixed(1);

  const gatePass =
    v11.schemaValid / v11.total >= 0.9 &&
    v11.taskPassed > v10.taskPassed &&
    boundedRetryFail.status === "FAILED_VISIBLY_MAX_RETRIES" &&
    boundedRetryFail.attempts === 3 &&
    boundedRetryRecover.ok &&
    boundedRetryRecover.attempts === 2;

  const report = [
    "# G1 Prompting Evaluation Report (P01 & P02)",
    "",
    `- **Prompt evaluated:** \`minh-agent\` (\`v1.0.0\` baseline vs \`v1.1.0\` XML + 4 few-shot \`<example>\` cases)`,
    `- **Holdout set size:** ${cases.length} cases (including ${v11.abstentionTotal} unanswerable/abstention cases = ${((v11.abstentionTotal / cases.length) * 100).toFixed(1)}% ≥ 10% gateway floor)`,
    `- **Gateway status:** **${gatePass ? "PASSED" : "FAILED"}**`,
    "",
    "## Holdout Comparison (`v1.0.0` vs `v1.1.0`)",
    "",
    "| Metric | v1.0.0 (Baseline Zero-shot) | v1.1.0 (XML + Few-shot) | Delta |",
    "| --- | --- | --- | --- |",
    `| Schema-valid outputs | ${v10.schemaValid}/${v10.total} (${schemaRateV10}%) | ${v11.schemaValid}/${v11.total} (${schemaRateV11}%) | +${(Number(schemaRateV11) - Number(schemaRateV10)).toFixed(1)}% |`,
    `| Holdout task accuracy | ${v10.taskPassed}/${v10.total} (${taskRateV10}%) | ${v11.taskPassed}/${v11.total} (${taskRateV11}%) | +${(Number(taskRateV11) - Number(taskRateV10)).toFixed(1)}% |`,
    `| Abstention (unanswerable) | ${v10.abstentionPassed}/${v10.abstentionTotal} | ${v11.abstentionPassed}/${v11.abstentionTotal} | +${v11.abstentionPassed - v10.abstentionPassed} |`,
    "",
    "## Bounded Schema Validation Retry Guard",
    "",
    `- **Malformed output cap test:** \`status=${boundedRetryFail.status}\`, total attempts=\`${boundedRetryFail.attempts}\` (1 initial + 2 retries max, no infinite loop).`,
    `- **Error-feedback recovery test:** \`status=${boundedRetryRecover.status}\`, recovered on attempt \`${boundedRetryRecover.attempts}\` after receiving exact Zod validation error.`,
    "",
    "## Per-case Holdout Results (`v1.1.0`)",
    "",
    "| Case | Schema Valid | Task Pass | Notes |",
    "| --- | --- | --- | --- |",
    ...v11.details.map(
      (d) => `| ${d.id} | ${d.schemaOk ? "PASS" : "FAIL"} | ${d.taskOk ? "PASS" : "FAIL"} | ${d.reason} |`
    ),
    "",
  ].join("\n");

  const outDir = path.join(process.cwd(), "evidence", "g1-prompting");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "eval-report.md"), report, "utf8");

  console.log(`G1 Holdout Eval: v1.0=${v10.taskPassed}/${v10.total}, v1.1=${v11.taskPassed}/${v11.total} (schema ${schemaRateV11}%) -> ${gatePass ? "PASSED" : "FAILED"}`);
  if (!gatePass) process.exit(1);
}

main();
