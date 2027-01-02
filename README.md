# AI Storyteller — Interactive Comic Puzzle Engine

Ứng dụng trò chơi giải đố kể chuyện tương tác theo phong cách **Storyteller** (xếp bối cảnh + nhân vật vào khung truyện và lan truyền trạng thái nhân quả `WorldState`), xây dựng bằng **TypeScript**, **Zod**, và **Model Context Protocol (`@modelcontextprotocol/sdk`)**.

## Các thành phần hiện đã triển khai

- **Story Rules & Levels (`data/story_rules/`, `data/levels.json`, `data/game_state.json`):** Kho luật tương tác theo từng bối cảnh (`bedroom`, `bus_stop`, `school`, `library`) có gắn metadata `access_level` (`public` / `judge_only`) cho 2 màn chơi (*Minh đi học trễ* và *Lan bị điểm kém*).
- **Prompting & Guardrails (`prompts/`, `src/prompts/`, `src/schemas/`, `src/security/`):** Prompt `narrator-agent` v1.1.0 tách biệt chỉ dẫn, ngữ cảnh luật và input bằng thẻ XML, 4 ví dụ few-shot, Zod `.strict()` schema validation (bounded retry tối đa 2 lần) và lớp chống prompt injection + rò rỉ dữ liệu bằng code.
- **Reusable Skills (`.agents/skills/`, `src/skills/`):** Skill `story-rules-audit` v1.1.0 (cùng sibling `story-pacing-review`) nạp 3 tầng (`ThreeTierSkillLoader`) với script kiểm định chỉ đọc `validate-story-rules.ts`.
- **MCP Server & Permissions (`src/mcp/`, `docs/`):** MCP Server/Client giao tiếp JSON-RPC 2.0 qua `StdioServerTransport` (6 tools: `search_story_rules`, `update_character_state`, `submit_level_result`, `get_game_state`, `reset_level`, `delete_story_rule`) kèm chính sách phân quyền `allow / ask / deny` ở cả Host và Server + lọc credentials khỏi trace.
- **Bounded Narrator Agent & Observability (`src/agent/`, `src/cli/`, `src/gateway/`, `src/observability/`):** Vòng lặp `NarratorAgent` xử lý đủ 6 `stop_reason`, giới hạn lượt/token/lặp/dao động, lưu checkpoint (`StoryStateStore`), nén ngữ cảnh (`ContextManager`), lifecycle hooks (`deny > ask > allow`), subagent cô lập ngữ cảnh (`rule-consistency-analyst`), retry gateway và structured JSONL tracing.
- **Multi-Agent Judge, Delegation Contracts & Reconciliation (`src/agent/judge-agent.ts`, `src/multi-agent/`, `.agents/agents/`):** Tách `JudgeAgent` (`actorRole: "judge"`) đọc `judge_rubric_secret.txt` và nộp kết quả idempotent qua MCP độc lập với `NarratorAgent`; hợp đồng ủy thác `DelegationBrief` (Zod `.strict()`) với giới hạn fan-out/depth/upward delegation/max-1-retry/hallucination guard và bộ hòa giải xung đột `ResultReconciler` (`textual`, `semantic`, `factual`).
- **Story Orchestrator, Resilience & Evaluator-Optimizer (`src/orchestrator/`, `src/cli/play-game.ts`):** Định tuyến đơn giản trước (`routeStoryRequest`) rồi leo thang sang `StoryOrchestrator` (giới hạn cứng 4 worker, chống gọi đệ quy), ngân sách toàn cục 5 chiều (`tokens`, `cost`, `time`, `steps`, `fan-out`), retry/backoff/idempotency + Circuit Breaker 3 trạng thái, tổng hợp chỉ từ output worker và vòng Evaluator-Optimizer tối đa 3 vòng.
- **Production Workflow & Shipped Web Application (`src/workflow/`, `src/web/server.ts`, `web/`, `docs/g7-production-readiness-runbook.md`):** Quy trình chuỗi có gate fail-fast giữa bước, router có nhánh dự phòng theo ngưỡng tin cậy và Dead-Letter Queue (`story-workflow.ts`); workflow song song có timeout riêng từng nhánh + đối chiếu mâu thuẫn (`parallel-evaluator.ts`); ứng dụng Web kéo-thả 3 khung (`npm run web`) tích hợp SLO monitoring (`/api/ops/health`), Kill Switch (`/api/ops/kill-switch`), ghim phiên bản model (`gemini-3.5-flash-lite`), kênh góp ý người dùng (`/api/feedback`) và Runbook/Rollback.

## Chạy dự án & Kiểm thử

```bash
npm install
npm run typecheck
npm run eval:all
```

- **Chạy giao diện Web trò chơi hoàn chỉnh (`http://localhost:3000`):**
  ```bash
  npm run web
  ```
- **Chơi trọn vẹn Màn 1 & Màn 2 qua CLI (`StoryOrchestrator` + `NarratorAgent` + `JudgeAgent` + MCP):**
  ```bash
  npm run cli:play
  ```
- **Chạy Narrator Agent đơn lẻ qua CLI (kết nối MCP Server):**
  ```bash
  npm run cli:narrator
  ```
- **Chạy demo Skill nạp 3 tầng (`story-rules-audit`):**
  ```bash
  npm run demo:skill
  ```

*(Các bộ đánh giá Prompting & Skill sử dụng **Live LLM API** — khuyến nghị **Gemini API Free Tier** bằng cách sao chép `.env.example` thành `.env` và điền `GEMINI_API_KEY`; hỗ trợ cả `LLM_PROVIDER=openai` với `OPENAI_API_KEY`.)*

## Cấu trúc thư mục

- `data/` — Dữ liệu màn chơi (`levels.json`), trạng thái khởi tạo (`game_state.json`) và kho luật (`story_rules/`).
- `prompts/` — Các phiên bản prompt và bộ ví dụ few-shot.
- `.agents/` — Skills (`.agents/skills/`) và định nghĩa Subagent (`.agents/agents/`).
- `src/` — Mã nguồn ứng dụng (`schemas`, `prompts`, `security`, `skills`, `mcp`, `agent`, `multi-agent`, `orchestrator`, `workflow`, `web`, `gateway`, `observability`, `cli`).
- `web/` — Giao diện Web trò chơi kéo-thả 3 khung truyện tranh, hoạt cảnh SVG, Agent Trace và nút góp ý người dùng / Ops SLO.
- `docs/` — Tài liệu kiến trúc MCP (`g3-mcp-architecture.md`), Threat Model (`g3-mcp-threat-model.md`), Multi-Agent (`g5-multi-agent-architecture.md`, `g5-api-review-findings.md`) và Production Readiness Runbook (`g7-production-readiness-runbook.md`).
- `evals/` — Bộ đánh giá tự động cho Prompting, Skill, MCP, Bounded Agent, Multi-Agent, Orchestrator và Production Workflow.
- `evidence/` — Báo cáo kết quả đánh giá và trace sinh ra từ `evals/`.
