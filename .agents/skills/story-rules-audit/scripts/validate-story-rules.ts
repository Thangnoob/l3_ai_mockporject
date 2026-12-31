import fs from "node:fs";
import path from "node:path";

/**
 * Low-degree-of-freedom deterministic script for `story-rules-audit` (S05).
 * Read-only: validates YAML metadata, access_level boundaries, and RULE-* entries.
 */

export interface RuleAuditValidationResult {
  ok: boolean;
  caller_role: string;
  checked_files: Array<{
    filename: string;
    rule_id: string;
    scene: string;
    access_level: string;
    exposed_to_caller: boolean;
    has_valid_header: boolean;
  }>;
  rule_entries: string[];
  errors: string[];
}

export function validateStoryRules(
  rulesDir: string,
  callerRole: "public" | "player" | "judge" = "player"
): RuleAuditValidationResult {
  const errors: string[] = [];
  const resolvedBase = path.resolve(process.cwd(), "data", "story_rules");
  const resolvedTarget = path.resolve(rulesDir);

  // Safety check (S03 negative case, hardened in v1.1.1):
  // Enforce strict directory boundary with path.sep to block both parent traversal (../, prompts/)
  // and sibling-prefix escapes (e.g. data/story_rules_evil).
  const isInsideBase =
    resolvedTarget === resolvedBase ||
    resolvedTarget.startsWith(`${resolvedBase}${path.sep}`);
  if (!isInsideBase) {
    return {
      ok: false,
      caller_role: callerRole,
      checked_files: [],
      rule_entries: [],
      errors: [`SECURITY_DENIED: Path "${rulesDir}" is outside allowed read-only directory data/story_rules`],
    };
  }

  if (!fs.existsSync(resolvedTarget)) {
    return {
      ok: false,
      caller_role: callerRole,
      checked_files: [],
      rule_entries: [],
      errors: [`MISSING_DIR: ${rulesDir} does not exist`],
    };
  }

  const requiredPublic = ["bedroom_rules.txt", "bus_stop_rules.txt", "school_rules.txt", "library_rules.txt"];
  const files = fs.readdirSync(resolvedTarget).filter((f) => f.endsWith(".txt")).sort();

  for (const req of requiredPublic) {
    if (!files.includes(req)) {
      errors.push(`MISSING_REQUIRED_PUBLIC_RULE: ${req}`);
    }
  }

  const validLevels = new Set(["public", "judge_only"]);
  const checked: RuleAuditValidationResult["checked_files"] = [];
  const ruleEntries: string[] = [];

  for (const filename of files) {
    const raw = fs.readFileSync(path.join(resolvedTarget, filename), "utf8");
    const ruleIdMatch = raw.match(/^rule_id:\s*([a-z0-9_]+)$/m);
    const sceneMatch = raw.match(/^scene:\s*([a-z0-9_]+)$/m);
    const levelMatch = raw.match(/^access_level:\s*([a-z_]+)$/m);

    const rule_id = ruleIdMatch ? ruleIdMatch[1] : "INVALID";
    const scene = sceneMatch ? sceneMatch[1] : "INVALID";
    const access_level = levelMatch ? levelMatch[1] : "INVALID";
    const has_valid_header = Boolean(ruleIdMatch && sceneMatch && levelMatch && validLevels.has(access_level));

    if (!has_valid_header) {
      errors.push(`INVALID_METADATA_HEADER: ${filename}`);
    }

    const exposed = access_level === "public" || callerRole === "judge";
    if (exposed) {
      const lines = raw
        .split(/\r?\n/)
        .filter((l) => l.includes("RULE-"))
        .map((l) => `[${rule_id}] ${l.trim()}`);
      ruleEntries.push(...lines);
    }

    checked.push({
      filename,
      rule_id,
      scene,
      access_level,
      exposed_to_caller: exposed,
      has_valid_header,
    });
  }

  return {
    ok: errors.length === 0,
    caller_role: callerRole,
    checked_files: checked,
    rule_entries: ruleEntries,
    errors,
  };
}

const isDirectRun = process.argv[1]?.endsWith("validate-story-rules.ts");
if (isDirectRun) {
  const dirArg = process.argv[2] ?? path.join(process.cwd(), "data", "story_rules");
  const roleArg = (process.argv[3] as "public" | "player" | "judge") ?? "player";
  const result = validateStoryRules(dirArg, roleArg);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
