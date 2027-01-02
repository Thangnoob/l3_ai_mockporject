# AI Storyteller — Multi-Agent Architecture (`src/multi-agent/`, `src/agent/judge-agent.ts`)

## 1. Overview & Separation of Duties

AI Storyteller separates storytelling simulation from level grading and quality review across isolated agent contexts:

```mermaid
flowchart LR
    Coord["Coordinator / Integration Owner"] -->|"DelegationBrief (depth=1)"| Narrator["NarratorAgent (actorRole=narrator)"]
    Coord -->|"DelegationBrief (depth=1)"| Judge["JudgeAgent (actorRole=judge)"]
    Coord -->|"Parallel Review Briefs (disjoint files)"| RevSec["api-security-reviewer (readonly)"]
    Coord -->|"Parallel Review Briefs (disjoint files)"| RevUx["api-ux-reviewer (readonly)"]
    Narrator -->|"search_story_rules (public) / update_character_state"| MCP["Storyteller MCP Server"]
    Judge -->|"search_story_rules (rubric) / submit_level_result"| MCP
    RevSec -->|"WorkerResult + Evidence"| Recon["ResultReconciler (M03)"]
    RevUx -->|"WorkerResult + Evidence"| Recon
    Judge -->|"JudgeOutputSchema"| Recon
    Recon -->|"Verified Spec + Shared Tests"| Main["main branch"]
```

- **`NarratorAgent` (`actorRole: "narrator"`):** Simulates individual comic panels using `public` rules only (`bedroom_rules`, `bus_stop_rules`, `school_rules`, `library_rules`). Denied access to `judge_rubric_secret.txt` and `submit_level_result`.
- **`JudgeAgent` (`actorRole: "judge"`):** Operates in an isolated context (`src/agent/judge-agent.ts`). Reads `judge_rubric_secret.txt` via MCP `search_story_rules(scene="rubric", caller_role="judge")`, evaluates causal consistency across the simulated panel chain, strips any accidental internal rubric references, and writes verdicts idempotently via `submit_level_result`.
- **Parallel Specialist Workers (`.agents/agents/`):** `api-security-reviewer`, `api-ux-reviewer`, and `rule-consistency-analyst` execute with read-only permissions and bounded budgets, returning concise structured reports with explicit evidence citations.

## 2. Parallel Agent Multiplexing & File Ownership Isolation

When running 2–4 concurrent sessions against the shared repository:

1. **Isolated Worktrees & Branches:** Each worker session runs in its own Git worktree and dedicated branch (`feat/m01-worker-*`) branched from a common clean commit on `main`.
2. **Disjoint File Ownership:** `checkFanOutAndDisjointOwnership()` enforces `1 <= fanOut <= 4` and rejects any schedule where two workers declare overlapping `owned_files`.
3. **Merge Cadence & Definition of Done:**
   - Each branch must pass local scope validation and modify only its assigned files.
   - A single **Integration Owner** verifies `git diff --name-only` intersection is empty (`0` overlaps), merges via `--no-ff`, and executes the shared test suite (`npm run typecheck` + `npm run eval:g5` + `npm run eval:all`).

## 3. Delegation Contract Specification (`src/multi-agent/delegation-contract.ts`)

Every delegated task must satisfy `DelegationBriefSchema` (Zod `.strict()`):

| Field | Purpose | Guardrail Enforced |
| --- | --- | --- |
| `objective` | Clear mission statement | Non-empty 10–400 chars |
| `scope` & `out_of_scope` | Positive and negative task boundaries | Prevents scope creep |
| `owned_files` | Exact file paths writable by this worker | Disjoint across parallel workers |
| `inputs` | Minimal scoped task data | Avoids dumping raw parent context |
| `allowed_tools` | Least-privilege tool belt | Checked against agent config |
| `output_format` | Target schema + `concise_only: true` + `max_summary_chars` | Rejects raw transcript dumps |
| `effort_budget` | `max_turns`, `max_tokens`, `deadline_ms`, `max_retries` (`<= 1`) | Hard caps in code |
| `stop_condition` | Explicit completion or escalation rule | Prevents open-ended loops |
| `delegation_depth` & `ancestry` | Call-chain tracking | `maxDepth <= 2`; upward delegation blocked |
| `idempotency_key` | Stable mutation key | Reused across retry so side effects never duplicate |

### Runtime Safety Guarantees (`src/multi-agent/worker-runner.ts`)

- **Infinite-Loop Guard:** Hard cap `MAX_FAN_OUT = 4`, `MAX_DELEGATION_DEPTH = 2`, and cycle check (`worker_id` cannot match `parent_agent` or any ancestor).
- **Hallucination Guard:** Every finding in `WorkerResult` must contain at least one verified `EvidenceCitation` (`source_ref` + `excerpt_or_command` + `verified: true`). Unsubstantiated claims are rejected rather than merged.
- **Max-Retries Policy:** A worker that errors or violates contract rules is retried **at most 1 time** with a `refinement_note` detailing the exact violation while preserving the same `idempotency_key`. Persistent failure escalates cleanly (`status: "ESCALATED"`) to the Integration Owner.

## 4. Result Reconciliation Policy (`src/multi-agent/reconciler.ts`)

Parallel outputs frequently disagree. `reconcileWorkerResults()` enforces:

1. **Single Integration Owner:** Exactly one named owner adjudicates and signs every resolution.
2. **Explicit 3-Class Conflict Taxonomy:**
   - `textual_conflict`: Two sessions modified the same file (prevented upfront by disjoint ownership, flagged if violated).
   - `semantic_conflict`: Two valid proposals specify incompatible API contracts or runtime behaviors.
   - `factual_disagreement`: Contradictory verdicts on a game rule or causal outcome.
3. **No Silent Blurring:** Contradictory positions and their evidence references are recorded side by side, adjudicated by executable verification tests and rule citations, and accompanied by an economics comparison (`Multi-Agent Reconciled` vs `Single-Agent Baseline`).
