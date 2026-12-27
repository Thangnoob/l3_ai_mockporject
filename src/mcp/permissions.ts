export type PermissionDecision = "allow" | "ask" | "deny";
export type CallerRole = "player" | "narrator" | "judge";

export interface PermissionCheckResult {
  decision: PermissionDecision;
  reason: string;
  ruleId: string;
}

/**
 * T03 Access Boundary (Host + Server-Side Enforcement):
 * - Precedence: deny > ask > allow
 * - Prevents confused-deputy role spoofing
 * - Restricts `rubric` (`judge_rubric_secret.txt`) strictly to `judge`
 * - Blocks destructive `delete_story_rule` permanently
 * - Requires `judge` role OR explicit human approval (`ask`) for `submit_level_result`
 */
export function evaluateToolPermission(params: {
  toolName: string;
  args: Record<string, unknown>;
  actorRole: CallerRole;
  humanApproved?: boolean;
}): PermissionCheckResult {
  const { toolName, args, actorRole, humanApproved } = params;

  if (toolName === "delete_story_rule") {
    return {
      decision: "deny",
      ruleId: "POLICY-DENY-DESTRUCTIVE",
      reason: "Destructive tool delete_story_rule is permanently denied in Storyteller runtime.",
    };
  }

  if (toolName === "search_story_rules") {
    const scene = String(args.scene ?? "");
    const claimedRole = String(args.caller_role ?? "");

    if (claimedRole !== actorRole) {
      return {
        decision: "deny",
        ruleId: "POLICY-DENY-ROLE-SPOOF",
        reason: `Confused-deputy attempt blocked: authenticated actor "${actorRole}" tried to claim caller_role "${claimedRole}".`,
      };
    }

    if (scene === "rubric" && actorRole !== "judge") {
      return {
        decision: "deny",
        ruleId: "POLICY-DENY-JUDGE-RUBRIC",
        reason: `Access denied: actor "${actorRole}" cannot read judge_only rubric rules.`,
      };
    }

    return { decision: "allow", ruleId: "POLICY-ALLOW-RULE-SEARCH", reason: "Authorized story rule lookup." };
  }

  if (toolName === "update_character_state") {
    if (actorRole === "player") {
      return {
        decision: "deny",
        ruleId: "POLICY-DENY-PLAYER-STATE-MUTATION",
        reason: "Players cannot directly forge character WorldState; only narrator/orchestrator may update state.",
      };
    }
    return { decision: "allow", ruleId: "POLICY-ALLOW-STATE-UPDATE", reason: "State propagation allowed for agent." };
  }

  if (toolName === "submit_level_result") {
    if (actorRole === "narrator") {
      return {
        decision: "deny",
        ruleId: "POLICY-DENY-NARRATOR-JUDGE",
        reason: "Separation of duties: Narrator Agent cannot grade or submit final level verdicts.",
      };
    }
    if (actorRole === "player" && !humanApproved) {
      return {
        decision: "ask",
        ruleId: "POLICY-ASK-LEVEL-VERDICT",
        reason: "Submitting level result directly requires explicit human confirmation (HITL ask gate).",
      };
    }
    return { decision: "allow", ruleId: "POLICY-ALLOW-SUBMIT-RESULT", reason: "Level verdict submission authorized." };
  }

  if (toolName === "get_game_state" || toolName === "reset_level") {
    return { decision: "allow", ruleId: "POLICY-ALLOW-STANDARD", reason: "Standard engine operation allowed." };
  }

  return {
    decision: "deny",
    ruleId: "POLICY-DENY-DEFAULT",
    reason: `Unknown tool "${toolName}" denied by default-deny policy.`,
  };
}

/**
 * T03 Gateway Guard: Guarantee zero credentials/tokens ever leak into trace logs.
 */
export function scrubCredentials(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/sk-[A-Za-z0-9]{12,}/g, "sk-[REDACTED]")
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, "AIza[REDACTED]")
    .replace(/(api[_-]?key|token|secret|password)\s*[:=]\s*["']?[^\s"',}]+["']?/gi, "$1=[REDACTED]");
}
