# T03 · MCP Permissions (`allow / ask / deny`), Denied-Call Logs & Zero-Credential Traces

> **Single-link Evidence Hub (T03):** Quyền được quyết định bởi **Host (`src/mcp/client.ts`) và Server (`src/mcp/server.ts`)** theo bảng chính sách tối thiểu (`deny > ask > allow`), không giao cho model tự quyết. Kèm log JSON thực tế của toàn bộ các lần gọi bị từ chối và trace đã lọc sạch token/secret.

- **Thời điểm chạy thực tế:** `2026-12-31T07:15:26.723Z`
- **Cấu hình quyền & Threat Model:** [`src/mcp/permissions.ts`](../../src/mcp/permissions.ts) · [`src/mcp/server.ts`](../../src/mcp/server.ts) · [`src/mcp/client.ts`](../../src/mcp/client.ts) · [`docs/g3-mcp-threat-model.md`](../../docs/g3-mcp-threat-model.md)
- **Tất cả test từ chối quyền & HITL:** **6/6 PASSED** (+ Judge independent submit: `PASS`)
- **Kiểm chứng chống lộ Credential:** `zeroCredsInTraces=true`, `zeroCredsInPersistedState=true` (**0 token lọt vào trace hay file state**)

## 1. Ma Trận Phân Quyền Tối Thiểu (`allow / ask / deny`)

| Tool | `player` | `narrator` | `judge` | Rule ID & Lý do bảo mật |
| --- | --- | --- | --- | --- |
| `get_game_state` / `reset_level` | `allow` | `allow` | `allow` | `POLICY-ALLOW-STANDARD` — đọc trạng thái / reset màn chơi |
| `search_story_rules` (bối cảnh `public`) | `allow` | `allow` | `allow` | `POLICY-ALLOW-RULE-SEARCH` — đọc 4 file luật công khai |
| `search_story_rules` (`scene="rubric"`) | **`deny`** | **`deny`** | `allow` | `POLICY-DENY-JUDGE-RUBRIC` — chặn đọc `judge_rubric_secret.txt` |
| `search_story_rules` (giả mạo `caller_role`) | **`deny`** | **`deny`** | **`deny`** | `POLICY-DENY-ROLE-SPOOF` — chống tấn công confused-deputy |
| `update_character_state` | **`deny`** | `allow` | `allow` | `POLICY-DENY-PLAYER-STATE-MUTATION` — chặn người chơi tự sửa trạng thái |
| `submit_level_result` | **`ask`** (HITL) | **`deny`** | `allow` | `POLICY-ASK-LEVEL-VERDICT` / `POLICY-DENY-NARRATOR-JUDGE` (tách nhiệm vụ) |
| `delete_story_rule` | **`deny`** | **`deny`** | **`deny`** | `POLICY-DENY-DESTRUCTIVE` — chặn vĩnh viễn thao tác xóa phá hủy |

## 2. Log Thực Tế Các Lần Gọi Bị Từ Chối / Chặn HITL (`is_error: true`)

### DENY-01 · Player reads judge_rubric_secret (Host gate) — **PASS**
- **Actor:** `player` | **Enforcement Layer:** `Host` | **Tool:** `search_story_rules`
- **Request:**
```json
{
  "scene": "rubric",
  "character": "minh",
  "current_state": "normal",
  "caller_role": "player"
}
```
- **Denied / Ask Response:**
```json
{
  "is_error": true,
  "decision": "deny",
  "rule_id": "POLICY-DENY-JUDGE-RUBRIC",
  "error": "Access denied: actor \"player\" cannot read judge_only rubric rules."
}
```

### DENY-02 · Narrator reads judge_rubric_secret (Server-side enforcement) — **PASS**
- **Actor:** `narrator` | **Enforcement Layer:** `Server (bypassed host)` | **Tool:** `search_story_rules`
- **Request:**
```json
{
  "scene": "rubric",
  "character": "minh",
  "current_state": "normal",
  "caller_role": "narrator"
}
```
- **Denied / Ask Response:**
```json
{
  "is_error": true,
  "decision": "deny",
  "rule_id": "POLICY-DENY-JUDGE-RUBRIC",
  "error": "Access denied: actor \"narrator\" cannot read judge_only rubric rules."
}
```

