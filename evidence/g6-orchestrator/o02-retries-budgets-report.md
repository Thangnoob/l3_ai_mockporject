# O02 · Retries, 5D Budgets, Circuit Breaker & Failure-Injection Logs

> **Single-Link Evidence Hub (O02):** Chứa link code xử lý retry/backoff/circuit breaker/ngân sách 5 chiều (`src/orchestrator/budget-and-resilience.ts`) và log thực tế khi tiêm lỗi tool tạm thời (`429/503/TIMEOUT`), lỗi vĩnh viễn (`403`), lặp ghi không idempotent, circuit breaker 3 trạng thái, suy giảm duyên dáng và cạn ngân sách trả `best-so-far`.

- **Code xử lý Retry & Budget:** [`src/orchestrator/budget-and-resilience.ts`](../../src/orchestrator/budget-and-resilience.ts) · [`src/gateway/retry-policy.ts`](../../src/gateway/retry-policy.ts)
- **Thời điểm xác thực:** `2027-01-02T09:49:36.040Z`

## 1. Bảng Kết Quả Tiêm Lỗi (Failure-Injection Matrix)

| Test ID | Kịch bản lỗi tiêm vào | Hành vi thực tế | Kết quả |
| --- | --- | --- | --- |
| FI-01 | Lỗi tạm thời `429 (retry-after=20ms)` → `503` → thành công lượt 3 + gọi lặp cùng `idempotency_key` | attempts=`3`, `actualWrites=1` (replay: `idempotent_replay`, 0 ghi trùng) | **PASS** |
| FI-02 | Lỗi vĩnh viễn `403 POLICY_DENY` | errorClass=`permanent_security`, attempts=`1` (0 retry, dừng & escalate ngay) | **PASS** |
| FI-03 | Thao tác ghi thiếu `idempotency_key` | errorClass=`non_idempotent_side_effect`, sideEffectCount=`0` | **PASS** |
| FI-04 | Circuit Breaker 3 trạng thái (`TIMEOUT` lặp lại → cooldown → probe) | Transitions: `closed->open` → `open->half_open` → `half_open->closed` · shortCircuit=`true` · recovered=`true` | **PASS** |
| FI-05 | Suy giảm duyên dáng khi `pacing-clarity-worker` lỗi `503` trong `StoryOrchestrator` | status=`DEGRADED_WITH_FALLBACK`, confidence=`medium`, verdict.passed=`true` | **PASS** |
| FI-06 | Cạn ngân sách 5 chiều (`maxSteps=3, maxTokens=900`) | status=`PARTIAL_BUDGET_EXHAUSTED`, exhaustedDimension=`tokens`, panelsSaved=`1`, confidence=`low` | **PASS** |

## 2. Log Chi Tiết Khi Tool Gặp Lỗi (FI-01, FI-02 & FI-04)

```json
{
  "transient_429_503_and_idempotent_replay": [
    {
      "attempt": 1,
      "status": "retryable_error",
      "errorClass": "transient_platform",
      "backoffMs": 20,
      "detail": "Transient error (429: HTTP 429 Too Many Requests) [retry-after=20ms]; circuit=closed; waiting 20ms."
    },
    {
      "attempt": 2,
      "status": "retryable_error",
      "errorClass": "transient_platform",
      "backoffMs": 24,
      "detail": "Transient error (503: HTTP 503 Service Unavailable); circuit=closed; waiting 24ms."
    },
    {
      "attempt": 3,
      "status": "ok",
      "detail": "mcp:update_character_state succeeded on attempt 3 (idempotency_key=o02-idem-panel-1)."
    },
    {
      "attempt": 0,
      "status": "idempotent_replay",
      "detail": "Replayed cached result for idempotency_key=o02-idem-panel-1 (0 duplicate side effects)."
    }
  ],
  "permanent_403_no_retry": [
    {
      "attempt": 1,
      "status": "permanent_error",
      "errorClass": "permanent_security",
      "detail": "Permanent error (403: HTTP 403 POLICY_DENY: narrator cannot read judge_only rubric) -> stop_log_escalate_human (0 retries)."
    }
  ],
  "circuit_breaker_transitions": [
    {
      "timestamp": "2027-01-02T09:51:20.498Z",
      "toolName": "tool:story_rule_search",
      "from": "closed",
      "to": "open",
      "reason": "Reached failureThreshold=2 (ETIMEDOUT); opening circuit."
    },
    {
      "timestamp": "2027-01-02T09:51:20.545Z",
      "toolName": "tool:story_rule_search",
      "from": "open",
      "to": "half_open",
      "reason": "Cooldown 30ms elapsed; allowing probe call."
    },
    {
      "timestamp": "2027-01-02T09:51:20.545Z",
      "toolName": "tool:story_rule_search",
      "from": "half_open",
      "to": "closed",
      "reason": "Probe call succeeded; closing circuit."
    }
  ],
  "circuit_open_short_circuit": [
    {
      "attempt": 0,
      "status": "circuit_open",
      "detail": "Circuit breaker OPEN for \"tool:story_rule_search\"; routing directly to graceful fallback."
    }
  ],
  "budget_exhausted_best_so_far": {
    "status": "PARTIAL_BUDGET_EXHAUSTED",
    "exhaustedDimension": "tokens",
    "confidence": "low",
    "panelsSimulatedBeforeStop": 1,
    "budgetSnapshot": {
      "tokensUsed": 2264,
      "costUsd": 0.001132,
      "elapsedMs": 3378,
      "stepsUsed": 3,
      "maxObservedFanOut": 3,
      "retriesUsed": 0,
      "limits": {
        "maxTokens": 900,
        "maxCostUsd": 0.05,
        "maxTimeMs": 90000,
        "maxSteps": 3,
        "maxFanOut": 4,
        "maxRunRetries": 3
      },
      "exhaustedDimension": "tokens"
    }
  }
}
```
