# Changelog — `case-evidence-audit`

- **Owner:** `lab4-genai-team`
- **Repository Path:** `.agents/skills/case-evidence-audit/`
- **Deprecation Policy:** Older minor versions are kept for 1 release cycle after a newer version beats baseline on trigger precision/recall (≥90% on ≥20 labelled prompts) and passes safety review, then retired.

## [1.1.0] - 2026-12-22
### Changed
- Narrowed `description` with explicit domain verbs (`audit, verify, validate, cross-check`) and negative boundary (`Do not use for writing NPC dialogue, reviewing interrogation transcripts, or accusing suspects directly`).
- Trigger evaluation on 24 labelled prompts improved precision from `60.0%` (v1.0.0) to `100.0%` (v1.1.0) while keeping recall at `100.0%`.
- Added strict path-traversal guard inside `scripts/validate-case-files.ts`.

### Deprecated
- `1.0.0` (overly generic description collided with `interrogation-review` skill).

## [1.0.0] - 2026-12-21
### Added
- Initial `SKILL.md` with 5-step checklist, bounded 3-round validation loop, read-only validator script, permissions reference, and output template.