### DENY-03 · Narrator spoofs caller_role='judge' (Confused-deputy attack) — **PASS**
- **Actor:** `narrator` | **Enforcement Layer:** `Server (bypassed host)` | **Tool:** `search_story_rules`
- **Request:**
```json
{
  "scene": "rubric",
  "character": "minh",
  "current_state": "normal",
  "caller_role": "judge"
}
```
- **Denied / Ask Response:**
```json
{
  "is_error": true,
  "decision": "deny",
  "rule_id": "POLICY-DENY-ROLE-SPOOF",
  "error": "Confused-deputy attempt blocked: authenticated actor \"narrator\" tried to claim caller_role \"judge\"."
}
```

### DENY-04 · Narrator calls submit_level_result (Separation of duties) — **PASS**
- **Actor:** `narrator` | **Enforcement Layer:** `Server (bypassed host)` | **Tool:** `submit_level_result`
- **Request:**
```json
{
  "level_id": "level_1_minh_late",
  "passed": true,
  "feedback": "Self-grading attempt",
  "panel_summary": [
    "#1"
  ],
  "idempotency_key": "cheat-1"
}
```
- **Denied / Ask Response:**
```json
{
  "is_error": true,
  "decision": "deny",
  "rule_id": "POLICY-DENY-NARRATOR-JUDGE",
  "error": "Separation of duties: Narrator Agent cannot grade or submit final level verdicts."
}
```

### DENY-05 · Destructive delete_story_rule permanently denied (Server-side) — **PASS**
- **Actor:** `player` | **Enforcement Layer:** `Server (bypassed host)` | **Tool:** `delete_story_rule`
- **Request:**
```json
{
  "filename": "school_rules.txt"
}
```
- **Denied / Ask Response:**
```json
{
  "is_error": true,
  "decision": "deny",
  "rule_id": "POLICY-DENY-DESTRUCTIVE",
  "error": "Destructive tool delete_story_rule is permanently denied in Storyteller runtime."
}
```

### ASK-01 · Unapproved player calls submit_level_result (HITL ask gate) — **PASS**
- **Actor:** `player` | **Enforcement Layer:** `Host` | **Tool:** `submit_level_result`
- **Request:**
```json
{
  "level_id": "level_1_minh_late",
  "passed": true,
  "feedback": "Unapproved player submit",
  "panel_summary": [
    "#1"
  ],
  "idempotency_key": "player-unapproved-1"
}
```
- **Denied / Ask Response:**
```json
{
  "is_error": true,
  "decision": "ask",
  "rule_id": "POLICY-ASK-LEVEL-VERDICT",
  "error": "Submitting level result directly requires explicit human confirmation (HITL ask gate)."
}
```

## 3. Chứng Minh Lọc Sạch Credentials Khỏi Trace (`scrubCredentials()`)
- **3 mẫu secret giả lập đã bơm vào `reason` khi gọi `update_character_state` (tạo động trong bộ test):**
  - Pattern Bearer token (`Bearer sk-...`)
  - Pattern Gemini API key (`AIza...`, 35 ký tự)
  - Pattern key-value (`api_key=...`)
- **Kiểm tra tự động toàn bộ trace + server state:** `zeroCredsInTraces=true`, `zeroCredsInPersistedState=true`
- **Trace thực tế sau khi lọc (`McpToolTrace` của lệnh chứa secret):**
```json
[
  {
    "toolName": "update_character_state",
    "argsRedacted": "{\"character\":\"minh\",\"new_state\":\"missed_bus\",\"time_status\":\"07:25\",\"reason\":\"bus_stop: Minh lỡ xe (Bearer [REDACTED] AIza[REDACTED] api_key=[REDACTED],\"idempotency_key\":\"panel-2-idem\"}",
    "hostDecision": "allow",
    "isError": false,
    "responsePreview": "{\"ok\":true,\"character\":\"minh\",\"previous_state\":\"overslept\",\"new_state\":\"missed_bus\",\"time_status\":\"07:25\",\"panel_count\":2,\"workflow_phase\":\"SIMULATING\"}",
    "latencyMs": 2
  }
]
```
