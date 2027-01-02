import fs from "node:fs";
import path from "node:path";

export interface ProductionReadinessConfig {
  serviceName: string;
  serviceVersion: string;
  owner: {
    name: string;
    handle: string;
    contactChannel: string;
  };
  approvedStack: {
    runtime: string;
    language: string;
    protocol: string;
    validation: string;
    secretManagement: string;
  };
  pinnedModels: {
    primaryProvider: "gemini";
    primaryModel: "gemini-3.5-flash-lite";
    fallbackDeterministicMode: "offline-causal-oracle";
    allowUnpinnedAliases: false;
  };
  pinnedPrompts: {
    narrator: "1.1.0";
    judge: "1.0.0";
    evaluator: "1.0.0";
  };
  slos: {
    maxP95LatencyMs: number;
    maxAvgCostPerRunUsd: number;
    minSuccessRatePct: number;
    minRollingRubricScore: number;
  };
  rollback: {
    previousStableTag: string;
    fallbackPromptVersion: "1.0.0";
    procedureDoc: string;
  };
}

export const PRODUCTION_CONFIG: ProductionReadinessConfig = {
  serviceName: "ai-storyteller-web",
  serviceVersion: "1.0.0",
  owner: {
    name: "Duc Thang",
    handle: "@Thangnoob",
    contactChannel: "GitHub Issues / Pull Requests (Thangnoob/l3_ai_mockporject)",
  },
  approvedStack: {
    runtime: "Node.js 22 LTS + tsx",
    language: "TypeScript 5.8 (strict ESM)",
    protocol: "Model Context Protocol (@modelcontextprotocol/sdk) over stdio",
    validation: "Zod 3.25 (.strict() schemas)",
    secretManagement: "Local .env (gitignored) + scrubCredentials() on all traces and state logs",
  },
  pinnedModels: {
    primaryProvider: "gemini",
    primaryModel: "gemini-3.5-flash-lite",
    fallbackDeterministicMode: "offline-causal-oracle",
    allowUnpinnedAliases: false,
  },
  pinnedPrompts: {
    narrator: "1.1.0",
    judge: "1.0.0",
    evaluator: "1.0.0",
  },
  slos: {
    maxP95LatencyMs: 12_000,
    maxAvgCostPerRunUsd: 0.015,
    minSuccessRatePct: 95.0,
    minRollingRubricScore: 85.0,
  },
  rollback: {
    previousStableTag: "v0.9.0-g6-orchestrator",
    fallbackPromptVersion: "1.0.0",
    procedureDoc: "docs/g7-production-readiness-runbook.md",
  },
};

export interface RunTelemetrySample {
  timestamp: string;
  runId: string;
  levelId: string;
  success: boolean;
  latencyMs: number;
  tokensUsed: number;
  costUsd: number;
  rubricScore: number;
}

export interface UserFeedbackEntry {
  timestamp: string;
  levelId: string;
  traceId: string;
  rating: "up" | "down";
  comment: string;
}

export interface OpsHealthReport {
  service: string;
  version: string;
  owner: string;
  status: "HEALTHY" | "PAUSED_BY_KILL_SWITCH" | "SLO_WARNING";
  killSwitch: {
    active: boolean;
    reason: string;
    updatedAt: string;
  };
  pinnedModels: ProductionReadinessConfig["pinnedModels"];
  pinnedPrompts: ProductionReadinessConfig["pinnedPrompts"];
  slos: ProductionReadinessConfig["slos"];
  metrics: {
    totalRuns: number;
    successRatePct: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    avgCostPerRunUsd: number;
    avgRubricScore: number;
    driftAlertActive: boolean;
    dlqCount: number;
    feedbackCount: number;
  };
  rollback: ProductionReadinessConfig["rollback"];
}

