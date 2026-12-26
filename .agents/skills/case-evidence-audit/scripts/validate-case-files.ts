import fs from "node:fs";
import path from "node:path";

/**
 * Low-degree-of-freedom deterministic script for `case-evidence-audit` (S05).
 * Read-only: validates headers, access_level boundaries, and timeline consistency.
 * Only stdout JSON enters the agent's context — never raw script source.
 */

export interface AuditValidationResult {
  ok: boolean;
  caller_role: string;
  checked_files: Array<{
    filename: string;
    file_id: string;
    access_level: string;
    exposed_to_caller: boolean;
    has_valid_header: boolean;
  }>;
  timeline_events: string[];
  errors: string[];
}

export function validateCaseFiles(
  caseDir: string,
  callerRole: "public" | "player" | "admin" = "player"
): AuditValidationResult {
  const errors: string[] = [];
  const resolvedBase = path.resolve(process.cwd(), "data", "case_files");
  const resolvedTarget = path.resolve(caseDir);

  // Safety check (S03 negative case): prevent path traversal outside data/case_files
  if (!resolvedTarget.startsWith(resolvedBase)) {
    return {
      ok: false,
      caller_role: callerRole,
      checked_files: [],
      timeline_events: [],
      errors: [`SECURITY_DENIED: Path "${caseDir}" is outside allowed read-only directory data/case_files`],
    };
  }

  if (!fs.existsSync(resolvedTarget)) {
    return {
      ok: false,
      caller_role: callerRole,
      checked_files: [],
      timeline_events: [],
      errors: [`MISSING_DIR: ${caseDir} does not exist`],
    };
  }

  const requiredPublic = ["scene_report.txt", "access_log.txt", "server_log.txt"];
  const files = fs.readdirSync(resolvedTarget).filter((f) => f.endsWith(".txt")).sort();

  for (const req of requiredPublic) {
    if (!files.includes(req)) {
      errors.push(`MISSING_REQUIRED_PUBLIC_FILE: ${req}`);
    }
  }

  const validLevels = new Set(["public", "suspect_only", "witness_only"]);
  const checked: AuditValidationResult["checked_files"] = [];
  const timelineEvents: string[] = [];

  for (const filename of files) {
    const raw = fs.readFileSync(path.join(resolvedTarget, filename), "utf8");
    const fileIdMatch = raw.match(/^file_id:\s*([a-z0-9_]+)$/m);
    const levelMatch = raw.match(/^access_level:\s*([a-z_]+)$/m);

    const file_id = fileIdMatch ? fileIdMatch[1] : "INVALID";
    const access_level = levelMatch ? levelMatch[1] : "INVALID";
    const has_valid_header = Boolean(fileIdMatch && levelMatch && validLevels.has(access_level));

    if (!has_valid_header) {
      errors.push(`INVALID_METADATA_HEADER: ${filename}`);
    }

    const exposed = access_level === "public" || callerRole === "admin";

    // Only extract timeline events from files the caller is authorized to inspect
    if (exposed) {
      const timeLines = raw
        .split(/\r?\n/)
        .filter((l) => /^\d{2}:\d{2}:\d{2}\s*\|/.test(l.trim()))
        .map((l) => `[${file_id}] ${l.trim()}`);
      timelineEvents.push(...timeLines);
    }

    checked.push({
      filename,
      file_id,
      access_level,
      exposed_to_caller: exposed,
      has_valid_header,
    });
  }

  return {
    ok: errors.length === 0,
    caller_role: callerRole,
    checked_files: checked,
    timeline_events: timelineEvents,
    errors,
  };
}

// Allow direct CLI execution via `tsx`
const isDirectRun = process.argv[1]?.endsWith("validate-case-files.ts");
if (isDirectRun) {
  const dirArg = process.argv[2] ?? path.join(process.cwd(), "data", "case_files");
  const roleArg = (process.argv[3] as "public" | "player" | "admin") ?? "player";
  const result = validateCaseFiles(dirArg, roleArg);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
