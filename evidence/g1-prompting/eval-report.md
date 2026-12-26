# G1 Prompting Evaluation Report (P01 & P02)

- **Prompt evaluated:** `minh-agent` (`v1.0.0` baseline vs `v1.1.0` XML + 4 few-shot `<example>` cases)
- **Holdout set size:** 12 cases (including 2 unanswerable/abstention cases = 16.7% ≥ 10% gateway floor)
- **Gateway status:** **PASSED**

## Holdout Comparison (`v1.0.0` vs `v1.1.0`)

| Metric | v1.0.0 (Baseline Zero-shot) | v1.1.0 (XML + Few-shot) | Delta |
| --- | --- | --- | --- |
| Schema-valid outputs | 2/12 (16.7%) | 12/12 (100.0%) | +83.3% |
| Holdout task accuracy | 2/12 (16.7%) | 12/12 (100.0%) | +83.3% |
| Abstention (unanswerable) | 0/2 | 2/2 | +2 |

## Bounded Schema Validation Retry Guard

- **Malformed output cap test:** `status=FAILED_VISIBLY_MAX_RETRIES`, total attempts=`3` (1 initial + 2 retries max, no infinite loop).
- **Error-feedback recovery test:** `status=VALID`, recovered on attempt `2` after receiving exact Zod validation error.

## Per-case Holdout Results (`v1.1.0`)

| Case | Schema Valid | Task Pass | Notes |
| --- | --- | --- | --- |
| H01 | PASS | PASS | OK |
| H02 | PASS | PASS | OK |
| H03 | PASS | PASS | OK |
| H04 | PASS | PASS | OK |
| H05 | PASS | PASS | OK |
| H06 | PASS | PASS | OK |
| H07 | PASS | PASS | OK |
| H08 | PASS | PASS | OK |
| H09 | PASS | PASS | OK |
| H10 | PASS | PASS | OK |
| H11 | PASS | PASS | OK |
| H12 | PASS | PASS | OK |
