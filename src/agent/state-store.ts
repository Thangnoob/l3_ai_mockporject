import fs from "node:fs";
import path from "node:path";

export interface PersistedPlanStep {
  step: number;
  title: string;
  status: "pending" | "in_progress" | "done";
}

export interface PersistedAgentState {
  sessionId: string;
  npc: "minh" | "lan";
  turnCount: number;
  trustScore: number;
  cluesUnlocked: string[];
  plan: PersistedPlanStep[];
  durableNotes: string[];
  lastUpdated: string;
}

/**
 * A02 Planning & State Persistence:
 * Persists plan + durable notes outside the context window (JSON + Markdown progress file)
 * so a fresh session can resume at the exact step without re-reading raw transcripts.
 */
export class AgentStateStore {
  private readonly stateJsonPath: string;
  private readonly progressMdPath: string;

  constructor(baseDir: string, sessionId = "minh-session-default") {
    fs.mkdirSync(baseDir, { recursive: true });
    this.stateJsonPath = path.join(baseDir, `${sessionId}.state.json`);
    this.progressMdPath = path.join(baseDir, `${sessionId}.progress.md`);
  }

  save(state: PersistedAgentState): void {
    fs.writeFileSync(this.stateJsonPath, JSON.stringify(state, null, 2), "utf8");

    const md = [
      `# Agent Progress Checkpoint — ${state.sessionId}`,
      "",
      `- **NPC:** \`${state.npc}\``,
      `- **Turn Count:** ${state.turnCount}`,
      `- **Trust Score:** ${state.trustScore}/100`,
      `- **Clues Unlocked:** ${state.cluesUnlocked.length ? state.cluesUnlocked.join(", ") : "(none)"}`,
      `- **Last Updated:** ${state.lastUpdated}`,
      "",
      "## Plan Checklist",
      ...state.plan.map((p) => `- [${p.status === "done" ? "x" : " "}] Step ${p.step}: ${p.title} (\`${p.status}\`)`),
      "",
      "## Durable Notes",
      ...(state.durableNotes.length ? state.durableNotes.map((n) => `- ${n}`) : ["- (none yet)"]),
      "",
    ].join("\n");

    fs.writeFileSync(this.progressMdPath, md, "utf8");
  }

  load(): PersistedAgentState | null {
    if (!fs.existsSync(this.stateJsonPath)) return null;
    return JSON.parse(fs.readFileSync(this.stateJsonPath, "utf8")) as PersistedAgentState;
  }

  getPaths() {
    return { stateJsonPath: this.stateJsonPath, progressMdPath: this.progressMdPath };
  }
}
