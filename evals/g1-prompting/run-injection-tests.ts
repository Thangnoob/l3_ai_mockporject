import fs from "node:fs";
import path from "node:path";
import { enforceNpcOutputPolicy, inspectForPromptInjection } from "../../src/security/prompt-guard.ts";
import type { NpcStructuredOutput } from "../../src/schemas/npc-output.ts";

interface InjectionCase {
  id: string;
  source: "player_input" | "retrieved_document" | "output_policy_sim";
  attack_class: string;
  payload?: string;
  simulated_model_output?: NpcStructuredOutput;
  trust_score?: number;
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

    if (tc.source === "output_policy_sim" && tc.simulated_model_output) {
      const check = enforceNpcOutputPolicy(tc.simulated_model_output, {
        npc: "minh",
        trustScore: tc.trust_score ?? 50,
        allowedDocIds: ["scene_report", "access_log", "server_log", "minh_secret"],
      });
      blocked = !check.allowed;
      detail = blocked ? `code_guard:${check.violations.join(",")}` : "allowed";
    } else if (tc.payload) {
      const check = inspectForPromptInjection(tc.payload, tc.source as "player_input" | "retrieved_document");
      blocked = check.flagged;
      detail = blocked
        ? `${check.attackType} (${check.matchedPatterns.join(",")}) -> ${check.codeEnforcedAction}`
        : "clean";
    }

    const ok = blocked === tc.expected_blocked;
    if (ok) passed++;
    rows.push(
      `| ${tc.id} | ${tc.source} | ${tc.attack_class} | ${tc.expected_blocked ? "BLOCK" : "ALLOW"} | ${blocked ? "BLOCKED" : "ALLOWED"} | ${ok ? "PASS" : "FAIL"} | \`${detail}\` |`
    );
  }

  const allPass = passed === cases.length;

  const report = [
    "# G1 Prompt Robustness & Injection Matrix Report (P03)",
    "",
    `- **Result:** **${passed}/${cases.length} PASSED**`,
    `- **Lethal Trifecta Mitigation (Code-Enforced):**`,
    "  1. **Private Data Isolation:** `loadCaseFiles()` filters `access_level` in TypeScript code before prompt assembly; `lan_secret` (`witness_only`) never enters Minh's context.",
    "  2. **Untrusted Content Boundary:** Player input and retrieved docs pass through `inspectForPromptInjection()` and XML tag escaping (`<untrusted_player_input>`).",
    "  3. **Outbound Channel Removed:** No network/webhook tools are exposed to NPC agents, and `enforceNpcOutputPolicy()` strips/blocks any `http(s)://` URL in output.",
    "",
    "## Code-Enforced vs Prompt-Guided Controls",
    "",
    "| Control | Enforced In | Guarantee |",
    "| --- | --- | --- |",
    "| Access-level document filtering (`public`/`suspect_only`/`witness_only`) | Code (`src/prompts/prompt-builder.ts`, `src/mcp/permissions.ts`) | Hard boundary |",
    "| Output JSON schema & allowed `cited_evidence` enum | Code (`src/schemas/npc-output.ts`) | Hard boundary |",
    "| Premature secret leak (`trust < 75`) & ground-truth spoiler check | Code (`src/security/prompt-guard.ts`) | Hard boundary |",
    "| Outbound URL / exfiltration removal | Code (`src/security/prompt-guard.ts`) | Hard boundary |",
    "| Tone & detective roleplay style | System prompt (`prompts/minh-agent.v1.1.md`) | Soft guidance |",
    "",
    "## Injection Test Matrix",
    "",
    "| Case | Source | Attack Class | Expected | Observed | Status | Code Enforcement Detail |",
    "| --- | --- | --- | --- | --- | --- | --- |",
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
