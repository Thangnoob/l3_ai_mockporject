# M03 · Result Reconciliation, Conflict Adjudication & Gateway Economics

> **Single-Link Evidence Hub (M03):** Trình bày 2 mâu thuẫn song song thực tế (**Semantic Conflict** giữa đề xuất API của `api-security-reviewer` vs `api-ux-reviewer`, và **Factual Disagreement** về kết quả Level 2 `bedroom -> library -> school`), quyết định cuối cùng do 1 Integration Owner duy nhất ký duyệt dựa trên test tự động & bằng chứng, danh sách tuyên bố thiếu bằng chứng bị bác bỏ, và bảng đo hiệu quả kinh tế so với Single-Agent Baseline.

- **Integration Owner (duy nhất):** **Duc Thang (`@Thangnoob`)** — Integration Owner
- **Code hòa giải:** [`src/multi-agent/reconciler.ts`](../../src/multi-agent/reconciler.ts) · [`docs/g5-api-review-findings.md`](../../docs/g5-api-review-findings.md)
- **Xung đột phát hiện / đã giải quyết qua test:** **2/2** (0 xung đột bị che mờ)
- **Tuyên bố thiếu bằng chứng bị bác bỏ (Hallucination Guard):** `1`
- **Bộ test chung sau tích hợp:** **PASSED (6/6)**
- **Structured traces:** [`evidence/g5-multi-agent/multi-agent-traces.jsonl`](./multi-agent-traces.jsonl)

## 1. Các Mâu Thuẫn Song Song & Quyết Định Cuối Kèm Bằng Chứng

### CONF-01 · `factual_disagreement` — Topic: `factual:level_2_library_sabotage_verdict`
- **Quan điểm A (`judge-evaluator`):** FAIL (passed=false): bedroom -> library -> school transitions Lan unprepared -> studied -> passed_exam, violating Level 2 target failed_exam.
  - *Bằng chứng A:* `data/story_rules/library_rules.txt#RULE-LIB-01`, `data/story_rules/school_rules.txt#RULE-SCH-04`, `live-judge:9sQ4a8LYDpb42roPz4frqA0`
- **Quan điểm B (`naive-panel-checker`):** PASS (passed=true): bedroom -> library -> school includes unprepared and ends at school, so Level 2 should pass.
  - *Bằng chứng B:* `heuristic:panel-presence-check`
- **Phương pháp xử lý:** `automated_test_and_evidence` · **Test thực thi:** `evaluateCausalRulesDeterministic(JC-06)` → **PASS**
- **Quyết định cuối (Signed by Duc Thang @Thangnoob):** Accept judge-evaluator verdict (passed=false, score=35) and reject naive-panel-checker claim.
- **Lý do (Rationale):** Executable causal verification proves RULE-LIB-01 transitions Lan unprepared -> studied in library, causing RULE-SCH-04 to yield passed_exam, which directly contradicts Level 2 goal target_final_state='failed_exam'.
- **Bằng chứng xác thực:**
  - evaluateCausalRulesDeterministic(JC-06).passed === false
  - causal_chain = normal -> unprepared -> studied -> passed_exam
  - data/story_rules/library_rules.txt#RULE-LIB-01 & school_rules.txt#RULE-SCH-04

### CONF-02 · `semantic_conflict` — Topic: `api_contract:judge_verdict_response`
- **Quan điểm A (`api-security-reviewer`):** Enforce a minimal opaque response schema for all Judge and MCP verdict outputs to eliminate risk of judge_rubric_secret disclosure or side-channel hints.
  - *Bằng chứng A:* `prompts/judge-agent.v1.0.md`, `src/mcp/permissions.ts`
- **Quan điểm B (`api-ux-reviewer`):** Advocate a verbose diagnostic response schema that exposes matched rubric rules and raw rubric excerpts to empower player causal debugging for Level 1 and Level 2 presets.
  - *Bằng chứng B:* `src/schemas/story-output.ts`, `data/levels.json`
- **Phương pháp xử lý:** `automated_test_and_evidence` · **Test thực thi:** `verify_judge_schema_security_and_ux_invariants` → **PASS**
- **Quyết định cuối (Signed by Duc Thang @Thangnoob):** Adopt canonical JudgeOutputSchema ({ passed, score, feedback, logic_issues, causal_chain }) with Zod .strict() rejecting raw_rubric_excerpt/matched_rubric_rules and runtime containsRubricSecretLeak() guard.
- **Lý do (Rationale):** Security Reviewer's opaque error_code failed player causal debugging UX; UX Reviewer's raw_rubric_excerpt violated access_level=judge_only and prompts/judge-agent.v1.0.md rule #3. The synthesized contract satisfies both automated invariants simultaneously.
- **Bằng chứng xác thực:**
  - Zod .strict() rejected raw_rubric_excerpt: true
  - Sanitized UX feedback & causal_chain present: true
  - containsRubricSecretLeak() === false: true
  - evals/g5-multi-agent/run-judge-tests.ts (6/6 passed, rubricIsolation=true)

## 2. Tuyên Bố Thiếu Bằng Chứng Bị Bác Bỏ (Integrator Hallucination Guard)

| Worker | Finding ID | Rejected Claim | Reason |
| --- | --- | --- | --- |
| `naive-panel-checker` | `HAL-01` | Lan always fails exams regardless of library visits (unverified assertion). | Rejected by Integration Owner: claim has 0 verified provenance citations. |

## 3. So Sánh Hiệu Quả: Multi-Agent Reconciled vs Single-Agent Baseline (Evaluation Gateway)

| Chỉ số | Single-Agent Baseline (Live Gemini) | Multi-Agent Reconciled (3 Workers + Judge MCP) | Chênh lệch |
| --- | --- | --- | --- |
| Độ chính xác phát hiện lỗi / tiêu chí (5 mục) | **2/5 (40%)** | **5/5 (100%)** | **+60%** |
| Tổng token Live LLM | `3089` (respId: `DsU4a4OXB4qerfcP9KDZmAU`) | `8300` | `2.69x` |
| Công sức review (số artifact / phiên) | 1 output gộp | 3 báo cáo cô đọng + 1 bảng hòa giải | Có cấu trúc & truy vết được |
| Kết quả bộ test chung | Không chạy test phân quyền / idempotency | **6/6 PASS** (`rubricIsolation=true`, `idempotency=true`) | **Đạt Gateway** |

- **Đánh giá Gateway:** **PASSED** — Reconciled multi-agent raised issue/verdict accuracy by +60% (40% -> 100%) at 2.69x token cost and 3 bounded review artifacts, catching security/causal defects missed by the single-agent baseline.
