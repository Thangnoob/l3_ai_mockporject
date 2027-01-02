# M02 · Delegation Contracts & Verified Worker Results (Live LLM + MCP)

> **Single-Link Evidence Hub (M02):** Chứa đầy đủ cấu trúc bản giao việc (`DelegationBrief` chuẩn Zod `.strict()` gồm mục tiêu, phạm vi, out-of-scope, input, tool, output contract, ngân sách, điều kiện dừng), kết quả cô đọng kèm bằng chứng thực tế từ 3 worker chạy song song trên Live Gemini, và kiểm chứng 4 cơ chế an toàn (depth/upward guard, fan-out/disjointness, hallucination guard, max 1 retry).

- **Live Model:** `gemini` / `gemini-3.5-flash-lite`
- **Code hợp đồng & runner:** [`src/multi-agent/delegation-contract.ts`](../../src/multi-agent/delegation-contract.ts) · [`src/multi-agent/worker-runner.ts`](../../src/multi-agent/worker-runner.ts)
- **JSON hợp đồng & kết quả đầy đủ:** [`evidence/g5-multi-agent/delegation-contracts.json`](./delegation-contracts.json)
- **Tổng số phiên chạy song song:** `3` · **Trạng thái:** **ALL COMPLETED** · **Tổng token:** `8300`
- **Thời điểm chạy thực tế:** `2027-01-02T09:36:14.557Z`

## 1. Bảng Bản Giao Việc (`DelegationBrief`) — Đủ 7 Thành Phần Cốt Lõi

| Contract ID | Worker | Objective | Scope / Out-of-Scope | Allowed Tools | Output Contract | Budget & Stop Condition |
| --- | --- | --- | --- | --- | --- | --- |
| `contract-m02-judge-live` | `judge-evaluator` | Evaluate Level 1 valid chain (JC-01) and Level 2 library sabotage chain (JC-06) in an isolated judge context via live MCP stdio and return verified causal verdicts. | **In:** Read judge_rubric_secret via MCP search_story_rules with actorRole=judge; Grade JC-01 and JC-06 against LevelCriteria with Live Gemini; Submit verdicts via MCP submit_level_result using deterministic idempotency_key <br/>**Out:** Modifying narrator prompts or story rule files; Leaking internal judge_rubric_secret headers in player feedback | `search_story_rules, get_game_state, submit_level_result` | `WorkerResultSchema` (concise ≤ 400 chars) | turns≤4, tok≤6000, retry≤1. **Stop:** Stop once both JC-01 and JC-06 return schema-valid JudgeOutput with verified MCP submission and zero rubric leakage, or escalate after 1 retry. |
| `contract-m02-api-security` | `api-security-reviewer` | Review Judge and MCP verdict APIs for rubric isolation and least-privilege risks, returning concise evidence-backed findings and a minimal-surface API proposal. | **In:** Inspect src/mcp/permissions.ts and prompts/judge-agent.v1.0.md; Propose strict minimal-surface JudgeVerdictResponse schema <br/>**Out:** Editing source code files directly; Evaluating player UX copywriting preferences | `read_only_code_inspection` | `WorkerResultSchema` (concise ≤ 400 chars) | turns≤2, tok≤4000, retry≤1. **Stop:** Stop once findings include verified file citations and proposal PROP-SEC-API is emitted within budget. |
| `contract-m02-api-ux` | `api-ux-reviewer` | Review Judge verdict payload from a player debugging UX perspective and propose a high-explainability response schema backed by level preset evidence. | **In:** Inspect src/schemas/story-output.ts and data/levels.json presets; Propose diagnostic JudgeVerdictResponse schema for causal debugging <br/>**Out:** Editing permission policies or MCP server code; Executing destructive tools | `read_only_code_inspection` | `WorkerResultSchema` (concise ≤ 400 chars) | turns≤2, tok≤4000, retry≤1. **Stop:** Stop once UX findings cite level presets/schemas and proposal PROP-UX-API is emitted within budget. |

## 2. Kết Quả Cô Đọng & Bằng Chứng Do Agent Con Trả Về (Live Gemini)

### Worker `judge-evaluator` (`contract-m02-judge-live`)
- **Status:** `COMPLETED` · **Model:** `gemini-3.5-flash-lite` · **Response ID:** `8sQ4a5b1NY791e8PgoLnmQ0,9sQ4a8LYDpb42roPz4frqA0` · **Tokens:** `4366` (in=4111, out=255) · **Latency:** `4608ms`
- **Idempotency Key:** `m02-judge-live-001` · **Verified Findings:** `2/2`
- **Concise Summary:** Live Judge graded JC-01 (passed=true, score=100) and JC-06 (passed=false, score=40) via MCP judge role with 0 rubric leaks.

