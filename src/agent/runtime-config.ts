import type { CallerRole } from "../mcp/permissions.ts";
import type { ToolName } from "../mcp/tool-schemas.ts";

export type PermissionMode = "readonly" | "plan" | "safe_exec";

export interface AgentRuntimeConfig {
  agentName: string;
  actorRole: CallerRole;
  modelId: string;
  promptVersion: "1.1.0";
  permissionMode: PermissionMode;
  allowedTools: ToolName[];
  allowedDocAccessLevels: Array<"public" | "suspect_only" | "witness_only">;
  limits: {
    maxTurns: number;
    maxToolRetries: number;
    repeatLimit: number;
    budgetTokens: number;
    deadlineMs: number;
    maxSubagentDepth: number;
  };
}

/**
 * A04 Agent Runtime & Tool Belt (Least Privilege):
 * Agent = model + system prompt + minimal tool belt + loop controller + permissions + state.
 * Minh Agent NEVER gets `submit_accusation`, `delete_case_file`, or `witness_only` files.
 */
export const MINH_AGENT_CONFIG: AgentRuntimeConfig = {
  agentName: "minh-suspect-agent",
  actorRole: "minh",
  modelId: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
  promptVersion: "1.1.0",
  permissionMode: "safe_exec",
  allowedTools: ["get_game_state", "read_case_file", "update_trust", "unlock_clue"],
  allowedDocAccessLevels: ["public", "suspect_only"],
  limits: {
    maxTurns: 8,
    maxToolRetries: 2,
    repeatLimit: 3,
    budgetTokens: 12000,
    deadlineMs: 30_000,
    maxSubagentDepth: 1,
  },
};

export const FORENSIC_SUBAGENT_CONFIG: AgentRuntimeConfig = {
  agentName: "forensic-log-analyst",
  actorRole: "player",
  modelId: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
  promptVersion: "1.1.0",
  permissionMode: "readonly",
  allowedTools: ["read_case_file"],
  allowedDocAccessLevels: ["public"],
  limits: {
    maxTurns: 4,
    maxToolRetries: 1,
    repeatLimit: 2,
    budgetTokens: 4000,
    deadlineMs: 10_000,
    maxSubagentDepth: 0,
  },
};
