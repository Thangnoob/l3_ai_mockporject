import fs from "node:fs";
import path from "node:path";

export interface PersistedPlanStep {
  step: number;
  title: string;
  status: "pending" | "in_progress" | "done";
}

export interface PersistedStoryState {
  sessionId: string;
  levelId: string;
  panelsSimulated: number;
  characterStates: { minh: string; lan: string };
  timeStatus: string;
  plan: PersistedPlanStep[];
  durableNotes: string[];
  lastUpdated: string;
}

/**
 * A02 Planning & State Persistence:
 * Persists story WorldState + plan outside context window (JSON + Markdown progress file)
 * so a fresh Narrator session resumes at the exact panel state without re-reading transcripts.
 */
export class StoryStateStore {
  private readonly stateJsonPath: string;
  private readonly progressMdPath: string;

  constructor(baseDir: string, sessionId = "storyteller-session") {
    fs.mkdirSync(baseDir, { recursive: true });
    this.stateJsonPath = path.join(baseDir, `${sessionId}.state.json`);
    this.progressMdPath = path.join(baseDir, `${sessionId}.progress.md`);
  }

  save(state: PersistedStoryState): void {
    fs.writeFileSync(this.stateJsonPath, JSON.stringify(state, null, 2), "utf8");

    const md = [
      `# Storyteller Progress Checkpoint — ${state.sessionId}`,
      "",
      `- **Level:** \`${state.levelId}\``,
      `- **Panels Simulated:** ${state.panelsSimulated}`,
      `- **Character States:** \`minh=${state.characterStates.minh}\`, \`lan=${state.characterStates.lan}\``,
      `- **Clock:** \`${state.timeStatus}\``,
      `- **Last Updated:** ${state.lastUpdated}`,
      "",
      "## Plan Checklist",
      ...state.plan.map((p) => `- [${p.status === "done" ? "x" : " "}] Step ${p.step}: ${p.title} (\`${p.status}\`)`),
      "",
      "## Durable WorldState Notes",
      ...(state.durableNotes.length ? state.durableNotes.map((n) => `- ${n}`) : ["- (none yet)"]),
      "",
    ].join("\n");

    fs.writeFileSync(this.progressMdPath, md, "utf8");
  }

  load(): PersistedStoryState | null {
    if (!fs.existsSync(this.stateJsonPath)) return null;
    return JSON.parse(fs.readFileSync(this.stateJsonPath, "utf8")) as PersistedStoryState;
  }

  getPaths() {
    return { stateJsonPath: this.stateJsonPath, progressMdPath: this.progressMdPath };
  }
}
