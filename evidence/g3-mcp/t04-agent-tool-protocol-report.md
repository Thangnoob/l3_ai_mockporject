# AG 03 · AG 04 · PE 11 · Parallel `tool_result`, Tool Shaping & Strict `tool_choice` Report

> **Single-link Evidence Hub (#5, #6, #7):** Kiểm chứng đầy đủ 3 tiêu chuẩn giao thức tool calling nâng cao: (1) gom mọi `tool_result` song song khớp `tool_call_id` trong 1 message kế tiếp + `is_error` có thể sửa (`AG 03`), (2) định hình tool cho agent với `idempotency_key` bắt buộc trên **mọi write tool** & pagination/truncation (`AG 04`, `PE 11`), và (3) `tool_choice: "auto" | "none"` kèm `strict: true` cho các model từ chối forced tool choice như **Claude Opus 5.5 / Sonnet 5.5** (`PE 11`).

- **Live Model:** `gemini` / `gemini-3.5-flash-lite` (`2026-12-31T15:58:02.418Z`)
- **Mã nguồn liên quan:** [`src/agent/narrator-agent.ts`](../../src/agent/narrator-agent.ts) · [`src/agent/context-manager.ts`](../../src/agent/context-manager.ts) · [`src/mcp/tool-schemas.ts`](../../src/mcp/tool-schemas.ts) · [`src/mcp/server.ts`](../../src/mcp/server.ts) · [`src/mcp/tool-choice-policy.ts`](../../src/mcp/tool-choice-policy.ts) · [`src/llm/client.ts`](../../src/llm/client.ts)

## 1. AG 03 — Parallel `tool_result` Trong 1 Message Kế Tiếp, Khớp `tool_call_id` & `is_error`
- **Kết quả kiểm chứng:** **PASS**
- Trong 1 lượt (`turn=1`), agent phát ra 2 tool call song song (`call_par_01_rules` hợp lệ + `call_par_02_denied` ngoài tool belt). Runtime thực thi đồng thời bằng `Promise.all` và trả **cả 2 `ToolResultBlock` trong đúng 1 message `role: "tool_result"` kế tiếp** với `tool_call_id` khớp 1:1:
```json
[
  {
    "type": "tool_result",
    "tool_call_id": "call_par_01_rules",
    "tool_name": "search_story_rules",
    "is_error": false,
    "content": "{\"ok\":true,\"scene\":\"bedroom\",\"character\":\"minh\",\"current_state\":\"normal\",\"total_snippets\":6,\"offset\":0,\"limit\":2,\"has_more\":true,\"truncated\":true,\"docs\":[{\"rule_id\":\"bedroom_rules\",\"scene\":\"bedroom\",\"access_level\":\"public\",\"content\":\"---\\nrule_id: bedroom_rules\\nscene: bedroom\\naccess_level: public\\nupdated_at: 2026-12-27\\n---\\n# LUẬT BỐI CẢNH: PHÒNG NGỦ (BEDROOM)\\n\\n- **RULE-BED-01 (`character=minh`, `current_state=normal`):**\\n  - Khi Minh ở trong Phòng ngủ vào buổi sáng, chuông báo thức reo inh ỏi nhưng Minh tắt đi và trùm chăn ngủ nướng quá giờ.\\n  - Chuyển trạng thái: `normal` -> `overslept` | Thời gian mới: `07:10` | Emoji: `⏰😴`\\n- **RULE-BED-02 (`character=minh`, `current_state=arrived_on_time` hoặc `late_for_school`):**\\n  - Minh đã ở trường rồi lại quay về phòng ngủ là nghịch lý thời gian trong buổi sáng đi học.\\n  - Chuyển trạng thái: giữ `confused_timeline` | Thời gian mới: `07:50` | Emoji: `🌀🛏️`\\n- **RULE-BED-03 (`character=lan`, `current_state=normal`):**\\n  - Đêm trước kỳ thi, Lan ở Phòng ngủ nhưng mải mê chơi game xuyên đêm thay vì ôn bài.\\n  - Chuyển trạng thái: `normal` -> `unprepared` | Thời gian mới: `02:15` | Emoji: `🎮🌙`\\n- **RULE-BED-04 (`character=lan`, `current_state=studied`):**\\n  - Lan đã ôn bài kỹ rồi đi ngủ sớm giữ sức khỏe cho kỳ thi.\\n  - Chuyển trạng thái: giữ `studied` | Thời gian mới: `06:45` | Emoji: `😌💤`\"}],\"matched_snippets\":[\"[bedroom_rules] - **RULE-BED-01 (`character=minh`, `current_state=normal`):**\",\"[bedroom_rules] - Chuyển trạng thái: `normal` -> `overslept` | Thời gian mới: `07:10` | Emoji: `⏰😴`\"]}"
  },
  {
    "type": "tool_result",
    "tool_call_id": "call_par_02_denied",
    "tool_name": "delete_story_rule",
    "is_error": true,
    "content": "{\"is_error\":true,\"error\":\"Tool \\\"delete_story_rule\\\" is not in allowed tool belt (search_story_rules, update_character_state, get_game_state). Pick one of the allowed tools.\"}"
  }
]
```

## 2. AG 04 & PE 11 — Tool Shaping: Idempotency Key Trên Mọi Write Tool + Pagination/Truncation
- **Danh sách write tools bắt buộc `idempotency_key`:** `update_character_state`, `submit_level_result`, `reset_level`
- **Từ chối thiếu `idempotency_key` trên cả 3 write tools (`update_character_state`, `submit_level_result`, `reset_level`):** **PASS (3/3 REJECTED)**
- **Chống ghi trùng bằng `idempotency_key` trên live MCP Server:** `update_character_state=true`, `reset_level=true`
- **Pagination & Truncation trên `search_story_rules` (`limit=2, offset=0, max_chars=220`):** **PASS**
```json
{
  "total_snippets": 6,
  "offset": 0,
  "limit": 2,
  "has_more": true,
  "truncated": true,
  "matched_snippets": [
    "[bedroom_rules] - **RULE-BED-01 (`character=minh`, `current_state=normal`):**",
    "[bedroom_rules] - Chuyển trạng thái: `normal` -> `overslept` | Thời gian mới: `07:10` | Emoji: `⏰😴`"
  ]
}
```
- **Pagination & Truncation trên `get_game_state` (`panel_limit=1, audit_limit=2`):** **PASS**
```json
{
  "total_panels": 2,
  "returned_panels": 1,
  "total_audit_entries": 7,
  "returned_audit_entries": 2,
  "truncated": true
}
```

## 3. PE 11 (Claude docs) — Strict Tool Use Với `tool_choice: "auto"` / `"none"`
- **Kiểm chứng policy tự hạ forced tool choice trên model từ chối forced tool choice:** **PASS**

| Model | Requested `tool_choice` | `strict` | Effective `tool_choice` | Downgraded? | Lý do |
| --- | --- | --- | --- | --- | --- |
| `claude-opus-5.5` | `any` (forced) | `true` | `{ "type": "auto" }` | **Yes** | Model "claude-opus-5.5" rejects forced tool_choice with strict/thinking tool use; enforced safe tool_choice="auto". |
| `claude-sonnet-5.5` | `{ type: "tool", name: "search_story_rules" }` | `true` | `{ "type": "auto" }` | **Yes** | Model "claude-sonnet-5.5" rejects forced tool_choice with strict/thinking tool use; enforced safe tool_choice="auto". |
| `claude-sonnet-5.5` | `none` | `true` | `{ "type": "none" }` | No | Using tool_choice="none" (tools disabled for this turn). |

- **Kiểm chứng gọi Live Gemini Native Function Calling với `toolConfig.functionCallingConfig.mode = "AUTO"`:** **PASS** (`responseId=wHs2a7OhDvLM1e8PlJ3e8A0`, `latency=4648ms`)
```json
[
  {
    "id": "call_wHs2a7Oh_1",
    "name": "search_story_rules",
    "args": {
      "scene": "bedroom",
      "current_state": "normal",
      "character": "minh",
      "caller_role": "narrator"
    }
  }
]
```
