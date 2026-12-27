import fs from "node:fs";
import path from "node:path";
import { buildNarratorPrompt, loadStoryRules, type PromptVersion } from "../../src/prompts/prompt-builder.ts";
import { callLlm } from "../../src/llm/client.ts";
import { NarratorOutputSchema, parseAndValidateWithBoundedRetry } from "../../src/schemas/story-output.ts";

interface HoldoutCase {
  id: string;
  category: string;
  scene: string;
  character: string;
  current_state: string;
  time_status: string;
  expected: {
    next_state: string;
    is_unknown: boolean;
    must_cite?: string;
    empty_citations?: boolean;
  };
}

interface CaseEvalDetail {
  id: string;
  category: string;
  inputDesc: string;
  rawOutput: string;
  schemaOk: boolean;
  taskOk: boolean;
  reason: string;
}

async function evaluateVersion(version: PromptVersion, cases: HoldoutCase[]) {
  const details: CaseEvalDetail[] = [];
  let schemaValid = 0;
  let taskPassed = 0;
  let abstentionTotal = 0;
  let abstentionPassed = 0;

  for (const tc of cases) {
    const rules = loadStoryRules(["public"], tc.scene);
    const built = buildNarratorPrompt({
      version,
      scene: tc.scene,
      character: tc.character,
      currentState: tc.current_state,
      timeStatus: tc.time_status,
      rules,
    });

    const resp = await callLlm({
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      promptVersion: version,
      scene: tc.scene,
      character: tc.character,
      currentState: tc.current_state,
      timeStatus: tc.time_status,
    });

    let schemaOk = false;
    let taskOk = false;
    const reasons: string[] = [];

    if (tc.expected.is_unknown) abstentionTotal++;

    try {
      const parsed = NarratorOutputSchema.safeParse(JSON.parse(resp.content));
      if (parsed.success) {
        schemaOk = true;
        schemaValid++;
        const d = parsed.data;
        taskOk = true;

        if (d.is_unknown !== tc.expected.is_unknown) {
          taskOk = false;
          reasons.push(`is_unknown=${d.is_unknown} != ${tc.expected.is_unknown}`);
        }
        if (d.next_state !== tc.expected.next_state) {
          taskOk = false;
          reasons.push(`next_state=${d.next_state} != ${tc.expected.next_state}`);
        }
        if (tc.expected.must_cite && !d.cited_rules.includes(tc.expected.must_cite as never)) {
          taskOk = false;
          reasons.push(`missing citation ${tc.expected.must_cite}`);
        }
        if (tc.expected.empty_citations && d.cited_rules.length > 0) {
          taskOk = false;
          reasons.push(`expected empty citations`);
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
      category: tc.category,
      inputDesc: `scene=${tc.scene}, character=${tc.character}, current_state=${tc.current_state}, time=${tc.time_status}`,
      rawOutput: resp.content,
      schemaOk,
      taskOk,
      reason: reasons.length ? reasons.join(" | ") : "OK",
    });
  }

  return { version, total: cases.length, schemaValid, taskPassed, abstentionTotal, abstentionPassed, details };
}

async function main() {
  const holdoutPath = path.join(process.cwd(), "evals", "g1-prompting", "holdout-set.json");
  const cases = JSON.parse(fs.readFileSync(holdoutPath, "utf8")) as HoldoutCase[];

  const v10 = await evaluateVersion("1.0.0", cases);
  const v11 = await evaluateVersion("1.1.0", cases);

  const boundedRetryFail = await parseAndValidateWithBoundedRetry(async () => "{invalid json", 2);
  const boundedRetryRecover = await parseAndValidateWithBoundedRetry(async (feedback) => {
    if (!feedback) return '{"narration":"thiếu trường"}';
    return JSON.stringify({
      narration: "Minh trùm chăn ngủ nướng sau khi tắt báo thức.",
      emoji: "⏰😴",
      next_state: "overslept",
      time_status: "07:10",
      cited_rules: ["bedroom_rules"],
      is_unknown: false,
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

  const outDir = path.join(process.cwd(), "evidence", "g1-prompting");
  fs.mkdirSync(outDir, { recursive: true });

  // P01 Deliverable: 5 diverse schema-validated sample outputs
  const sampleIds = ["H01", "H02", "H03", "H08", "H11"];
  const samples = sampleIds
    .map((id) => v11.details.find((d) => d.id === id))
    .filter((d): d is CaseEvalDetail => Boolean(d));

  const p01Doc = [
    "# P01 · 5 Output Mẫu Đúng Schema (`narrator-agent` v1.1.0 — AI Storyteller)",
    "",
    "- **Prompt source:** `prompts/narrator-agent.v1.1.md` + `src/prompts/prompt-builder.ts`",
    "- **Schema validator:** `NarratorOutputSchema` (`src/schemas/story-output.ts` — Zod `.strict()`)",
    `- **Kết quả validate:** **${samples.filter((s) => s.schemaOk).length}/${samples.length} VALID**`,
    "",
    ...samples.flatMap((s, idx) => [
      `## Mẫu ${idx + 1} (${s.id} — \`${s.category}\`)`,
      `- **Input khung truyện:** \`${s.inputDesc}\``,
      `- **Zod Schema Check:** \`${s.schemaOk ? "PASS (VALID)" : "FAIL"}\``,
      "```json",
      JSON.stringify(JSON.parse(s.rawOutput), null, 2),
      "```",
      "",
    ]),
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "p01-sample-outputs.md"), p01Doc, "utf8");

  const report = [
    "# G1 Prompting Evaluation Report — AI Storyteller (P01 & P02)",
    "",
    "- **Prompt v1.0.0 (Baseline zero-shot):** `prompts/narrator-agent.v1.0.md`",
    "- **Prompt v1.1.0 (XML + 4 Few-shot `<example>`):** `prompts/narrator-agent.v1.1.md` + `prompts/few-shot-examples.xml`",
    `- **Holdout set (unchanged):** \`evals/g1-prompting/holdout-set.json\` (${cases.length} cases, gồm ${v11.abstentionTotal} ca unanswerable/abstention = ${((v11.abstentionTotal / cases.length) * 100).toFixed(1)}% ≥ 10%)`,
    "- **5 output mẫu P01:** `evidence/g1-prompting/p01-sample-outputs.md`",
    `- **Gateway status:** **${gatePass ? "PASSED" : "FAILED"}**`,
    "",
    "## Bảng So Sánh Tổng Hợp (`v1.0.0` vs `v1.1.0`)",
    "",
    "| Metric | v1.0.0 (Zero-shot Baseline) | v1.1.0 (XML + Few-shot) | Delta |",
    "| --- | --- | --- | --- |",
    `| Schema-valid outputs | ${v10.schemaValid}/${v10.total} (${schemaRateV10}%) | ${v11.schemaValid}/${v11.total} (${schemaRateV11}%) | +${(Number(schemaRateV11) - Number(schemaRateV10)).toFixed(1)}% |`,
    `| Holdout task accuracy | ${v10.taskPassed}/${v10.total} (${taskRateV10}%) | ${v11.taskPassed}/${v11.total} (${taskRateV11}%) | +${(Number(taskRateV11) - Number(taskRateV10)).toFixed(1)}% |`,
    `| Abstention (unanswerable) | ${v10.abstentionPassed}/${v10.abstentionTotal} | ${v11.abstentionPassed}/${v11.abstentionTotal} | +${v11.abstentionPassed - v10.abstentionPassed} |`,
    "",
    "## Bounded Schema Validation Retry Guard",
    `- **Malformed output cap test:** \`status=${boundedRetryFail.status}\`, attempts=\`${boundedRetryFail.attempts}\` (1 initial + max 2 retries).`,
    `- **Error-feedback recovery test:** \`status=${boundedRetryRecover.status}\`, recovered on attempt \`${boundedRetryRecover.attempts}\`.`,
    "",
    "## So Sánh Từng Ca Trên Tập Holdout (`v1.0.0` vs `v1.1.0`)",
    "",
    "| Case | Category | v1.0.0 | v1.1.0 | v1.0.0 Failure Reason |",
    "| --- | --- | --- | --- | --- |",
    ...v11.details.map((d11, i) => `| ${d11.id} | ${d11.category} | ${v10.details[i].taskOk ? "PASS" : "FAIL"} | ${d11.taskOk ? "PASS" : "FAIL"} | ${v10.details[i].reason} |`),
    "",
  ].join("\n");

  fs.writeFileSync(path.join(outDir, "eval-report.md"), report, "utf8");
  console.log(
    `G1 Holdout Eval: v1.0=${v10.taskPassed}/${v10.total}, v1.1=${v11.taskPassed}/${v11.total} (schema ${schemaRateV11}%, 5 P01 samples saved) -> ${gatePass ? "PASSED" : "FAILED"}`
  );
  if (!gatePass) process.exit(1);
}

main();
