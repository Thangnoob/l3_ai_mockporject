# Permissions Scope & Degree of Freedom (`case-evidence-audit`)

## Permission Scope (Least Privilege — S05)
| Capability | Allowed? | Scope / Constraint |
| --- | --- | --- |
| Read `data/case_files/*.txt` | YES (Allow) | Read-only; `callerRole="player"` exposes ONLY `access_level: public` content |
| Execute `scripts/validate-case-files.ts` | YES (Allow) | Deterministic local validator; path traversal outside `data/case_files/` is denied in code |
| Write / delete files | NO (Deny) | Skill cannot mutate or delete evidence files |
| Network / outbound HTTP | NO (Deny) | Zero external network access required |
| Read `suspect_only` / `witness_only` in public audit | NO (Deny) | Metadata counted for audit completeness, body strictly redacted |

## Degree of Freedom Design
| Task Step | Degree of Freedom | Rationale |
| --- | --- | --- |
| Running `scripts/validate-case-files.ts` | **Low** (exact script, no deviation) | Metadata & access-level validation is safety-critical; deterministic checks prevent hallucination |
| Filling `assets/audit-report-template.md` | **Medium** (fixed template + parameterized fields) | Ensures consistent audit sections across runs |
| Explaining timeline anomalies to investigator | **High** (concise prose guidance) | Requires judgement while quoting only verified `timeline_events` |
