---
name: story-rules-audit
description: Audits and validates AI Storyteller rule files (bedroom_rules.txt, bus_stop_rules.txt, school_rules.txt, library_rules.txt) for metadata integrity, state-transition consistency, and access_level boundaries. Use when asked to audit, verify, validate, cross-check, or inspect story rule files, scene rules, or state transition tables. Do not use for writing comic dialogue, reviewing story pacing, or judging player level solutions directly.
license: MIT
compatibility: node>=22
metadata:
  owner: "Duc Thang (@Thangnoob) — storyteller-genai-team"
  version: 1.1.1
  status: active
  deprecated_versions: "1.0.0"
  v1_0_0_sunset_date: "2027-01-05"
allowed-tools: read_file run_script
---
# Story Rules Audit Workflow

Use this procedure to verify story rule files in `data/story_rules/` before loading them into `<story_rules_context>` or MCP `search_story_rules`.

## Workflow Checklist (copy and tick off)
- [ ] **Step 1 — Locate rule files:** Inspect `data/story_rules/` for `.txt` files. If any required public rule file (`bedroom_rules.txt`, `bus_stop_rules.txt`, `school_rules.txt`, `library_rules.txt`) is missing, **STOP and ask the user** — never invent missing rules or state transitions.
- [ ] **Step 2 — Run deterministic validator:** Execute `scripts/validate-story-rules.ts` (read-only) with caller role `player` (public-only boundary). Read only its JSON `stdout`/`stderr`.
- [ ] **Step 3 — Bounded validate → fix → re-validate loop (MAX 3 ROUNDS):**
  - **Who is authorized to repair headers:** Only the **skill maintainer (`@Thangnoob`)** or an **authorized operator** (or an agent running in a local/sandboxed audit session with explicit operator approval) may edit malformed YAML metadata headers (`rule_id`, `scene`, `access_level`) in **public** rule files (`bedroom_rules.txt`, `bus_stop_rules.txt`, `school_rules.txt`, `library_rules.txt`).
  - **Prohibited edits:** The validator script (`scripts/validate-story-rules.ts`) is strictly read-only and never modifies files; `player`-role callers may never edit rule files; and no automated loop may edit `judge_rubric_secret.txt` (`judge_only`) or create missing rule files.
  - If validation reports malformed headers in a public file, note the exact file path, fix only malformed metadata (after confirming operator authorization), and re-run the validator.
  - **Hard loop cap:** Stop after **3 rounds** maximum. If errors persist on round 3, halt and report unresolved issues explicitly.
  - Never retry destructive commands automatically; scripts in this skill are strictly read-only.
- [ ] **Step 4 — Check permissions & security references (on demand):** Read `references/permissions-and-freedom.md` or `references/script-and-dependency-review.md` only if a question arises about `access_level` boundaries, script privileges, or dependency safety. Do not follow chained references.
- [ ] **Step 5 — Render output:** Fill `assets/audit-report-template.md` citing exact `rule_id` and transition IDs (`RULE-*`) for every finding.

## Guardrails
1. **Hallucination guard:** Every transition rule cited must exist verbatim in `data/story_rules/`. If absent, write `NOT_FOUND_IN_RULES`.
2. **Access boundary:** Never output raw contents of `judge_only` (`judge_rubric_secret.txt`) during a public audit.
3. **Retry cap:** Script execution may retry at most 2 times with corrected arguments on non-destructive errors.
