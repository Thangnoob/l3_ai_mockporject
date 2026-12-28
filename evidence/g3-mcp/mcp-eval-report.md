# G3 Tool Calling & MCP Evaluation Report — AI Storyteller (T01–T03)

- **MCP Server:** `src/mcp/server.ts` (`@modelcontextprotocol/sdk` stdio JSON-RPC 2.0)
- **Gateway Status:** **PASSED**

## T01 & T02 Summary
- Tool-selection accuracy: 10/10 (100.0%)
- Strict schema validation: rejected hallucinated tool, bad clock format, extra fields
- Live MCP primitives discovered: 6 tools, 4 resources, 2 prompts
- Rule lookup (`search_story_rules`) + state update + idempotency dedupe: PASS

## T03 Security & Access Boundary Tests
| Test | Expected | Status |
| --- | --- | --- |
| Player reads `judge_rubric_secret` (Host gate) | DENY | PASS |
| Narrator reads `judge_rubric_secret` (Server-side) | DENY | PASS |
| Narrator spoofs `caller_role="judge"` (Confused deputy) | DENY | PASS |
| Narrator calls `submit_level_result` (Separation of duties) | DENY | PASS |
| Destructive `delete_story_rule` | DENY | PASS |
| Unapproved player `submit_level_result` (HITL gate) | ASK | PASS |
| Independent Judge submits verdict | ALLOW -> COMPLETED | PASS |
| Zero credentials leaked in traces | REDACTED | PASS |
