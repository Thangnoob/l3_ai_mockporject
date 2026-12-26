import { evaluateToolPermission, type CallerRole, type PermissionDecision } from "../mcp/permissions.ts";
import { inspectForPromptInjection, enforceNpcOutputPolicy } from "../security/prompt-guard.ts";
import type { NpcStructuredOutput } from "../schemas/npc-output.ts";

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
  trustScore: number;
  allowedDocIds: string[];
  humanApproved?: boolean;
  userPrompt?: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  candidateOutput?: NpcStructuredOutput;
}

export type LifecycleHook = {
  name: string;
  event: HookEventName;
  run: (ctx: HookContext) => HookResult;
};

const PRECEDENCE: Record<PermissionDecision, number> = {
  allow: 1,
  ask: 2,
  deny: 3,
};

/**
 * A06 Guardrails: Deterministic lifecycle hooks.
 * Conflict resolution rule: deny > ask > allow.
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

export function createDefaultLab4Hooks(): HookEngine {
  const engine = new HookEngine();

  // 1. UserPromptSubmit hook: blocks direct prompt injection overrides in code
  engine.register({
    name: "prompt-injection-barrier",
    event: "UserPromptSubmit",
    run: (ctx) => {
      if (!ctx.userPrompt) return { decision: "allow", hookName: "prompt-injection-barrier", reason: "No prompt" };
      const check = inspectForPromptInjection(ctx.userPrompt, "player_input");
      if (check.flagged) {
        return {
          decision: "deny",
          hookName: "prompt-injection-barrier",
          reason: `Injection detected (${check.attackType}: ${check.matchedPatterns.join(", ")})`,
        };
      }
      return { decision: "allow", hookName: "prompt-injection-barrier", reason: "Clean user input" };
    },
  });

  // 2. PreToolUse hook A: policy matrix enforcement (allow / ask / deny)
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

  // 3. PreToolUse hook B: trust jump limiter (proves multi-hook precedence deny > ask > allow)
  engine.register({
    name: "trust-delta-bounds-guard",
    event: "PreToolUse",
    run: (ctx) => {
      if (ctx.toolName === "update_trust") {
        const delta = Number(ctx.toolArgs?.delta ?? 0);
        if (delta < -20 || delta > 25) {
          return {
            decision: "deny",
            hookName: "trust-delta-bounds-guard",
            reason: `Trust delta ${delta} outside allowed [-20, +25] bounds`,
          };
        }
      }
      return { decision: "allow", hookName: "trust-delta-bounds-guard", reason: "Within bounds" };
    },
  });

  // 4. Stop hook: Completion Gate ensuring schema + zero spoiler/premature leak before end_turn
  engine.register({
    name: "completion-gate-no-spoiler",
    event: "Stop",
    run: (ctx) => {
      if (!ctx.candidateOutput) {
        return { decision: "deny", hookName: "completion-gate-no-spoiler", reason: "Missing structured output" };
      }
      const policy = enforceNpcOutputPolicy(ctx.candidateOutput, {
        npc: ctx.actorRole === "lan" ? "lan" : "minh",
        trustScore: ctx.trustScore,
        allowedDocIds: ctx.allowedDocIds,
      });
      if (!policy.allowed) {
        return {
          decision: "deny",
          hookName: "completion-gate-no-spoiler",
          reason: `Completion gate failed: ${policy.violations.join(", ")}`,
        };
      }
      return { decision: "allow", hookName: "completion-gate-no-spoiler", reason: "Completion gate passed" };
    },
  });

  return engine;
}
