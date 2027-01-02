# AI Storyteller — Judge & MCP API Review Findings

- **Reviewed Modules:**
  - `src/mcp/tool-schemas.ts` (`SubmitLevelResultInputSchema`, `TOOL_CATALOG`)
  - `src/schemas/story-output.ts` (`JudgeOutputSchema`)
  - `src/mcp/permissions.ts` (`evaluateToolPermission`)
  - `src/agent/judge-agent.ts` (`runJudgeAgent`, `containsRubricSecretLeak`)

## 1. Security Review Findings (`api-security-reviewer`)

| ID | Severity | Finding | Evidence Citation |
| --- | --- | --- | --- |
| SEC-01 | High | `judge_rubric_secret.txt` (`access_level: judge_only`) must remain strictly inaccessible to `player` and `narrator` actors and never be echoed in `submit_level_result.feedback`. | `src/mcp/permissions.ts` (`POLICY-DENY-JUDGE-RUBRIC`, `POLICY-DENY-NARRATOR-JUDGE`) and `data/story_rules/judge_rubric_secret.txt` |
| SEC-02 | Medium | Exposing raw internal rubric conditions or `required_causal_states` verbatim in API responses turns the Judge endpoint into an answer-key oracle, weakening puzzle integrity. | `prompts/judge-agent.v1.0.md` (`positive_rules #3`) |
| SEC-03 | Low | Write idempotency is properly enforced via required `idempotency_key` (`4..64` chars) on `submit_level_result`. | `src/mcp/tool-schemas.ts` (`SubmitLevelResultInputSchema`) |

### Security Reviewer API Proposal (`PROP-SEC-API`)
- **Topic:** `api_contract:judge_verdict_response`
- **Position:** Minimal-surface response returning ONLY `{ passed, score, error_code }` with opaque failure codes (e.g., `ERR_CAUSAL_MISMATCH`) and omitting `logic_issues`, `causal_chain`, and free-text hints to eliminate any chance of rubric disclosure.

## 2. UX & Explainability Review Findings (`api-ux-reviewer`)

| ID | Severity | Finding | Evidence Citation |
| --- | --- | --- | --- |
| UX-01 | High | Returning only an opaque error code prevents players from understanding why `school -> bedroom -> bus_stop` failed (`confused_timeline`) or why visiting `library` caused Lan to pass the exam instead of failing. | `data/levels.json` (`presets` for `level_1_minh_late` and `level_2_lan_low_grade`) |
| UX-02 | Medium | Players need panel-level state progression (`causal_chain`) and concise Vietnamese `logic_issues` to iterate on comic panel order without blind guessing. | `src/schemas/story-output.ts` (`JudgeOutputSchema`) |

### UX Reviewer API Proposal (`PROP-UX-API`)
- **Topic:** `api_contract:judge_verdict_response`
- **Position:** Full diagnostic response returning `{ passed, score, feedback, logic_issues, causal_chain, matched_rubric_rules, raw_rubric_excerpt }` so the UI can show both causal flow and exact rubric lines for each failed level.

## 3. Identified Semantic Conflict & Reconciliation Target

The two review proposals create a clear **Semantic Conflict** (`api_contract:judge_verdict_response`):
- `PROP-SEC-API` guarantees zero rubric leakage but fails player usability on causal debugging.
- `PROP-UX-API` maximizes explainability but violates `prompts/judge-agent.v1.0.md` rule #3 and `access_level: judge_only` by exposing `raw_rubric_excerpt` and `matched_rubric_rules`.

### Recommended Reconciled Contract (Verified by Integration Owner in `M03`)
- Keep `JudgeOutputSchema` (`{ passed, score, feedback, logic_issues, causal_chain }`) as the canonical safe middle ground.
- **Strictly reject** `raw_rubric_excerpt` and `matched_rubric_rules` via Zod `.strict()` + `containsRubricSecretLeak()` post-check.
- **Retain** sanitized Vietnamese `feedback`, `logic_issues`, and `causal_chain` so players receive actionable causal debugging hints with `0` secret rubric leakage.
