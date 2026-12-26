export interface ContextMessage {
  role: "system" | "user" | "assistant" | "tool_result";
  content: string;
  turn: number;
  toolName?: string;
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
 * - Measures token budget per turn (~4 chars/token estimate)
 * - Clears stale tool results from older turns
 * - Compacts long history into a concise durable summary and RESTATES the core goal
 * - Uses just-in-time references (file IDs) rather than stuffing raw dumps forever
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

  /**
   * Compact context when approaching budget:
   * 1) Clear stale tool_result contents older than the last 2 turns (keep file/tool pointer only).
   * 2) If still over 75% budget, summarize older turns and explicitly restate coreGoal.
   */
  compactIfNeeded(currentTurn: number): CompactionStats {
    const tokensBefore = this.estimateTokens();
    let staleToolResultsCleared = 0;

    for (const m of this.messages) {
      if (m.role === "tool_result" && !m.cleared && currentTurn - m.turn >= 2) {
        m.content = `[CLEARED_STALE_TOOL_RESULT tool=${m.toolName ?? "unknown"} turn=${m.turn} — re-fetch by ID if needed]`;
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
