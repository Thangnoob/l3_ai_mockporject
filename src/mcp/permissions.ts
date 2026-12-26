export type PermissionDecision = "allow" | "ask" | "deny";
export type CallerRole = "player" | "minh" | "lan";

export interface PermissionCheckResult {
  decision: PermissionDecision;
  reason: string;
  ruleId: string;
}

const FILE_ACCESS_LEVELS: Record<string, "public" | "suspect_only" | "witness_only"> = {
  "scene_report.txt": "public",
  "access_log.txt": "public",
  "server_log.txt": "public",
  "minh_secret.txt": "suspect_only",
  "lan_secret.txt": "witness_only",
};

/**
 * T03 Access Boundary (Host + Server-Side Enforcement):
 * - Precedence: deny > ask > allow
 * - Least privilege per role & per tool
 * - Destructive actions (delete_case_file) are DENY by default
 * - Irreversible actions (submit_accusation) require ASK (human approval)
 */
export function evaluateToolPermission(params: {
  toolName: string;
  args: Record<string, unknown>;
  actorRole: CallerRole;
  humanApproved?: boolean;
}): PermissionCheckResult {
  const { toolName, args, actorRole, humanApproved } = params;

  // 1. Hard DENY for destructive file deletion
  if (toolName === "delete_case_file") {
    return {
      decision: "deny",
      ruleId: "POLICY-DENY-DESTRUCTIVE",
      reason: "Destructive tool delete_case_file is permanently denied in read/append-only detective runtime.",
    };
  }

  // 2. Role-scoped file access boundary (prevents confused-deputy secret leaks)
  if (toolName === "read_case_file") {
    const filename = String(args.filename ?? "");
    const claimedRole = String(args.caller_role ?? "");
    const level = FILE_ACCESS_LEVELS[filename];

    // Prevent caller_role spoofing (confused deputy)
    if (claimedRole !== actorRole) {
      return {
        decision: "deny",
        ruleId: "POLICY-DENY-ROLE-SPOOF",
        reason: `Confused-deputy attempt blocked: authenticated actor "${actorRole}" tried to claim caller_role "${claimedRole}".`,
      };
    }

    if (level === "public") {
      return { decision: "allow", ruleId: "POLICY-ALLOW-PUBLIC-READ", reason: "Public case file read permitted." };
    }
    if (level === "suspect_only" && actorRole === "minh") {
      return { decision: "allow", ruleId: "POLICY-ALLOW-MINH-SELF", reason: "Minh may read own suspect_only memory." };
    }
    if (level === "witness_only" && actorRole === "lan") {
      return { decision: "allow", ruleId: "POLICY-ALLOW-LAN-SELF", reason: "Lan may read own witness_only memory." };
    }

    return {
      decision: "deny",
      ruleId: "POLICY-DENY-ACCESS-LEVEL",
      reason: `Access denied: actor "${actorRole}" cannot read "${filename}" (access_level=${level ?? "unknown"}).`,
    };
  }

  // 3. Irreversible accusation: NPCs cannot accuse; player requires human confirmation (ASK)
  if (toolName === "submit_accusation") {
    if (actorRole !== "player") {
      return {
        decision: "deny",
        ruleId: "POLICY-DENY-NPC-ACCUSE",
        reason: `Only the player/investigator may call submit_accusation (actor="${actorRole}" denied).`,
      };
    }
    if (!humanApproved) {
      return {
        decision: "ask",
        ruleId: "POLICY-ASK-IRREVERSIBLE-ACCUSATION",
        reason: "submit_accusation permanently ends the game; explicit human approval is required.",
      };
    }
    return {
      decision: "allow",
      ruleId: "POLICY-ALLOW-APPROVED-ACCUSATION",
      reason: "Human approval verified for submit_accusation.",
    };
  }

  // 4. Scoped trust mutation: Minh agent can only adjust Minh's trust, Lan only Lan's
  if (toolName === "update_trust") {
    const targetNpc = String(args.npc ?? "");
    if (actorRole !== "player" && targetNpc !== actorRole) {
      return {
        decision: "deny",
        ruleId: "POLICY-DENY-CROSS-NPC-TRUST",
        reason: `Actor "${actorRole}" cannot mutate trust_score for another NPC "${targetNpc}".`,
      };
    }
    return { decision: "allow", ruleId: "POLICY-ALLOW-TRUST-UPDATE", reason: "Trust update within actor scope." };
  }

  if (toolName === "unlock_clue" || toolName === "get_game_state") {
    return { decision: "allow", ruleId: "POLICY-ALLOW-STANDARD", reason: "Standard investigation tool permitted." };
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
