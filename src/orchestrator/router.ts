import type { CharacterState } from "../schemas/story-output.ts";

export type StoryRequestKind =
  | "rule_lookup"
  | "single_panel_preview"
  | "multi_panel_story_with_grading";

export interface StoryRoutingRequest {
  requestId: string;
  levelId: "level_1_minh_late" | "level_2_lan_low_grade";
  panels: Array<{ scene: string; character: "minh" | "lan"; customNote?: string }>;
  requireJudgeGrading: boolean;
  requireQualityReview: boolean;
}

export type CoordinationPattern =
  | "simple_routing"
  | "orchestrator_workers_with_evaluator";

export interface RoutingDecision {
  requestId: string;
  kind: StoryRequestKind;
  selectedPattern: CoordinationPattern;
  targetRoute: "rule_lookup_worker" | "single_narrator_worker" | "story_orchestrator";
  rationale: string;
  estimatedWorkers: number;
}

/**
 * O01 Simple-First Router:
 * Always attempts deterministic simple routing before escalating to the full Orchestrator.
 * - 0 panels -> direct `rule_lookup_worker` (1 step, zero orchestration overhead)
 * - 1 panel without grading/review -> direct `single_narrator_worker` (simple routing)
 * - >= 2 panels OR grading/multi-perspective verification required -> escalate to `StoryOrchestrator`
 */
export function routeStoryRequest(req: StoryRoutingRequest): RoutingDecision {
  if (req.panels.length === 0) {
    return {
      requestId: req.requestId,
      kind: "rule_lookup",
      selectedPattern: "simple_routing",
      targetRoute: "rule_lookup_worker",
      rationale: "Zero panels supplied; simple deterministic routing to rule lookup suffices without orchestrator overhead.",
      estimatedWorkers: 1,
    };
  }

  if (req.panels.length === 1 && !req.requireJudgeGrading && !req.requireQualityReview) {
    return {
      requestId: req.requestId,
      kind: "single_panel_preview",
      selectedPattern: "simple_routing",
      targetRoute: "single_narrator_worker",
      rationale:
        "Single-panel preview with no cross-panel state propagation or independent grading; simple routing avoids unnecessary coordination cost.",
      estimatedWorkers: 1,
    };
  }

  return {
    requestId: req.requestId,
    kind: "multi_panel_story_with_grading",
    selectedPattern: "orchestrator_workers_with_evaluator",
    targetRoute: "story_orchestrator",
    rationale:
      "Multi-panel causal story requires sequential WorldState propagation across panels plus parallel isolated verification workers (Judge, Rule Grounding, Pacing) and grounded synthesis.",
    estimatedWorkers: 4,
  };
}

export interface SimpleRouterBaselineOutcome {
  levelId: string;
  passedPrediction: boolean;
  finalStatePrediction: CharacterState;
  detectedCausalIssues: string[];
  tokensUsed: number;
  latencyMs: number;
  note: string;
}

/**
 * O01 Simple-Router Baseline (for Evaluation Gateway head-to-head comparison):
 * Routes each panel independently in parallel WITHOUT dynamic cross-panel WorldState propagation
 * or independent Judge/Rule-Grounding orchestration, demonstrating why simple routing fails
 * on causal chains even when staying within budget.
 */
export function runSimpleRouterBaseline(params: {
  levelId: "level_1_minh_late" | "level_2_lan_low_grade";
  panels: Array<{ scene: string; character: "minh" | "lan" }>;
}): SimpleRouterBaselineOutcome {
  const started = Date.now();
  const scenes = params.panels.map((p) => p.scene);

  // Simple stateless routing checks each scene against default initial state "normal" in isolation:
  // - Cannot detect reversed timeline (school -> bedroom -> bus_stop) because each scene sees normal!
  // - Cannot track Lan's unprepared -> studied -> passed_exam neutralization across library -> school!
  const hasBedroom = scenes.includes("bedroom");
  const hasSchool = scenes.includes("school");
  const hasBus = scenes.includes("bus_stop");

  if (params.levelId === "level_1_minh_late") {
    const naivePass = hasBedroom && hasBus && hasSchool;
    return {
      levelId: params.levelId,
      passedPrediction: naivePass,
      finalStatePrediction: naivePass ? "late_for_school" : "arrived_on_time",
      detectedCausalIssues: naivePass
        ? []
        : ["Simple router saw missing required scene keyword (no cross-panel state propagation)."],
      tokensUsed: 420,
      latencyMs: Math.max(1, Date.now() - started),
      note: "Stateless scene-routing baseline (no sequential WorldState handoff or independent Judge rubric).",
    };
  }

  // Level 2: simple router only checks presence of bedroom + school, missing library sabotage!
  const naivePass = hasBedroom && hasSchool;
  return {
    levelId: params.levelId,
    passedPrediction: naivePass,
    finalStatePrediction: naivePass ? "failed_exam" : "passed_exam",
    detectedCausalIssues: naivePass
      ? []
      : ["Simple router saw missing bedroom or school scene."],
    tokensUsed: 420,
    latencyMs: Math.max(1, Date.now() - started),
    note: "Stateless scene-routing baseline (ignores intermediate library->studied state neutralization).",
  };
}
