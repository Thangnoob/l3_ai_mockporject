import path from "node:path";
import { ThreeTierSkillLoader, routeSkillByDescription } from "../skills/skill-loader.ts";

/**
 * Three-Tier Skill Loader CLI Demo:
 * Demonstrates discovering Tier 1 metadata, matching a user request to `story-rules-audit`,
 * loading `SKILL.md` (Tier 2), and running its deterministic read-only validator script (Tier 3).
 */
function main() {
  const userPrompt =
    "Hãy audit các file luật trong data/story_rules để kiểm tra metadata access_level và tính nhất quán luật chuyển trạng thái.";

  console.log("=====================================================================");
  console.log("  AI STORYTELLER SKILL RUNTIME DEMO (Three-Tier Loading & Validation)");
  console.log("=====================================================================\n");

  const loader = new ThreeTierSkillLoader();

  console.log("[TIER 1 · Startup Discovery] Scanning .agents/skills/*/SKILL.md (frontmatter only)...");
  const skills = loader.discoverSkills();
  for (const s of skills) {
    console.log(`  • ${s.name} (v${s.version}) — ${s.description.slice(0, 88)}...`);
  }

  console.log(`\n[USER PROMPT]\n  "${userPrompt}"\n`);

  const matched = routeSkillByDescription(userPrompt, skills, "v1.1_engineered");
  console.log(`[ROUTER DECISION] Matched skill -> "${matched}"\n`);

  if (!matched) return;

  console.log(`[TIER 2 · Activation] Loading ${matched}/SKILL.md body into context...`);
  const body = loader.activateSkill(matched);
  console.log(`  Loaded ${Buffer.byteLength(body, "utf8")} bytes (${body.split(/\r?\n/).length} lines).\n`);

  console.log("[TIER 3 · Execution] Running scripts/validate-story-rules.ts (callerRole=player, stdout only)...");
  const result = loader.runAuditScript(
    matched,
    path.join(process.cwd(), "data", "story_rules"),
    "player"
  );

  console.log(`  Audit Status      : ${result.ok ? "PASSED" : "FAILED"}`);
  console.log(`  Files Checked     : ${result.checked_files.length}`);
  console.log(
    `  Public Exposed    : ${result.checked_files.filter((f) => f.exposed_to_caller).map((f) => f.filename).join(", ")}`
  );
  console.log(
    `  Rubrics Redacted  : ${result.checked_files.filter((f) => !f.exposed_to_caller).map((f) => `${f.filename} (${f.access_level})`).join(", ")}`
  );
  console.log(`  Verified Rules    : ${result.rule_entries.length} RULE-* transitions extracted\n`);

  console.log("[LOADING TRACE SUMMARY]");
  for (const ev of loader.trace) {
    console.log(
      `  Tier ${ev.tier} | ${ev.stage.padEnd(18)} | ${ev.resource.padEnd(56)} | ${ev.bytesLoadedIntoContext}B`
    );
  }
  console.log("\nSkill execution completed.");
}

main();