export function assertPinnedModelPolicy(requestedModel: string): { ok: boolean; reason: string } {
  const unpinnedPattern = /(latest|preview|experimental|auto)$/i;
  if (unpinnedPattern.test(requestedModel.trim())) {
    return {
      ok: false,
      reason: `Unpinned model alias "${requestedModel}" rejected; use pinned version "${PRODUCTION_CONFIG.pinnedModels.primaryModel}".`,
    };
  }
  return { ok: true, reason: `Model "${requestedModel}" satisfies pinned-version policy.` };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export class ProductionOpsMonitor {
  private readonly samples: RunTelemetrySample[] = [];
  private killSwitchActive: boolean;
  private killSwitchReason: string;
  private killSwitchUpdatedAt: string;
  private readonly feedbackPath: string;
  private readonly dlqPath: string;

  constructor(opts?: { feedbackPath?: string; dlqPath?: string }) {
    this.killSwitchActive = process.env.STORYTELLER_KILL_SWITCH === "true";
    this.killSwitchReason = this.killSwitchActive ? "Enabled via STORYTELLER_KILL_SWITCH env var" : "Normal operation";
    this.killSwitchUpdatedAt = new Date().toISOString();
    this.feedbackPath = opts?.feedbackPath ?? path.join(process.cwd(), "data", "feedback", "user-feedback.jsonl");
    this.dlqPath = opts?.dlqPath ?? path.join(process.cwd(), "data", "dlq", "workflow-dlq.jsonl");
  }

  isKillSwitchActive(): boolean {
    return this.killSwitchActive || process.env.STORYTELLER_KILL_SWITCH === "true";
  }

  setKillSwitch(active: boolean, reason: string): { active: boolean; reason: string; updatedAt: string } {
    this.killSwitchActive = active;
    this.killSwitchReason = reason;
    this.killSwitchUpdatedAt = new Date().toISOString();
    return {
      active: this.killSwitchActive,
      reason: this.killSwitchReason,
      updatedAt: this.killSwitchUpdatedAt,
    };
  }

  recordRun(sample: Omit<RunTelemetrySample, "timestamp">): void {
    this.samples.push({
      timestamp: new Date().toISOString(),
      ...sample,
    });
    if (this.samples.length > 500) {
      this.samples.shift();
    }
  }

  recordUserFeedback(entry: Omit<UserFeedbackEntry, "timestamp">): UserFeedbackEntry {
    const full: UserFeedbackEntry = {
      timestamp: new Date().toISOString(),
      levelId: entry.levelId,
      traceId: entry.traceId,
      rating: entry.rating,
      comment: entry.comment.slice(0, 500),
    };
    fs.mkdirSync(path.dirname(this.feedbackPath), { recursive: true });
    fs.appendFileSync(this.feedbackPath, JSON.stringify(full) + "\n", "utf8");
    return full;
  }

  private countJsonlLines(filePath: string): number {
    if (!fs.existsSync(filePath)) return 0;
    const content = fs.readFileSync(filePath, "utf8").trim();
    return content ? content.split(/\r?\n/).length : 0;
  }

  getHealthReport(): OpsHealthReport {
    const totalRuns = this.samples.length;
    const successes = this.samples.filter((s) => s.success).length;
    const latencies = this.samples.map((s) => s.latencyMs);
    const successRatePct = totalRuns === 0 ? 100 : Number(((successes / totalRuns) * 100).toFixed(1));
    const p50LatencyMs = percentile(latencies, 50);
    const p95LatencyMs = percentile(latencies, 95);
    const avgCostPerRunUsd =
      totalRuns === 0
        ? 0
        : Number((this.samples.reduce((s, x) => s + x.costUsd, 0) / totalRuns).toFixed(6));
    const avgRubricScore =
      totalRuns === 0
        ? 100
        : Number((this.samples.reduce((s, x) => s + x.rubricScore, 0) / totalRuns).toFixed(1));

    const driftAlertActive = totalRuns > 0 && avgRubricScore < PRODUCTION_CONFIG.slos.minRollingRubricScore;
    const sloViolated =
      (totalRuns > 0 && p95LatencyMs > PRODUCTION_CONFIG.slos.maxP95LatencyMs) ||
      avgCostPerRunUsd > PRODUCTION_CONFIG.slos.maxAvgCostPerRunUsd ||
      successRatePct < PRODUCTION_CONFIG.slos.minSuccessRatePct ||
      driftAlertActive;

    const status: OpsHealthReport["status"] = this.isKillSwitchActive()
      ? "PAUSED_BY_KILL_SWITCH"
      : sloViolated
        ? "SLO_WARNING"
        : "HEALTHY";

    return {
      service: PRODUCTION_CONFIG.serviceName,
      version: PRODUCTION_CONFIG.serviceVersion,
      owner: `${PRODUCTION_CONFIG.owner.name} (${PRODUCTION_CONFIG.owner.handle})`,
      status,
      killSwitch: {
        active: this.isKillSwitchActive(),
        reason: this.killSwitchReason,
        updatedAt: this.killSwitchUpdatedAt,
      },
      pinnedModels: PRODUCTION_CONFIG.pinnedModels,
      pinnedPrompts: PRODUCTION_CONFIG.pinnedPrompts,
      slos: PRODUCTION_CONFIG.slos,
      metrics: {
        totalRuns,
        successRatePct,
        p50LatencyMs,
        p95LatencyMs,
        avgCostPerRunUsd,
        avgRubricScore,
        driftAlertActive,
        dlqCount: this.countJsonlLines(this.dlqPath),
        feedbackCount: this.countJsonlLines(this.feedbackPath),
      },
      rollback: PRODUCTION_CONFIG.rollback,
    };
  }
}
