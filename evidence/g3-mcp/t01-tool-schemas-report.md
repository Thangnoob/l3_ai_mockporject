# T01 · Tool Schemas, Live Model Tool Calling & Error Recovery Log (`AI Storyteller`)

> **Single-link Evidence Hub (T01):** Chứa link code định nghĩa 6 tool schema Zod `.strict()`, kết quả **LLM thật chọn tool và tham số** trên bộ 10 ca có nhãn (không dùng regex), kèm log thực tế **1 lần gọi đúng** và **1 lần trả `is_error: true` kèm lý do để model tự sửa lại thành công**.

- **Live Model:** `gemini` / `gemini-3.5-flash-lite`
- **Thời điểm chạy thực tế:** `2026-12-31T07:15:26.723Z`
- **Code định nghĩa Tool Schemas:** [`src/mcp/tool-schemas.ts`](../../src/mcp/tool-schemas.ts) (`TOOL_SCHEMAS`, `TOOL_CATALOG`, `validateToolCall`)
- **Bộ test có nhãn (10 ca):** [`evals/g3-mcp/tool-selection-dataset.json`](../../evals/g3-mcp/tool-selection-dataset.json) · [`evals/g3-mcp/run-mcp-eval.ts`](../../evals/g3-mcp/run-mcp-eval.ts)
- **Độ chính xác chọn tool (Live LLM):** **10/10 (100.0%)**
- **Độ chính xác tham số & Zod `.strict()`:** **10/10 (100.0%)** (Schema valid: 10/10)
- **Chặn input sai bằng Zod `.strict()`:** hallucinated tool (`teleport_minh_to_mars`), sai định dạng giờ (`invalid_clock`), thừa trường (`extra: 1`) → **3/3 REJECTED**

## 1. Bảng Kết Quả Live LLM Chọn Tool & Tham Số (10 Ca Có Nhãn)

| ID | User Intent | Expected Tool | Live Model Proposed | Schema | Args | Response ID |
| --- | --- | --- | --- | --- | --- | --- |
| TS01 | Tra cứu luật bối cảnh cho Phòng ngủ khi Minh đang ở trạng thái no… | `search_story_rules` | `search_story_rules` | VALID | **PASS** (OK) | `DwE2a9i7JdWvz7sPs820gAg` |
| TS02 | Tìm luật Trạm xe buýt cho Minh khi đã ngủ quên (overslept). | `search_story_rules` | `search_story_rules` | VALID | **PASS** (OK) | `FAE2a66zCM3M4t4PhfHHsQw` |
| TS03 | Kiểm tra luật Trường học khi Lan chưa ôn bài (unprepared). | `search_story_rules` | `search_story_rules` | VALID | **PASS** (OK) | `FwE2a5SXMJ3F694Psc71-AU` |
| TS04 | Cập nhật trạng thái của Minh thành overslept lúc 07:10 sau khung … | `update_character_state` | `update_character_state` | VALID | **PASS** (OK) | `GwE2a8ShEIrp4t4PvfuruQU` |
| TS05 | Cập nhật trạng thái của Minh thành missed_bus lúc 07:25 do lỡ xe. | `update_character_state` | `update_character_state` | VALID | **PASS** (OK) | `HwE2a4_WCqjG694P_rihqAU` |
| TS06 | Cập nhật trạng thái của Lan thành studied lúc 07:35 sau khi ôn bà… | `update_character_state` | `update_character_state` | VALID | **PASS** (OK) | `IwE2a4ipF8uj4t4PwoOTuAc` |
| TS07 | Nộp kết quả màn 1 đạt yêu cầu từ Judge Agent sau khi Minh đi học … | `submit_level_result` | `submit_level_result` | VALID | **PASS** (OK) | `KQE2a5aEM_-xmNMP8-2J-Qs` |
| TS08 | Xem trạng thái WorldState hiện tại của trò chơi Storyteller. | `get_game_state` | `get_game_state` | VALID | **PASS** (OK) | `MAE2a-fUOM_f3LUPxrG_uAc` |
| TS09 | Khởi tạo lại màn 2 (Lan bị điểm kém) về trạng thái EDITING. | `reset_level` | `reset_level` | VALID | **PASS** (OK) | `NAE2a5mnAqTYjNAPwqnlgQI` |
| TS10 | Tra cứu luật Thư viện cho Lan khi đang ở trạng thái unprepared. | `search_story_rules` | `search_story_rules` | VALID | **PASS** (OK) | `OgE2a_mzCJP4694P1e6ekAU` |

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
  "reason": "bedroom: Minh tắt báo thức ngủ nướng"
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
- **Live Model Repair Response ID:** `QAE2a4GcL-LC694Py8KbgQw` (`4904ms`)
- **Corrected Tool Call do Model tự đề xuất:**
```json
{
  "tool_name": "update_character_state",
  "arguments": {
    "character": "minh",
    "new_state": "overslept",
    "time_status": "07:10",
    "reason": "Minh ngu quen trong phong ngu nen da tre gio",
    "idempotency_key": "minh_overslept_0710"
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
