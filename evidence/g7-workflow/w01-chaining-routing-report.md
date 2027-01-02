# W01 · Prompt Chaining, Mid-Step Fail-Fast Gate & Safe Fallback Routing

> **Single-Link Evidence Hub (W01):** Chứa link workflow chuỗi định sẵn (`src/workflow/story-workflow.ts`), log một lần **dừng ngay ở bước giữa** (`STOPPED_AT_MID_GATE`) khi output trung gian sai schema, log nhánh dự phòng cho trường hợp không chắc (`ROUTED_TO_SAFE_FALLBACK`), và log chuyển poison item sang Dead-Letter Queue (`SENT_TO_DLQ`).

- **Code workflow:** [`src/workflow/story-workflow.ts`](../../src/workflow/story-workflow.ts)
- **Live Model:** `gemini` / `gemini-3.5-flash-lite` · **Thời điểm xác thực:** `2027-01-02T10:01:25.873Z`

## 1. Bảng Tổng Hợp 4 Kịch Bản Chạy Workflow (`W01`)

| Case | Kịch bản | Final Stage | Stopped Early | Stages Skipped | Kết quả |
| --- | --- | --- | --- | --- | --- |
| W01-A | Chuỗi hợp lệ 3 khung Màn 1 (prefix cache hits=`2`, tokens=`6994`) | `COMPLETED` | `false` | 0 | **PASS** |
| W01-B | **Output trung gian sai schema ở Khung #1** (`time_status="7h10"`, `next_state="teleport_moon"`) | `STOPPED_AT_MID_GATE` | `true` | `STAGE_3_PANEL_2, STAGE_3_PANEL_3, STAGE_5_JUDGING` | **PASS** |
| W01-C | **Router nhánh dự phòng** khi bối cảnh lạ `mars_base` (confidence=`0.42 < 0.75`) | `ROUTED_TO_SAFE_FALLBACK` | `true` | `STAGE_3_CHAINED_SIMULATION, STAGE_4_INTERMEDIATE_SCHEMA_GATE, STAGE_5_JUDGING` | **PASS** |
| W01-D | Poison item vượt quá 3 retry ở stage mô phỏng → Dead-Letter Queue | `SENT_TO_DLQ` | `true` | `STAGE_4_INTERMEDIATE_SCHEMA_GATE, STAGE_5_JUDGING` | **PASS** |

## 2. Log Chi Tiết Một Lần Dừng Đúng Ở Bước Giữa (`W01-B: STOPPED_AT_MID_GATE`) & Nhánh Dự Phòng (`W01-C`)

```json
{
  "mid_step_fail_fast_log": {
    "runId": "wf_e36a4efc6c",
    "finalStage": "STOPPED_AT_MID_GATE",
    "failedAtStage": "STAGE_4_INTERMEDIATE_SCHEMA_GATE",
    "stagesSkipped": [
      "STAGE_3_PANEL_2",
      "STAGE_3_PANEL_3",
      "STAGE_5_JUDGING"
    ],
    "stageLogs": [
      {
        "stage": "STAGE_1_INPUT_GATE",
        "status": "PASS",
        "detail": "Validated 3 panel slot(s) for level=\"level_1_minh_late\".",
        "latencyMs": 1
      },
      {
        "stage": "STAGE_2_INTENT_ROUTING",
        "status": "PASS",
        "detail": "Known level \"level_1_minh_late\" and 3 valid scene(s) (confidence=0.95 >= 0.75).",
        "latencyMs": 1
      },
      {
        "stage": "STAGE_3_CHAINED_SIMULATION",
        "status": "PASS",
        "detail": "Simulated panel #1 (bedroom/minh) [tokens=120].",
        "latencyMs": 1,
        "prefixCacheKey": "narrator-v1.1.0:level=level_1_minh_late",
        "prefixCacheHit": false
      },
      {
        "stage": "STAGE_4_INTERMEDIATE_SCHEMA_GATE",
        "status": "FAIL_FAST",
        "detail": "Mid-step gate REJECTED malformed output at panel #1: narration: String must contain at least 1 character(s); next_state: Invalid enum value. Expected 'normal' | 'overslept' | 'missed_bus' | 'on_time' | 'late_for_school' | 'barely_on_time' | 'arrived_on_time' | 'unprepared' | 'studied' | 'failed_exam' | 'passed_exam' | 'drowsy' | 'confused_timeline', received 'teleport_moon'; time_status: Must be HH:MM. Stopped immediately without executing remaining panels or Judge.",
        "latencyMs": 1
      }
    ]
  },
  "uncertain_router_fallback_log": {
    "runId": "wf_6300426606",
    "finalStage": "ROUTED_TO_SAFE_FALLBACK",
    "routing": {
      "intent": "uncertain_or_unknown",
      "confidence": 0.42,
      "confidenceThreshold": 0.75,
      "selectedBranch": "safe_fallback_escalate",
      "reason": "Unknown scene(s) [mars_base] dropped confidence to 0.42 < 0.75; routed to safe fallback."
    },
    "stagesSkipped": [
      "STAGE_3_CHAINED_SIMULATION",
      "STAGE_4_INTERMEDIATE_SCHEMA_GATE",
      "STAGE_5_JUDGING"
    ]
  }
}
```
