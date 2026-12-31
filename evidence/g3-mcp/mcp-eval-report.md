# G3 Tool Calling & MCP Evaluation Report — AI Storyteller (T01–T03 + AG 03/04 + PE 11)

- **Live Model:** `gemini` / `gemini-3.5-flash-lite` (`2026-12-31T15:58:02.418Z`)
- **MCP Server:** `src/mcp/server.ts` (`@modelcontextprotocol/sdk` stdio JSON-RPC 2.0)
- **Gateway Status:** **PASSED**

## Dedicated Single-Link Evidence Hubs
- **T01 (Tool Schemas + Live Selection + Success/Error Logs):** [`evidence/g3-mcp/t01-tool-schemas-report.md`](./t01-tool-schemas-report.md)
- **T02 (MCP Architecture + Primitives + Stdio Demo):** [`docs/g3-mcp-architecture.md`](../../docs/g3-mcp-architecture.md)
- **T03 (Permissions + Denied-Call Logs + Zero-Credential Traces):** [`evidence/g3-mcp/t03-permissions-and-denied-logs.md`](./t03-permissions-and-denied-logs.md)
- **AG 03 / AG 04 / PE 11 (Parallel `tool_result`, Idempotency/Pagination, Strict `tool_choice`):** [`evidence/g3-mcp/t04-agent-tool-protocol-report.md`](./t04-agent-tool-protocol-report.md)

## Summary Metrics
- Live LLM tool selection accuracy: **10/10 (100.0%)**
- Live LLM argument + Zod `.strict()` accuracy: **10/10 (100.0%)**
- Actionable `is_error: true` -> Live LLM self-repair loop: **PASS**
- AG 03 parallel `tool_result` batch with matching `tool_call_id`: **PASS**
- AG 04 idempotency_key on all write tools + read pagination/truncation: **PASS**
- PE 11 strict `tool_choice: auto|none` (Claude Opus/Sonnet 5.5 + Live Gemini native AUTO): **PASS**
- Live MCP primitives verified: **6 tools, 4 resources (read=true, deny_rubric=true), 2 prompts (get=true)**
- Denied / HITL policy checks: **6/6 PASS** | Zero credentials in traces/state: **PASS**
