import { execFileSync } from "node:child_process";
import path from "node:path";

const tsxBin = path.join(
  process.cwd(),
  "node_modules",
  ".bin",
  process.platform === "win32" ? "tsx.cmd" : "tsx"
);

const suites = [
  { name: "G1 Holdout Eval (P01-P02)", file: "evals/g1-prompting/run-eval.ts" },
  { name: "G1 Injection Matrix (P03)", file: "evals/g1-prompting/run-injection-tests.ts" },
  { name: "G2 Skill Evals & 3-Tier Trace (S01-S07)", file: "evals/g2-skill/run-skill-eval.ts" },
  { name: "G2 Skill Feedback Loop Log (S06)", file: "evals/g2-skill/run-s06-feedback-loop.ts" },
  { name: "G3 Tool Calling & Live MCP Stdio (T01-T03)", file: "evals/g3-mcp/run-mcp-eval.ts" },
  { name: "G4 Bounded Agent, Hooks, Subagent & Traces (A01-A08)", file: "evals/g4-agent/run-agent-eval.ts" },
  { name: "G5 Multi-Agent Multiplexing, Contracts & Reconciliation (M01-M03)", file: "evals/g5-multi-agent/run-multi-agent-eval.ts" },
  { name: "G6 Orchestrator Routing, Resilience, Budgets & Evaluator (O01-O03)", file: "evals/g6-orchestrator/run-orchestrator-eval.ts" },
  { name: "G7 Production Workflow, Parallel Evaluator & Live Web Smoke Test (W01-W03)", file: "evals/g7-workflow/run-workflow-eval.ts" },
];

console.log("==============================================================");
console.log("        AI Storyteller Engine — Automated Evaluation Suite    ");
console.log("==============================================================\n");

const started = Date.now();
for (const s of suites) {
  console.log(`>>> Running: ${s.name}`);
  execFileSync(tsxBin, [s.file], { stdio: "inherit", shell: process.platform === "win32" });
  console.log("");
}

console.log(`ALL ${suites.length}/${suites.length} EVAL SUITES PASSED in ${((Date.now() - started) / 1000).toFixed(2)}s`);
