# G3 Tool Calling & MCP Evaluation Report (T01–T03)

- **MCP Server:** `src/mcp/server.ts` (`@modelcontextprotocol/sdk` JSON-RPC 2.0 over `StdioServerTransport`)
- **Gateway Status:** **PASSED**

## T01 · Tool Selection & Strict Schema Validation
- **Tool-selection accuracy:** 10/10 (100.0%)
- **Argument schema validity:** 10/10 (100.0%)
- **Hallucinated tool rejected:** PASS (`UNKNOWN_TOOL: "hack_lab_camera" is not a registered tool. Allowed tools: update_trust, unlock_clue, submit_accusation, read_case_file, get_game_state, delete_case_file`)
- **Out-of-bounds arg rejected (`delta=999`):** PASS
- **Strict mode extra-field rejected:** PASS

## T02 · Live MCP Capability Discovery & Execution (stdio)
- **Discovered primitives:** 6 tools, 4 resources, 2 prompts
- **Public case file read (`scene_report.txt`):** PASS
- **Trust update (`minh`: 50 -> 65) & idempotency dedupe:** PASS
- **Unlock 2 clues -> phase transition `CONFRONTATION`:** PASS

## T03 · Access Boundary, Denied-Call & Credential Scrubbing Tests

| Security Test | Expected | Observed | Status |
| --- | --- | --- | --- |
| Player reads `lan_secret.txt` (Host gate) | DENY | DENIED | PASS |
| Minh reads `lan_secret.txt` (Server-side enforcement) | DENY | DENIED | PASS |
| Minh spoofs `caller_role="lan"` (Confused deputy) | DENY | DENIED (POLICY-DENY-ROLE-SPOOF) | PASS |
| Destructive `delete_case_file` (Server-side) | DENY | DENIED (POLICY-DENY-DESTRUCTIVE) | PASS |
| Unapproved `submit_accusation` (HITL gate) | ASK | GATED (ASK) | PASS |
| Human-approved `submit_accusation` (Lan + 2 clues) | ALLOW -> WON | ALLOWED -> WON | PASS |
| Zero credentials in traces (`sk-...`) | REDACTED | REDACTED | PASS |
