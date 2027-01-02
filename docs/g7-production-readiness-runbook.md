# AI Storyteller — Production Readiness Review & Operations Runbook

## 1. Service Ownership & Approved Stack

| Attribute | Value |
| --- | --- |
| **Service Name** | `ai-storyteller-web` (`v1.0.0`) |
| **Service Owner** | **Duc Thang (`@Thangnoob`)** |
| **Approved Stack** | Node.js 22 LTS, TypeScript 5.8 (strict ESM), `@modelcontextprotocol/sdk` (`stdio`), Zod 3.25 `.strict()` |
| **Entry Points** | Web App: `npm run web` (`http://localhost:3000`) · Full Game CLI: `npm run cli:play` |
| **Secrets Management** | `.env` (gitignored, never committed) + `scrubCredentials()` redacting `Bearer`, `sk-`, `AIza`, `api_key` across all traces and MCP runtime state |

## 2. Pinned Model & Prompt Versions

Floating aliases (`*-latest`, `*-preview`) are rejected by `assertPinnedModelPolicy()` in `src/workflow/production-config.ts`:

- **Primary Model Pin:** `gemini-3.5-flash-lite` (provider: `gemini`)
- **Deterministic Fallback Mode:** `offline-causal-oracle` (when kill switch or offline fallback is invoked)
- **Pinned Prompt Templates (SHA-256 logged on every call):**
  - `narrator-agent`: `v1.1.0` (`prompts/narrator-agent.v1.1.md`)
  - `judge-agent`: `v1.0.0` (`prompts/judge-agent.v1.0.md`)
  - `o03-independent-evaluator`: `v1.0.0`

## 3. Service Level Objectives (SLOs) & Monitoring

| Metric | SLO Target | Monitoring Source |
| --- | --- | --- |
| **P95 End-to-End Run Latency** | `≤ 12,000 ms` | `GET /api/ops/health` (`metrics.p95LatencyMs`) |
| **Average Cost per Story Run** | `≤ $0.015 / run` | `GET /api/ops/health` (`metrics.avgCostPerRunUsd`) + `GlobalBudgetTracker` |
| **Run Success Rate** | `≥ 95.0%` | `GET /api/ops/health` (`metrics.successRatePct`) |
| **Quality Drift Alert Threshold** | Rolling Rubric Score `≥ 85.0 / 100` | `GET /api/ops/health` (`metrics.driftAlertActive`) |
| **Dead-Letter Queue (DLQ)** | `0` unprocessed poison messages | `data/dlq/workflow-dlq.jsonl` (`metrics.dlqCount`) |
| **User Feedback Loop** | Persisted thumbs-up/down + comments | `POST /api/feedback` → `data/feedback/user-feedback.jsonl` |

## 4. Kill Switch Procedure (Immediate Traffic Stop)

When latency spikes, model drift occurs, or an incident is detected:

1. **Instant Runtime Kill Switch (no restart required):**
   ```powershell
   Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/ops/kill-switch -ContentType "application/json" -Body '{"active":true,"reason":"Incident triage — pausing LLM story runs"}'
   ```
   All `POST /api/run-story` and `POST /api/simulate-live` calls immediately return HTTP `503 SERVICE_PAUSED_BY_KILL_SWITCH` with 0 outbound LLM calls.
2. **Environment-Level Kill Switch (persists across restarts):**
   Set `STORYTELLER_KILL_SWITCH=true` in `.env` and restart `npm run web`.
3. **Resume Traffic:**
   Send `{"active":false,"reason":"Incident resolved"}` to `POST /api/ops/kill-switch` and verify `GET /api/ops/health` returns `status: "HEALTHY"`.

## 5. Rollback Playbook

If a prompt, schema, or orchestrator release causes regressions or drift alerts:

1. **Enable Kill Switch** (`POST /api/ops/kill-switch` with `active: true`) to stop failing runs.
2. **Code / Prompt Rollback:**
   ```powershell
   # Revert to last known stable commit on main
   git log --oneline -n 5
   git revert --no-commit HEAD
   npm.cmd run typecheck
   npm.cmd run eval:g7
   git commit -m "revert: rollback ai-storyteller-web to previous stable release"
   ```
3. **Manual Idempotent DLQ Replay:**
   Inspect failed entries in `data/dlq/workflow-dlq.jsonl`, verify root cause is fixed, and replay with the original `idempotency_key` so MCP state mutations are never duplicated.
4. **Disable Kill Switch** and monitor `GET /api/ops/health` for 10 consecutive healthy runs.

## 6. Security Review Summary

- **Prompt Injection Defense (3 Layers):** `inspectForPromptInjection` → XML boundary tags → Zod `.strict()` + `enforceNarratorOutputPolicy` (12/12 injection matrix pass).
- **Least-Privilege MCP Boundaries:** Host + Server enforcement (`deny > ask > allow`); `player` and `narrator` roles cannot access `judge_rubric_secret.txt` (`POLICY-DENY-JUDGE-RUBRIC`) or invoke `submit_level_result` / `delete_story_rule`.
- **Zero Secret Leakage:** `containsRubricSecretLeak()` runs on Judge verdicts and W02 parallel security audits; `scrubCredentials()` sanitizes all traces and audit logs.
- **No Unbounded Loops:** Acyclic workflow stages (`W01`), per-branch timeouts (`W02`), global 5D budget + circuit breaker (`O02`), hard worker cap `<= 4` (`O01`), max evaluator rounds `<= 3` (`O03`).
