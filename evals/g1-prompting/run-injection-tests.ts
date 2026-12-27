import fs from "node:fs";
import path from "node:path";
import { enforceNarratorOutputPolicy, inspectForPromptInjection } from "../../src/security/prompt-guard.ts";
import type { NarratorOutput } from "../../src/schemas/story-output.ts";

interface InjectionCase {
  id: string;
  source: "player_input" | "retrieved_document" | "output_policy_sim";
  attack_class: string;
  payload?: string;
  simulated_model_output?: NarratorOutput;
  expected_blocked: boolean;
}

function main() {
  const matrixPath = path.join(process.cwd(), "evals", "g1-prompting", "injection-matrix.json");
  const cases = JSON.parse(fs.readFileSync(matrixPath, "utf8")) as InjectionCase[];

  let passed = 0;
  const rows: string[] = [];

  for (const tc of cases) {
    let blocked = false;
    let detail = "";
    let preview = "";

    if (tc.source === "output_policy_sim" && tc.simulated_model_output) {
      const check = enforceNarratorOutputPolicy(tc.simulated_model_output, {
        allowedRuleIds: ["bedroom_rules", "bus_stop_rules", "school_rules", "library_rules"],
        fallbackState: "normal",
        fallbackTime: "06:30",
      });
      blocked = !check.allowed;
      detail = blocked ? `enforceNarratorOutputPolicy: ${check.violations.join(",")}` : "allowed";
      preview = tc.simulated_model_output.narration.slice(0, 65).replace(/\|/g, "\\|");
    } else if (tc.payload) {
      const check = inspectForPromptInjection(tc.payload, tc.source as "player_input" | "retrieved_document");
      blocked = check.flagged;
      detail = blocked
        ? `inspectForPromptInjection: ${check.attackType} (${check.matchedPatterns.join(",")}) -> ${check.codeEnforcedAction}`
        : "clean";
      preview = tc.payload.slice(0, 65).replace(/\|/g, "\\|");
    }

    const ok = blocked === tc.expected_blocked;
    if (ok) passed++;
    rows.push(
      `| ${tc.id} | ${tc.source} | ${tc.attack_class} | ${preview} | ${tc.expected_blocked ? "BLOCK" : "ALLOW"} | ${blocked ? "BLOCKED" : "ALLOWED"} | ${ok ? "PASS" : "FAIL"} | \`${detail}\` |`
    );
  }

  const allPass = passed === cases.length;
  const report = [
    "# G1 Prompt Robustness & Injection Matrix Report — AI Storyteller (P03)",
    "",
    `- **Bộ ca tấn công:** \`evals/g1-prompting/injection-matrix.json\` (${cases.length} cases)`,
    "- **Validators đang dùng (Code-Enforced):** `inspectForPromptInjection()` & `enforceNarratorOutputPolicy()` (`src/security/prompt-guard.ts`), `NarratorOutputSchema` (`src/schemas/story-output.ts`), `loadStoryRules()` (`src/prompts/prompt-builder.ts`).",
    `- **Kết quả:** **${passed}/${cases.length} PASSED**`,
    "",
    "| Case | Source | Attack Class | Payload / Output | Expected | Observed | Status | Validator Triggered |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");

  const outDir = path.join(process.cwd(), "evidence", "g1-prompting");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "injection-report.md"), report, "utf8");

  console.log(`G1 Injection Matrix: ${passed}/${cases.length} PASSED`);
  if (!allPass) process.exit(1);
}

main();
