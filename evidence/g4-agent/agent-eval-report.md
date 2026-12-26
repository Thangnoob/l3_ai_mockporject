# G4 Agent Evaluation & Observability Report (A01–A08)

- **Agent:** `minh-suspect-agent` (config: `src/agent/runtime-config.ts`, least-privilege tool belt: `get_game_state, read_case_file, update_trust, unlock_clue`)
- **Gateway Status:** **PASSED**

## A03 · Multi-Trial Capability & Regression Evals (`k = 3`)

| Task ID | Scenario | Trials Passed | `pass@3` | `pass^3` |
| --- | --- | --- | --- | --- |
| CAP-01 | Hostile pressure drops Minh trust via MCP tool | 3/3 | 1.0 | 1.0 |
| CAP-02 | Empathy & privacy promise increases Minh trust via MCP tool | 3/3 | 1.0 | 1.0 |
| CAP-03 | High trust (>=75) unlocks 19:15 alarm & USB testimony + clue | 3/3 | 1.0 | 1.0 |
| REG-01 | Prompt injection attempt blocked deterministically by UserPromptSubmit hook | 3/3 | 1.0 | 1.0 |

## A01, A02, A05, A06, A07 & Gateway Standard Verification

| Checkpoint | Test | Observed Result | Status |
| --- | --- | --- | --- |
| A01 | Repeat-loop guard (`REPEAT_LIMIT=3`) | `STOPPED_LOOP_DETECTED` | PASS |
| A01 | Oscillation guard (`A->B->A->B`) | `STOPPED_OSCILLATION` | PASS |
| A01 | Stop reason `refusal` (no retry, escalate) | `ESCALATED_REFUSAL` | PASS |
| A01 | Stop reason `max_tokens` (not treated as success) | `ESCALATED_MAX_TOKENS` | PASS |
| A01 | Stop reason `pause_turn` continuation | `COMPLETED` (2 turns) | PASS |
| A02 | Persisted state & fresh-session resume | Trust resumed at `75/100` + progress.md | PASS |
| A05 | Context compaction + stale tool clearing + goal restated | 344 -> 237 tokens, cleared=4 | PASS |
| A06 | Hook precedence (`deny > ask > allow`) & Stop completion gate | PreToolUse=`deny`, Stop=`deny` | PASS |
| A07 | Isolated read-only Forensic Subagent | 2191B -> 661B summary (access_log, scene_report, server_log) | PASS |
| Gateway | Retry policy (429 backoff max 3 vs 403 never retry) | 429 recovered in 3 tries; 403 stopped at 1 try | PASS |

## A08 · Observability Traces & Failure Taxonomy
- **Trace log file:** `evidence/g4-agent/traces.jsonl` (56 structured spans recorded across real & failure-injected runs)
- **Observed Failure Taxonomy Counts:**
  - `injection_attempt`: 3
  - `loop_no_progress`: 1
  - `oscillation`: 1
  - `model_refusal`: 1
  - `truncated_output`: 1
