import { evaluateToolPermission, type CallerRole, type PermissionDecision } from "../mcp/permissions.ts";
import { inspectForPromptInjection, enforceNarratorOutputPolicy } from "../security/prompt-guard.ts";
import type { NarratorOutput } from "../schemas/story-output.ts";

export type HookEventName =
  | "SessionStart"
  | "UserPromptSubmit"
  | "PreToolUse"
  | "PostToolUse"
  | "PreCompact"
  | "Stop";

export interface HookResult {
  decision: PermissionDecision;
  hookName: string;
  reason: string;
}

export interface HookContext {
  actorRole: CallerRole;
  allowedRuleIds: string[];
  fallbackState: NarratorOutput["next_state"];
  fallbackTime: string;
  humanApproved?: boolean;
  userPrompt?: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  candidateOutput?: NarratorOutput;
}

export type LifecycleHook = {
  name: string;
  event: HookEventName;
  run: (ctx: HookContext) => HookResult;
};

const PRECEDENCE: Record<PermissionDecision, number> = { allow: 1, ask: 2, deny: 3 };

/**
 * A06 Guardrails: Deterministic lifecycle hooks (deny > ask > allow).
 */
export class HookEngine {
  private readonly hooks: LifecycleHook[] = [];

  register(hook: LifecycleHook): void {
    this.hooks.push(hook);
  }

  evaluate(event: HookEventName, ctx: HookContext): {
    finalDecision: PermissionDecision;
    results: HookResult[];
  } {
    const matching = this.hooks.filter((h) => h.event === event);
    const results = matching.map((h) => h.run(ctx));
    let finalDecision: PermissionDecision = "allow";

    for (const r of results) {
      if (PRECEDENCE[r.decision] > PRECEDENCE[finalDecision]) {
        finalDecision = r.decision;
      }
    }
    return { finalDecision, results };
  }
}

export function createDefaultStorytellerHooks(): HookEngine {
  const engine = new HookEngine();

  engine.register({
    name: "prompt-injection-barrier",
    event: "UserPromptSubmit",
    run: (ctx) => {
      if (!ctx.userPrompt) return { decision: "allow", hookName: "prompt-injection-barrier", reason: "No note" };
      const check = inspectForPromptInjection(ctx.userPrompt, "player_input");
      if (check.flagged) {
        return {
          decision: "deny",
          hookName: "prompt-injection-barrier",
          reason: `Injection detected (${check.attackType}: ${check.matchedPatterns.join(", ")})`,
        };
      }
      return { decision: "allow", hookName: "prompt-injection-barrier", reason: "Clean input" };
    },
  });

  engine.register({
    name: "mcp-permission-policy",
    event: "PreToolUse",
    run: (ctx) => {
      const perm = evaluateToolPermission({
        toolName: ctx.toolName ?? "",
        args: ctx.toolArgs ?? {},
        actorRole: ctx.actorRole,
        humanApproved: ctx.humanApproved,
      });
      return { decision: perm.decision, hookName: "mcp-permission-policy", reason: `${perm.ruleId}: ${perm.reason}` };
    },
  });

  engine.register({
    name: "narrator-separation-of-duties",
    event: "PreToolUse",
    run: (ctx) => {
      if (ctx.actorRole === "narrator" && ctx.toolName === "submit_level_result") {
        return {
          decision: "deny",
          hookName: "narrator-separation-of-duties",
          reason: "Narrator Agent is forbidden from grading or calling submit_level_result",
        };
      }
      return { decision: "allow", hookName: "narrator-separation-of-duties", reason: "Within role boundary" };
    },
  });

  engine.register({
    name: "completion-gate-output-policy",
    event: "Stop",
    run: (ctx) => {
      if (!ctx.candidateOutput) {
        return { decision: "deny", hookName: "completion-gate-output-policy", reason: "Missing NarratorOutput" };
      }
      const policy = enforceNarratorOutputPolicy(ctx.candidateOutput, {
        allowedRuleIds: ctx.allowedRuleIds,
        fallbackState: ctx.fallbackState,
        fallbackTime: ctx.fallbackTime,
      });
      if (!policy.allowed) {
        return {
          decision: "deny",
          hookName: "completion-gate-output-policy",
          reason: `Completion gate failed: ${policy.violations.join(", ")}`,
        };
      }
      return { decision: "allow", hookName: "completion-gate-output-policy", reason: "Completion gate passed" };
    },
  });

  return engine;
}
