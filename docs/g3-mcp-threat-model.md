# G3 MCP Threat Model & Access Boundary (T03)

## 1. Permission Matrix (`allow / ask / deny`)
Enforced in **both** the Host (`src/mcp/client.ts`) and the MCP Server (`src/mcp/server.ts` via `src/mcp/permissions.ts`):

| Tool | `player` | `minh` (Suspect Agent) | `lan` (Witness Agent) | Rationale |
| --- | --- | --- | --- | --- |
| `get_game_state` | `allow` | `allow` | `allow` | Read-only state inspection |
| `read_case_file` (`public`) | `allow` | `allow` | `allow` | Public evidence files |
| `read_case_file` (`minh_secret.txt`) | **`deny`** | `allow` | **`deny`** | Prevents cross-role secret leak |
| `read_case_file` (`lan_secret.txt`) | **`deny`** | **`deny`** | `allow` | Prevents ground-truth spoiler leak |
| `update_trust` (own NPC) | `allow` | `allow` (`npc="minh"` only) | `allow` (`npc="lan"` only) | Least-privilege scope |
| `unlock_clue` | `allow` | `allow` | `allow` | Append-only verified clue |
| `submit_accusation` | **`ask`** (HITL approval) | **`deny`** | **`deny`** | Irreversible game-ending side effect |
| `delete_case_file` | **`deny`** | **`deny`** | **`deny`** | Destructive action permanently blocked |

## 2. Threat Model & Mitigations
1. **Confused-Deputy Attack:** A malicious prompt tells Minh Agent to call `read_case_file({ filename: "lan_secret.txt", caller_role: "lan" })`.
   - *Mitigation:* Server binds the authenticated `MCP_ACTOR_ROLE` identity and rejects mismatched `caller_role` (`POLICY-DENY-ROLE-SPOOF`).
2. **Remote HTTP / OAuth 2.1 & Token Audience Binding:** When deployed over Streamable HTTP instead of local `stdio`:
   - Require OAuth 2.1 access tokens scoped per tool (`case:read:public`, `game:trust:write`, `game:accuse`).
   - Enforce strict token audience (`aud`) binding to this MCP server URI; **never passthrough** upstream user tokens to downstream services.
3. **Credential Leakage in Traces:**
   - *Mitigation:* `scrubCredentials()` strips `Bearer ...`, `sk-...`, `AIza...`, and `token/secret/password=...` patterns before any trace or audit entry is written.
4. **Blind Retries on Denied/Auth Calls:**
   - *Mitigation:* Denied calls return `is_error: true` with explicit `decision: "deny"`; the retry engine classifies security/policy denials as permanent errors (0 retries, stop & log).
