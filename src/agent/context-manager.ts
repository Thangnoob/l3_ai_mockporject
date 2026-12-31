export interface ToolResultBlock {
  type: "tool_result";
  tool_call_id: string;
  tool_name: string;
  is_error: boolean;
  content: string;
}

export interface ContextMessage {
  role: "system" | "user" | "assistant" | "tool_result";
  content: string;
  turn: number;
  toolName?: string;
  /** AG 03: All parallel tool_result blocks for a turn returned together in one next message, matched by tool_call_id. */
  toolResults?: ToolResultBlock[];
  cleared?: boolean;
}

export interface CompactionStats {
  compacted: boolean;
  tokensBefore: number;
  tokensAfter: number;
  staleToolResultsCleared: number;
  goalRestated: boolean;
}

/**
 * A05 Context Engineering & Memory:
 * Measures token budget per turn, clears stale tool results, compacts history, and restates core goal.
 */
export class ContextManager {
  private readonly maxContextTokens: number;
  private readonly coreGoal: string;
  public messages: ContextMessage[] = [];
  public summaryMemory = "";

  constructor(params: { maxContextTokens: number; coreGoal: string }) {
    this.maxContextTokens = params.maxContextTokens;
    this.coreGoal = params.coreGoal;
  }

  estimateTokens(): number {
    const msgChars = this.messages.reduce((sum, m) => sum + m.content.length, 0);
    return Math.ceil((msgChars + this.summaryMemory.length + this.coreGoal.length) / 4);
  }

  push(msg: ContextMessage): void {
    this.messages.push(msg);
  }

  compactIfNeeded(currentTurn: number): CompactionStats {
    const tokensBefore = this.estimateTokens();
    let staleToolResultsCleared = 0;

    for (const m of this.messages) {
      if (m.role === "tool_result" && !m.cleared && currentTurn - m.turn >= 2) {
        m.content = `[CLEARED_STALE_TOOL_RESULT tool=${m.toolName ?? "unknown"} turn=${m.turn} — re-query story rules by scene ID if needed]`;
        m.cleared = true;
        staleToolResultsCleared++;
      }
    }

    let compacted = false;
    let goalRestated = false;

    if (this.estimateTokens() > this.maxContextTokens * 0.75 && this.messages.length > 4) {
      const keepRecent = this.messages.slice(-4);
      const older = this.messages.slice(0, -4);
      const compactBullets = older
        .map((m) => `T${m.turn}(${m.role}): ${m.content.slice(0, 80).replace(/\s+/g, " ")}`)
        .join(" | ");

      this.summaryMemory = [
        `[COMPACTED_MEMORY] ${compactBullets}`,
        `[RESTATED_GOAL] ${this.coreGoal}`,
      ].join("\n");

      this.messages = keepRecent;
      compacted = true;
      goalRestated = true;
    }

    return {
      compacted,
      tokensBefore,
      tokensAfter: this.estimateTokens(),
      staleToolResultsCleared,
      goalRestated,
    };
  }
}
