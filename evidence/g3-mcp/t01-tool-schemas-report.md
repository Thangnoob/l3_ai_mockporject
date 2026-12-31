# T01 · Tool Schemas, Live Model Tool Calling & Error Recovery Log (`AI Storyteller`)

> **Single-link Evidence Hub (T01):** Chứa link code định nghĩa 6 tool schema Zod `.strict()` (bắt buộc `idempotency_key` trên mọi write tool + pagination/truncation trên read tool), kết quả **LLM thật chọn tool và tham số** trên bộ 10 ca có nhãn, kèm log thực tế **1 lần gọi đúng** và **1 lần trả `is_error: true` kèm lý do để model tự sửa lại thành công**.

- **Live Model:** `gemini` / `gemini-3.5-flash-lite`
- **Thời điểm chạy thực tế:** `2026-12-31T15:58:02.418Z`
- **Code định nghĩa Tool Schemas:** [`src/mcp/tool-schemas.ts`](../../src/mcp/tool-schemas.ts) (`TOOL_SCHEMAS`, `TOOL_CATALOG`, `validateToolCall`)
- **Bộ test có nhãn (10 ca):** [`evals/g3-mcp/tool-selection-dataset.json`](../../evals/g3-mcp/tool-selection-dataset.json) · [`evals/g3-mcp/run-mcp-eval.ts`](../../evals/g3-mcp/run-mcp-eval.ts)
- **Độ chính xác chọn tool (Live LLM):** **10/10 (100.0%)**
- **Độ chính xác tham số & Zod `.strict()`:** **10/10 (100.0%)** (Schema valid: 10/10)
- **Chặn input sai bằng Zod `.strict()`:** hallucinated tool (`teleport_minh_to_mars`), sai định dạng giờ (`invalid_clock`), thừa trường (`extra: 1`), thiếu `idempotency_key` trên 3/3 write tools → **ALL REJECTED**

## 1. Bảng Kết Quả Live LLM Chọn Tool & Tham Số (10 Ca Có Nhãn)

| ID | User Intent | Expected Tool | Live Model Proposed | Schema | Args | Response ID |
| --- | --- | --- | --- | --- | --- | --- |
| TS01 | Tra cứu luật bối cảnh cho Phòng ngủ khi Minh đang ở trạng thái no… | `search_story_rules` | `search_story_rules` | VALID | **PASS** (OK) | `i3s2a-ymNvfb2roP69TzoA4` |
| TS02 | Tìm luật Trạm xe buýt cho Minh khi đã ngủ quên (overslept). | `search_story_rules` | `search_story_rules` | VALID | **PASS** (OK) | `j3s2a87BNtnW9tMPlfvcgAk` |
| TS03 | Kiểm tra luật Trường học khi Lan chưa ôn bài (unprepared). | `search_story_rules` | `search_story_rules` | VALID | **PASS** (OK) | `kns2a8qNOsC30-kP9s60wAw` |
| TS04 | Cập nhật trạng thái của Minh thành overslept lúc 07:10 sau khung … | `update_character_state` | `update_character_state` | VALID | **PASS** (OK) | `lns2a5n-D6yRvr0PnJal0Aw` |
| TS05 | Cập nhật trạng thái của Minh thành missed_bus lúc 07:25 do lỡ xe … | `update_character_state` | `update_character_state` | VALID | **PASS** (OK) | `nXs2a9G-GJ2w0-kPserqiQk` |
| TS06 | Cập nhật trạng thái của Lan thành studied lúc 07:35 sau khi ôn bà… | `update_character_state` | `update_character_state` | VALID | **PASS** (OK) | `pHs2a9bNL9zQ0-kPgoLC6Qg` |
| TS07 | Nộp kết quả màn 1 đạt yêu cầu từ Judge Agent sau khi Minh đi học … | `submit_level_result` | `submit_level_result` | VALID | **PASS** (OK) | `qHs2a4GeKsuZ0-kPy6vW8A8` |
| TS08 | Xem trạng thái WorldState hiện tại của trò chơi Storyteller. | `get_game_state` | `get_game_state` | VALID | **PASS** (OK) | `rHs2a43CE4ek0-kP9Kjf2A8` |
| TS09 | Khởi tạo lại màn 2 (Lan bị điểm kém) về trạng thái EDITING (idemp… | `reset_level` | `reset_level` | VALID | **PASS** (OK) | `sHs2a8A4kKW-vQ-21LCYCQ` |
| TS10 | Tra cứu luật Thư viện cho Lan khi đang ở trạng thái unprepared. | `search_story_rules` | `search_story_rules` | VALID | **PASS** (OK) | `uns2a7yBE8OY0-kPwbCdgAU` |

## 2. Log Thực Tế — 1 Lần Gọi Đúng Qua MCP Server (`isError: false`)

- **Tool:** `search_story_rules` (actor: `narrator`, transport: live `StdioServerTransport`)
- **Request Arguments:**
```json
{
  "scene": "bedroom",
  "character": "minh",
  "current_state": "normal",
  "caller_role": "narrator"
}
```
- **Live MCP Server Response (`isError: false`):**
```json
{
  "ok": true,
  "scene": "bedroom",
  "character": "minh",
  "current_state": "normal",
  "total_snippets": 6,
  "has_more": false,
  "docs_count": 1,
  "matched_snippets": [
    "[bedroom_rules] - **RULE-BED-01 (`character=minh`, `current_state=normal`):**",
    "[bedroom_rules] - Chuyển trạng thái: `normal` -> `overslept` | Thời gian mới: `07:10` | Emoji: `⏰😴`",
    "[bedroom_rules] - **RULE-BED-02 (`character=minh`, `current_state=arrived_on_time` hoặc `late_for_school`):**",
    "[bedroom_rules] - **RULE-BED-03 (`character=lan`, `current_state=normal`):**"
  ]
}
```

## 3. Log Thực Tế — 1 Lần Gọi Sai Trả `is_error: true` & Live Model Tự Đọc Lỗi Để Sửa

### Bước A · Gọi sai định dạng `time_status` (`"7h10"` thay vì `HH:MM`)
- **Request Arguments gửi tới MCP Server (`update_character_state`):**
```json
{
  "character": "minh",
  "new_state": "overslept",
  "time_status": "7h10",
  "reason": "bedroom: Minh tắt báo thức ngủ nướng",
  "idempotency_key": "t01-repair-001"
}
```
- **Live MCP Server Response (`isError: true` kèm lý do rõ ràng):**
```json
{
  "is_error": true,
  "error": "INVALID_ARGUMENTS for \"update_character_state\": time_status: time_status must follow HH:MM"
}
```

### Bước B · Gửi nguyên JSON `is_error` cho Live Model sửa lại & gọi lại thành công
- **Live Model Repair Response ID:** `x3s2a8XyHJm9vr0PlILX-A0` (`1122ms`)
- **Corrected Tool Call do Model tự đề xuất:**
```json
{
  "tool_name": "update_character_state",
  "arguments": {
    "character": "minh",
    "new_state": "overslept",
    "time_status": "07:10",
    "reason": "Minh overslept in the bedroom and woke up late.",
    "idempotency_key": "t01-repair-001"
  }
}
```
- **Retry Live MCP Server Response (`isError: false` — Recovery=PASS):**
```json
{
  "ok": true,
  "character": "minh",
  "previous_state": "normal",
  "new_state": "overslept",
  "time_status": "07:10",
  "panel_count": 1,
  "workflow_phase": "SIMULATING"
}
```
