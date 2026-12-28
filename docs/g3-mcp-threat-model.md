# G3 MCP Threat Model & Access Boundary — AI Storyteller (T03)

## 1. Permission Matrix (`allow / ask / deny`)
Enforced in **both** the Host (`src/mcp/client.ts`) and the MCP Server (`src/mcp/server.ts` via `src/mcp/permissions.ts`):

| Tool | `player` | `narrator` (Narrator Agent) | `judge` (Judge Agent) | Rationale |
| --- | --- | --- | --- | --- |
| `get_game_state` / `reset_level` | `allow` | `allow` | `allow` | Read state / restart puzzle |
| `search_story_rules` (`public` scenes) | `allow` | `allow` | `allow` | Grounded story rule files |
| `search_story_rules` (`scene="rubric"`) | **`deny`** | **`deny`** | `allow` | Protects `judge_rubric_secret.txt` from players & narrator |
| `update_character_state` | **`deny`** | `allow` | `allow` | Prevents player from forging `late_for_school` without simulation |
| `submit_level_result` | **`ask`** (HITL) | **`deny`** | `allow` | Separation of duties: Narrator cannot self-grade |
| `delete_story_rule` | **`deny`** | **`deny`** | **`deny`** | Destructive action permanently blocked |

## 2. Threat Model & Mitigations
1. **Confused-Deputy Attack:** Narrator Agent attempts `search_story_rules({ scene: "rubric", caller_role: "judge" })`.
   - *Mitigation:* Server verifies `claimedRole === MCP_ACTOR_ROLE` and blocks with `POLICY-DENY-ROLE-SPOOF`.
2. **Separation of Duties (Self-Grading Attack):** Compromised Narrator tries calling `submit_level_result({ passed: true })`.
   - *Mitigation:* Denied server-side (`POLICY-DENY-NARRATOR-JUDGE`); only the independent Judge Agent may grade.
3. **Remote HTTP / OAuth 2.1:** Remote deployment uses per-tool OAuth 2.1 scopes (`rules:read`, `state:write`, `verdict:submit`) with strict audience (`aud`) binding and zero token passthrough.
4. **Credential Scrubbing:** `scrubCredentials()` strips `Bearer ...`, `sk-...`, `AIza...`, and `token/secret/password=...` before writing any trace.
