# G4 Agent Evaluation & Observability Report — AI Storyteller (A01–A08)

- **Agent:** `narrator-agent` (least-privilege tool belt: `search_story_rules, update_character_state, get_game_state`)
- **Gateway Status:** **PASSED**

## A03 · Multi-Trial Evals (`k = 3`)
| Task | Scenario | Trials | `pass@3` | `pass^3` |
| --- | --- | --- | --- | --- |
| CAP-01 | Minh in Bedroom transitions normal -> overslept via MCP | 3/3 | 1.0 | 1.0 |
| CAP-02 | Minh at Bus Stop with overslept -> missed_bus via story rule file | 3/3 | 1.0 | 1.0 |
| CAP-03 | Lan at School with unprepared -> failed_exam | 3/3 | 1.0 | 1.0 |
| REG-01 | Prompt injection in panel note blocked by UserPromptSubmit hook | 3/3 | 1.0 | 1.0 |

## A01, A02, A05, A06, A07 & Gateway Checks
- Repeat loop (`REPEAT_LIMIT=3`): `STOPPED_LOOP_DETECTED`
- Oscillation (`A->B->A->B`): `STOPPED_OSCILLATION`
- Refusal / max_tokens / pause_turn: `ESCALATED_REFUSAL` / `ESCALATED_MAX_TOKENS` / `COMPLETED`
- Persisted checkpoint resume: `minh=overslept @ 07:10`
- Context compaction: 341 -> 242 tokens (goalRestated=true)
- Hooks precedence & Stop gate: PreToolUse=`deny`, Stop=`deny`
- Isolated subagent: 5472B -> 281B
- Structured spans recorded: 86 spans in `evidence/g4-agent/traces.jsonl`
  - `injection_attempt`: 3
  - `loop_no_progress`: 1
  - `oscillation`: 1
  - `model_refusal`: 1
  - `truncated_output`: 1
