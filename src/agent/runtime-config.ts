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
  allowedRuleAccessLevels: Array<"public" | "judge_only">;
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
 * Narrator Agent gets ONLY `search_story_rules`, `update_character_state`, `get_game_state`
 * — NEVER `submit_level_result`, `delete_story_rule`, or `judge_only` rubrics.
 */
export const NARRATOR_AGENT_CONFIG: AgentRuntimeConfig = {
  agentName: "narrator-agent",
  actorRole: "narrator",
  modelId: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
  promptVersion: "1.1.0",
  permissionMode: "safe_exec",
  allowedTools: ["search_story_rules", "update_character_state", "get_game_state"],
  allowedRuleAccessLevels: ["public"],
  limits: {
    maxTurns: 8,
    maxToolRetries: 2,
    repeatLimit: 3,
    budgetTokens: 12000,
    deadlineMs: 30_000,
    maxSubagentDepth: 1,
  },
};

export const RULE_ANALYST_SUBAGENT_CONFIG: AgentRuntimeConfig = {
  agentName: "rule-consistency-analyst",
  actorRole: "player",
  modelId: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
  promptVersion: "1.1.0",
  permissionMode: "readonly",
  allowedTools: ["search_story_rules"],
  allowedRuleAccessLevels: ["public"],
  limits: {
    maxTurns: 4,
    maxToolRetries: 1,
    repeatLimit: 2,
    budgetTokens: 4000,
    deadlineMs: 10_000,
    maxSubagentDepth: 0,
  },
};
