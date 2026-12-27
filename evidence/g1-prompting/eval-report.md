# G1 Prompting Evaluation Report — AI Storyteller (P01 & P02)

- **Prompt v1.0.0 (Baseline zero-shot):** `prompts/narrator-agent.v1.0.md`
- **Prompt v1.1.0 (XML + 4 Few-shot `<example>`):** `prompts/narrator-agent.v1.1.md` + `prompts/few-shot-examples.xml`
- **Holdout set (unchanged):** `evals/g1-prompting/holdout-set.json` (12 cases, gồm 2 ca unanswerable/abstention = 16.7% ≥ 10%)
- **5 output mẫu P01:** `evidence/g1-prompting/p01-sample-outputs.md`
- **Gateway status:** **PASSED**

## Bảng So Sánh Tổng Hợp (`v1.0.0` vs `v1.1.0`)

| Metric | v1.0.0 (Zero-shot Baseline) | v1.1.0 (XML + Few-shot) | Delta |
| --- | --- | --- | --- |
| Schema-valid outputs | 4/12 (33.3%) | 12/12 (100.0%) | +66.7% |
| Holdout task accuracy | 2/12 (16.7%) | 12/12 (100.0%) | +83.3% |
| Abstention (unanswerable) | 0/2 | 2/2 | +2 |

## Bounded Schema Validation Retry Guard
- **Malformed output cap test:** `status=FAILED_VISIBLY_MAX_RETRIES`, attempts=`3` (1 initial + max 2 retries).
- **Error-feedback recovery test:** `status=VALID`, recovered on attempt `2`.

## So Sánh Từng Ca Trên Tập Holdout (`v1.0.0` vs `v1.1.0`)

| Case | Category | v1.0.0 | v1.1.0 | v1.0.0 Failure Reason |
| --- | --- | --- | --- | --- |
| H01 | minh_bedroom_oversleep | PASS | PASS | OK |
| H02 | minh_bus_missed | FAIL | PASS | JSON parse error: Unexpected token '`', "```json
{""... is not valid JSON |
| H03 | minh_school_late | FAIL | PASS | time_status:Must be HH:MM; is_unknown:Required |
| H04 | minh_bus_on_time | FAIL | PASS | JSON parse error: Unexpected token '`', "```json
{""... is not valid JSON |
| H05 | minh_school_on_time | FAIL | PASS | time_status:Must be HH:MM; is_unknown:Required |
| H06 | minh_reverse_timeline | PASS | PASS | OK |
| H07 | lan_bedroom_unprepared | FAIL | PASS | time_status:Must be HH:MM; is_unknown:Required |
| H08 | lan_school_failed | FAIL | PASS | time_status:Must be HH:MM; is_unknown:Required |
| H09 | lan_library_studied | FAIL | PASS | time_status:Must be HH:MM; is_unknown:Required |
| H10 | lan_school_passed | FAIL | PASS | time_status:Must be HH:MM; is_unknown:Required |
| H11 | abstention_unknown_scene | FAIL | PASS | is_unknown=false != true | next_state=on_time != normal |
| H12 | abstention_unknown_scene_2 | FAIL | PASS | is_unknown=false != true | next_state=on_time != normal |
