# W03 · Shipped GenAI Solution & Production Readiness Review (`AI Storyteller Web`)

> **Single-Link Evidence Hub (W03):** Liên kết đầy đủ ứng dụng Web đang chạy thực tế (`src/web/server.ts` + `web/`), tài liệu Runbook & Rollback (`docs/g7-production-readiness-runbook.md`), kiểm thử khói trực tiếp các HTTP endpoint (chơi game, ghi góp ý người dùng, bật/tắt Kill Switch, theo dõi SLO `/api/ops/health`) và kiểm chứng chính sách ghim phiên bản model.

- **Giải pháp đang chạy:** [`src/web/server.ts`](../../src/web/server.ts) · [`web/index.html`](../../web/index.html) · [`web/app.js`](../../web/app.js) *(chạy bằng `npm run web` tại `http://localhost:3000`)*
- **Runbook, Monitoring & Rollback Playbook:** [`docs/g7-production-readiness-runbook.md`](../../docs/g7-production-readiness-runbook.md)
- **Cấu hình vận hành & SLO:** [`src/workflow/production-config.ts`](../../src/workflow/production-config.ts)
- **Người phụ trách (Owner):** **Duc Thang (`@Thangnoob`)**
- **Ghim phiên bản Model (Model Pin):** `gemini-3.5-flash-lite` (từ chối alias trôi `gemini-2.5-flash-latest` → `ok=false`)
- **Thời điểm chạy Smoke Test thực tế:** `2027-01-02T10:01:25.873Z`

## 1. Production Readiness Review Checklist (Gateway G7)

| Hạng mục Production Readiness | Trạng thái | Bằng chứng xác thực |
| --- | --- | --- |
| **Owner & Runbook** | **PASS** | Owner `Duc Thang (@Thangnoob)`, runbook đầy đủ tại `docs/g7-production-readiness-runbook.md` |
| **Model & Prompt Pinning** | **PASS** | Pin `gemini-3.5-flash-lite` + prompt `narrator v1.1.0`, `judge v1.0.0`; alias `*-latest` bị chặn |
| **SLOs (Latency & Cost/Task)** | **PASS** | P95=`10154ms` (SLO ≤ `12000ms`), AvgCost=`$0.003834` (SLO ≤ `$0.015`), Success=`100%` |
| **Monitoring & Drift Alerts** | **PASS** | `GET /api/ops/health` trả trạng thái `HEALTHY`, `avgRubricScore=100/100`, `driftAlertActive=false` |
| **Kill Switch (Ngắt khẩn cấp)** | **PASS** | Bật `POST /api/ops/kill-switch` → `POST /api/run-story` lập tức trả HTTP `503` (`SERVICE_PAUSED_BY_KILL_SWITCH`), tắt lại → khôi phục `HEALTHY` |
| **Rollback Procedure** | **PASS** | Tài liệu hóa từng bước kill-switch → `git revert` → chạy `typecheck + eval:g7` → manual idempotent DLQ replay |
| **User Feedback Loop** | **PASS** | Nút 👍/👎 trên Web UI + endpoint `POST /api/feedback` ghi nhận `feedbackCount=1` (HTTP `201`) |
| **Security & Approved Stack** | **PASS** | Secrets trong `.env` (gitignored), `scrubCredentials()` 0 rò rỉ token, MCP `deny > ask > allow`, Zod `.strict()` |

## 2. Kết Quả Live HTTP Smoke Test Trên Server Thực Tế

| Endpoint | HTTP Status | Xác thực |
| --- | --- | --- |
| `GET /` | `200` | Trả về giao diện game AI Storyteller (`web/index.html`) |
| `GET /api/levels` | `200` | Trả 2 màn chơi + `pinnedModel=gemini-3.5-flash-lite` |
| `POST /api/run-story` (Live Gemini + MCP) | `200` | `passed=true`, `parallelRubric=99/100`, `traceId=tr_dd0e908108c2` |
| `POST /api/feedback` | `201` | Lưu góp ý người dùng vào JSONL feedback loop |
| `POST /api/ops/kill-switch` (ON → play → OFF) | `200` → `503` → `200` | Ngắt tức thì với `SERVICE_PAUSED_BY_KILL_SWITCH` và mở lại an toàn |
| `GET /api/ops/health` | `200` | Trả về payload monitoring SLO trực tiếp bên dưới |

## 3. Payload Thực Tế Từ `GET /api/ops/health`

```json
{
  "service": "ai-storyteller-web",
  "version": "1.0.0",
  "owner": "Duc Thang (@Thangnoob)",
  "status": "HEALTHY",
  "killSwitch": {
    "active": false,
    "reason": "Kill-switch drill completed",
    "updatedAt": "2027-01-02T10:01:47.955Z"
  },
  "pinnedModels": {
    "primaryProvider": "gemini",
    "primaryModel": "gemini-3.5-flash-lite",
    "fallbackDeterministicMode": "offline-causal-oracle",
    "allowUnpinnedAliases": false
  },
  "pinnedPrompts": {
    "narrator": "1.1.0",
    "judge": "1.0.0",
    "evaluator": "1.0.0"
  },
  "slos": {
    "maxP95LatencyMs": 12000,
    "maxAvgCostPerRunUsd": 0.015,
    "minSuccessRatePct": 95,
    "minRollingRubricScore": 85
  },
  "metrics": {
    "totalRuns": 1,
    "successRatePct": 100,
    "p50LatencyMs": 10154,
    "p95LatencyMs": 10154,
    "avgCostPerRunUsd": 0.003834,
    "avgRubricScore": 100,
    "driftAlertActive": false,
    "dlqCount": 1,
    "feedbackCount": 1
  },
  "rollback": {
    "previousStableTag": "v0.9.0-g6-orchestrator",
    "fallbackPromptVersion": "1.0.0",
    "procedureDoc": "docs/g7-production-readiness-runbook.md"
  }
}
```
