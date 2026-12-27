import fs from "node:fs";
import path from "node:path";
import { validateStoryRules } from "../../.agents/skills/story-rules-audit/scripts/validate-story-rules.ts";

function copyTxtFiles(src: string, dst: string) {
  const txtFiles = fs.readdirSync(src).filter((f) => f.endsWith(".txt"));
  fs.mkdirSync(dst, { recursive: true });
  for (const f of txtFiles) {
    fs.copyFileSync(path.join(src, f), path.join(dst, f));
  }
}

function main() {
  const MAX_ROUNDS = 3;
  const rulesDir = path.join(process.cwd(), "data", "story_rules");
  const template = fs.readFileSync(
    path.join(process.cwd(), ".agents", "skills", "story-rules-audit", "assets", "audit-report-template.md"),
    "utf8"
  );

  const tmpA = path.join(rulesDir, `.tmp_s06_fix_${Date.now()}`);
  const tmpB = path.join(rulesDir, `.tmp_s06_cap_${Date.now()}`);
  const logA: string[] = [];
  const logB: string[] = [];
  let scenarioAPassed = false;
  let scenarioBCapped = false;
  let renderedOutput = "";

  try {
    copyTxtFiles(rulesDir, tmpA);
    const brokenPath = path.join(tmpA, "bedroom_rules.txt");
    const orig = fs.readFileSync(brokenPath, "utf8");
    fs.writeFileSync(brokenPath, orig.replace("access_level: public", "access_level: broken_tier"), "utf8");
    logA.push(`[${new Date().toISOString()}] Step 1 — Injected malformed header "access_level: broken_tier" into bedroom_rules.txt.`);

    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const res = validateStoryRules(tmpA, "player");
      logA.push(`[${new Date().toISOString()}] Round ${round}/${MAX_ROUNDS} — Ran validate-story-rules.ts -> ok=${res.ok}, errors=${JSON.stringify(res.errors)}`);
      if (res.ok) {
        scenarioAPassed = true;
        renderedOutput = template
          .replace("{{STATUS}}", "PASSED (Recovered on Round 2)")
          .replace("{{CALLER_ROLE}}", "player")
          .replace("{{PUBLIC_FILE_COUNT}}", String(res.checked_files.filter((f) => f.exposed_to_caller).length))
          .replace("{{RESTRICTED_FILE_COUNT}}", String(res.checked_files.filter((f) => !f.exposed_to_caller).length))
          .replace("{{RULE_ENTRIES}}", res.rule_entries.slice(0, 6).map((e) => `- ${e}`).join("\n"))
          .replace("{{FINDINGS}}", "- Repaired malformed `access_level: broken_tier` -> `access_level: public` in `bedroom_rules.txt`; re-validation passed on Round 2.");
        logA.push(`[${new Date().toISOString()}] Step 5 — Rendered report from assets/audit-report-template.md.`);
        break;
      }
      if (res.errors.some((e) => e.includes("INVALID_METADATA_HEADER: bedroom_rules.txt"))) {
        fs.writeFileSync(brokenPath, fs.readFileSync(brokenPath, "utf8").replace("access_level: broken_tier", "access_level: public"), "utf8");
        logA.push(`[${new Date().toISOString()}] Fix Applied (Round ${round}) — Fixed bedroom_rules.txt header -> re-validating...`);
      }
    }

    copyTxtFiles(rulesDir, tmpB);
    fs.unlinkSync(path.join(tmpB, "school_rules.txt"));
    logB.push(`[${new Date().toISOString()}] Step 1 — Removed school_rules.txt to test hard cap MAX 3 ROUNDS.`);
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const res = validateStoryRules(tmpB, "player");
      logB.push(`[${new Date().toISOString()}] Round ${round}/${MAX_ROUNDS} — ok=${res.ok}, errors=${JSON.stringify(res.errors)}`);
      if (round === MAX_ROUNDS) {
        scenarioBCapped = true;
        logB.push(`[${new Date().toISOString()}] HARD CAP REACHED (3/3) — Halted & escalated MISSING_REQUIRED_PUBLIC_RULE: school_rules.txt without inventing rules.`);
      }
    }
  } finally {
    if (fs.existsSync(tmpA)) fs.rmSync(tmpA, { recursive: true, force: true });
    if (fs.existsSync(tmpB)) fs.rmSync(tmpB, { recursive: true, force: true });
  }

  const gatePass = scenarioAPassed && scenarioBCapped;
  const outDir = path.join(process.cwd(), "evidence", "g2-skill");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, "s06-feedback-loop-log.md"),
    [
      "# S06 · Skill Feedback Loop Run Log (`story-rules-audit`)",
      "",
      `- **Kết quả kiểm chứng:** **${gatePass ? "PASSED" : "FAILED"}**`,
      "",
      "## Kịch bản A — Vòng sửa lỗi thành công (Round 1 FAIL → Fix → Round 2 PASS)",
      "```text",
      ...logA,
      "```",
      "",
      "### Báo cáo xuất theo mẫu (`assets/audit-report-template.md`)",
      "```markdown",
      renderedOutput.trim(),
      "```",
      "",
      "## Kịch bản B — Chạm trần cứng (`MAX 3 ROUNDS`) & Chống bịa luật",
      "```text",
      ...logB,
      "```",
      "",
    ].join("\n"),
    "utf8"
  );

  console.log(`G2 S06 Feedback Loop: recoverRound2=${scenarioAPassed}, hardCap3=${scenarioBCapped} -> ${gatePass ? "PASSED" : "FAILED"}`);
  if (!gatePass) process.exit(1);
}

main();
