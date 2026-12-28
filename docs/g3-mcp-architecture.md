# G3 MCP Architecture — AI Storyteller Engine (T02)

## 1. Host / Client / Server Roles
- **MCP Host (`src/orchestrator/story-orchestrator.ts` & `src/web/server.ts`):** Owns the Storyteller simulation session, agent loops, permission policy (`allow / ask / deny`), and HITL confirmation gates.
- **MCP Client (`src/mcp/client.ts`):** Manages a 1:1 JSON-RPC 2.0 session per role (`player`, `narrator`, `judge`) via `@modelcontextprotocol/sdk`, negotiates capabilities at startup, validates Zod schemas, and scrubs credentials from traces.
- **MCP Server (`src/mcp/server.ts`):** Exposes file-based Storyteller rule lookups and WorldState mutations over `StdioServerTransport` while enforcing server-side authorization independently of the host.

## 2. Transports
| Transport | Used Here? | When to Use |
| --- | --- | --- |
| **stdio** (`StdioServerTransport`) | **Yes (Local)** | Local CLI, eval harness, and local web backend spawning the MCP server subprocess over stdin/stdout JSON-RPC 2.0. |
| **Streamable HTTP** | Remote deployment option | Multi-user cloud hosting requiring OAuth 2.1, audience-bound tokens, and TLS. |

## 3. Primitives & Capability Negotiation
### Server Primitives (`src/mcp/server.ts`)
1. **Tools (`tools/list`, `tools/call`):** `search_story_rules`, `update_character_state`, `submit_level_result`, `get_game_state`, `reset_level`, `delete_story_rule` (denied by policy).
2. **Resources (`resources/list`, `resources/read`):** `story://state`, `story://rules/bedroom_rules.txt`, `story://rules/bus_stop_rules.txt`, `story://rules/school_rules.txt`.
3. **Prompts (`prompts/list`, `prompts/get`):** `narrate_panel`, `judge_story_chain`.

### Client Primitives
- **Sampling:** Disabled on server tools to prevent unbounded recursive LLM callbacks.
- **Roots:** Restricts file visibility strictly to `data/story_rules/`.
- **Elicitation:** Used when a player triggers `submit_level_result` directly (`ask` permission gate).
