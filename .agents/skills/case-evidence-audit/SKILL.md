---
name: case-evidence-audit
description: Audits and validates Lab 4 case evidence files (scene_report.txt, access_log.txt, server_log.txt) for metadata integrity, timeline consistency, and access_level boundaries. Use when asked to audit, verify, validate, cross-check, or inspect case files, evidence logs, or public clue consistency. Do not use for writing NPC dialogue, reviewing interrogation transcripts, or accusing suspects directly.
license: MIT
compatibility: node>=22
metadata:
  owner: lab4-genai-team
  version: 1.1.0
  status: active
  deprecated_versions: "1.0.0"
allowed-tools: read_file run_script
---
# Case Evidence Audit Workflow

Use this procedure to verify case evidence files in `data/case_files/` before they are exposed to players or indexed into RAG.

## Workflow Checklist (copy and tick off)
- [ ] **Step 1 — Locate files:** Inspect `data/case_files/` for `.txt` files. If any required public file (`scene_report.txt`, `access_log.txt`, `server_log.txt`) is missing, **STOP and ask the user** — never invent timestamps, logs, or clues.
- [ ] **Step 2 — Run deterministic validator:** Execute `scripts/validate-case-files.ts` (read-only) with caller role `player` (public-only boundary). Read only its JSON `stdout`/`stderr`.
- [ ] **Step 3 — Bounded validate → fix → re-validate loop (MAX 3 ROUNDS):**
  - If validation reports schema/metadata issues, note the exact file path and line, fix only malformed headers, and re-run the validator.
  - **Hard loop cap:** Stop after **3 rounds** maximum. If errors persist on round 3, halt and report unresolved issues explicitly to the user.
  - Never retry destructive commands automatically; scripts in this skill are strictly read-only.
- [ ] **Step 4 — Check permissions reference (on demand):** Read `references/permissions-and-freedom.md` only if a question arises about `access_level` boundaries or script privileges. Do not follow chained references.
- [ ] **Step 5 — Render output:** Fill `assets/audit-report-template.md` citing exact `file_id` and timestamp for every finding.

## Guardrails
1. **Hallucination guard:** Every timeline fact must quote an existing file in `data/case_files/`. If a detail is absent, write `NOT_FOUND_IN_EVIDENCE`.
2. **Access boundary:** Never output raw contents of `suspect_only` (`minh_secret.txt`) or `witness_only` (`lan_secret.txt`) during a public audit.
3. **Retry cap:** Script execution may retry at most 2 times with corrected arguments on non-destructive errors.
