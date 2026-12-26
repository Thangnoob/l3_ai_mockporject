# G3 MCP Architecture — "Bí mật phòng Lab số 4" (T02)

## 1. Host / Client / Server Roles
- **MCP Host (`src/agent/agent-loop.ts` & `src/cli/minh-cli.ts`):** Owns the user session, agent loop, permission policy (`allow / ask / deny`), and human-in-the-loop approvals.
- **MCP Client (`src/mcp/client.ts`):** Manages a 1:1 JSON-RPC 2.0 session with the MCP Server using `@modelcontextprotocol/sdk`, negotiates capabilities at initialization, validates schemas, and scrubs credentials from all traces.
- **MCP Server (`src/mcp/server.ts`):** Stateless-protocol local tool/resource server exposing Lab 4 game mutations and case-file lookups while enforcing server-side authorization independently of the host.

## 2. Transports
| Transport | Used Here? | When to Use |
| --- | --- | --- |
| **stdio** (`StdioServerTransport`) | **Yes (Local)** | Local CLI, IDE, and single-machine backend where the host spawns the server subprocess directly over stdin/stdout JSON-RPC 2.0. |
| **Streamable HTTP** | Remote deployment option | Multi-user web/cloud deployment requiring OAuth 2.1 authentication, audience-bound tokens, and TLS. |

## 3. Primitives & Capability Negotiation
At initialization (`initialize` → `initialized`), client and server negotiate supported capabilities:

### Server Primitives (Implemented in `src/mcp/server.ts`)
1. **Tools** (`tools/list`, `tools/call`): `update_trust`, `unlock_clue`, `submit_accusation`, `read_case_file`, `get_game_state`, `delete_case_file` (denied by policy).
2. **Resources** (`resources/list`, `resources/read`): `case://state`, `case://files/scene_report.txt`, `case://files/access_log.txt`, `case://files/server_log.txt` (public read-only URIs).
3. **Prompts** (`prompts/list`, `prompts/get`): `interrogate_minh`, `confront_culprit`.

### Client Primitives (Conceptual Design)
- **Sampling:** Optional capability allowing a server to request an LLM completion through the host (disabled here to enforce the infinite-loop guard: tools must never call back into the model in an unbounded cycle).
- **Roots:** Restricts filesystem visibility strictly to `d:\l3_MockProject\data\case_files`.
- **Elicitation:** Used by the host when `submit_accusation` triggers an `ask` permission gate requiring explicit human confirmation.