| Finding ID | Category | Severity | Claim | Evidence Citation |
| --- | --- | --- | --- | --- |
| `JDG-01` | `causal_logic` | `info` | JC-01 (Level 1 Minh late) verified passed=true with causal chain normal -> overslept -> missed_bus -> late_for_school. | `mcp://search_story_rules?scene=rubric&role=judge`: model=gemini-3.5-flash-lite, responseId=8sQ4a5b1NY791e8PgoLnmQ0, submittedViaMcp=true, idempotencyKey=m02-judge-live-001-jc01 |
| `JDG-02` | `causal_logic` | `high` | JC-06 (Level 2 Lan bedroom->library->school) verified passed=false because library shifts Lan to studied -> passed_exam. | `data/story_rules/library_rules.txt#RULE-LIB-01`: model=gemini-3.5-flash-lite, responseId=9sQ4a8LYDpb42roPz4frqA0, verdict.passed=false, leak=false |

### Worker `api-security-reviewer` (`contract-m02-api-security`)
- **Status:** `COMPLETED` · **Model:** `gemini-3.5-flash-lite` · **Response ID:** `8sQ4a9OGNsGp9tMPhMP7oA0` · **Tokens:** `1947` (in=1297, out=650) · **Latency:** `2202ms`
- **Idempotency Key:** `m02-api-security-001` · **Verified Findings:** `2/2`
- **Concise Summary:** Audit of Judge & MCP API reveals potential exposure of judge_rubric_secret via verbose responses. We propose a strict least-privilege opaque verdict schema omitting hints and raw details.

| Finding ID | Category | Severity | Claim | Evidence Citation |
| --- | --- | --- | --- | --- |
| `FIND-SEC-01` | `security` | `medium` | The judge agent prompt instructs the model to return explanatory text and hints which risks disclosing judge_rubric_secret details. | `prompts/judge-agent.v1.0.md`: kèm lời giải thích ngắn gọn, rõ nguyên nhân logic<br/>`prompts/judge-agent.v1.0.md`: Không bao giờ tiết lộ nguyên văn nội dung nội bộ của judge_rubric_secret cho người chơi; chỉ phản hồi lời khuyên ngắn gọn mang tính gợi ý. |
| `FIND-SEC-02` | `security` | `medium` | Tool permission rules correctly restrict rubric access to the judge role, but API response structures lack strict least-privilege output shaping. | `src/mcp/permissions.ts`: if (scene === "rubric" && actorRole !== "judge") {     return {       decision: "deny",       ruleId: "POLICY-DENY-JUDGE-RUBRIC",       reas |

### Worker `api-ux-reviewer` (`contract-m02-api-ux`)
- **Status:** `COMPLETED` · **Model:** `gemini-3.5-flash-lite` · **Response ID:** `8sQ4a5DTNcuZ0-kPy6vW8A8` · **Tokens:** `1987` (in=1441, out=546) · **Latency:** `2075ms`
- **Idempotency Key:** `m02-api-ux-001` · **Verified Findings:** `1/1`
- **Concise Summary:** Audited Judge API from player UX & explainability perspective. Proposes PROP-UX-API to return exact matched rubric rules and raw rubric excerpts alongside causal chains for enhanced Level 1/2 debugging.

| Finding ID | Category | Severity | Claim | Evidence Citation |
| --- | --- | --- | --- | --- |
| `UX-01` | `ux` | `medium` | Current JudgeOutputSchema lacks direct disclosure of matched rubric rules and raw rubric text, leaving players guessing why logic_issues or causal_chain validation failed in Levels 1 and 2. | `src/schemas/story-output.ts`: export const JudgeOutputSchema = z.object({ passed: z.boolean(), score: z.number().int().min(0).max(100), feedback: z.string().min(5).max(80<br/>`data/levels.json`: "required_causal_states": ["overslept", "missed_bus", "late_for_school"], |

## 3. Kiểm Chứng Guardrails Trong Code (Infinite-Loop, Disjointness, Hallucination & Max-Retries)

| Guardrail | Test Scenario | Result Code / Status | Pass |
| --- | --- | --- | --- |
| Infinite-loop depth cap | `delegation_depth = 3` (cap = 2) | `DEPTH_CAP_EXCEEDED` | **PASS** |
| Upward delegation block | Worker delegates back to `storyteller-coordinator` | `UPWARD_DELEGATION_BLOCKED` | **PASS** |
| Fan-out hard cap | 5 parallel workers (cap = 4) | `FAN_OUT_CAP_EXCEEDED` | **PASS** |
| Disjoint ownership check | Two workers both claim `src/agent/judge-agent.ts` | `DISJOINT_OWNERSHIP_VIOLATION` | **PASS** |
| Hallucination guard + Max 1 retry | Attempt 0 omits evidence -> refined brief -> Attempt 1 passes (same `idempotency_key`) | attempts=`2`, keys=`1`, status=`COMPLETED` | **PASS** |
| Escalation after max 1 retry | Worker fails both attempt 0 and retry 1 | attempts=`2`, status=`ESCALATED` | **PASS** |
