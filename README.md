# Bí mật phòng Lab số 4 — Detective AI Agent (L2c → L3a Roadmap)

Dự án Text-based Detective RPG triển khai đầy đủ bằng chứng (code + automated evals + traces) cho lộ trình **GIF.NTG L2c → L3a Technical Roadmap** từ **D1 (18/12)** đến **G4 (27/12)**:

- **G1 · Prompting (`P01–P03`):** XML prompt composition, 4 few-shot `<example>`, holdout evaluation (`v1.0` vs `v1.1`), bounded schema retry (max 2), và 12-case prompt injection matrix với code-enforced guardrails.
- **G2 · Skill (`S01–S07`):** Spec-valid skills (`case-evidence-audit` v1.1.0 + sibling `interrogation-review`), three-tier loading trace, trigger precision/recall trên 24 prompts, read-only validator script, bounded 3-round loop và lifecycle changelog.
- **G3 · Tool Calling & MCP (`T01–T03`):** Strict Zod tool schemas, live `@modelcontextprotocol/sdk` MCP Server/Client qua `StdioServerTransport` (6 tools, 4 resources, 2 prompts), và cơ chế phân quyền `allow / ask / deny` cả ở Host lẫn Server + credential scrubbing.
- **G4 · Agent (`A01–A08`):** Bounded agent loop xử lý đủ 6 `stop_reason`, persisted plan & checkpoint resume, multi-trial `pass@3`/`pass^3` evals, least-privilege tool belt, context compaction, lifecycle hooks (`deny > ask > allow`), isolated read-only Forensic Subagent, và structured JSONL traces + failure taxonomy.

## Chạy kiểm thử & sinh bằng chứng (Evidence)

```bash
npm install
npm run typecheck
npm run eval:all
```

Chạy thẩm vấn **Minh Agent** trực tiếp qua terminal (CLI kết nối MCP Server):

```bash
npm run cli:minh
```

*(Mặc định chạy bằng deterministic offline adapter để eval ổn định 100%; có thể cấu hình `LLM_PROVIDER=openai` và `OPENAI_API_KEY` trong `.env` để dùng LLM thực.)*

## Cấu trúc thư mục

- `data/case_files/` — 5 hồ sơ vụ án có gắn metadata `access_level` (`public`, `suspect_only`, `witness_only`) và `data/game_state.json`.
- `prompts/` — Versioned prompts (`minh-agent.v1.0.md`, `minh-agent.v1.1.md`, `lan-agent.v1.0.md`, `few-shot-examples.xml`).
- `.agents/skills/` — Reusable skills chuẩn spec (`case-evidence-audit/`, `interrogation-review/`).
- `.agents/agents/` — Định nghĩa subagent cô lập ngữ cảnh (`forensic-log-analyst.md`).
- `src/` — Schemas, Prompt Builder, Security Guard, Skill Loader, MCP Server/Client, Bounded Agent Loop, Hooks, Context Manager, State Store, Subagent, Retry Gateway, Tracer, CLI.
- `evals/` — Bộ đánh giá tự động cho G1, G2, G3, G4.
- `evidence/` — Báo cáo kết quả & traces sinh ra trực tiếp từ `npm run eval:all`.
- `docs/` — Kiến trúc MCP (`g3-mcp-architecture.md`) và Threat Model (`g3-mcp-threat-model.md`).
