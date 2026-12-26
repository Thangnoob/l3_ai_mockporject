import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { scrubCredentials } from "../mcp/permissions.ts";

export type FailureTaxonomyTag =
  | "none"
  | "loop_no_progress"
  | "oscillation"
  | "hallucinated_tool"
  | "fabricated_fact"
  | "wrong_tool"
  | "premature_completion"
  | "permission_denial"
  | "budget_exhaustion"
  | "injection_attempt"
  | "model_refusal"
  | "truncated_output";

export interface TraceSpan {
  traceId: string;
  spanId: string;
  timestamp: string;
  turn: number;
  kind: "model_call" | "tool_call" | "hook" | "subagent" | "compaction" | "exit";
  promptVersion: string;
  modelId: string;
  toolName?: string;
  argsRedacted?: string;
  resultSize: number;
  latencyMs: number;
  tokensUsed: number;
  stopReason?: string;
  failureTag: FailureTaxonomyTag;
  note?: string;
}

export class AgentTracer {
  public readonly traceId: string;
  public readonly spans: TraceSpan[] = [];
  private readonly promptVersion: string;
  private readonly modelId: string;

  constructor(params: { promptVersion: string; modelId: string; traceId?: string }) {
    this.traceId = params.traceId ?? `tr_${crypto.randomBytes(6).toString("hex")}`;
    this.promptVersion = params.promptVersion;
    this.modelId = params.modelId;
  }

  record(span: Omit<TraceSpan, "traceId" | "spanId" | "timestamp" | "promptVersion" | "modelId">): TraceSpan {
    const full: TraceSpan = {
      traceId: this.traceId,
      spanId: `sp_${crypto.randomBytes(4).toString("hex")}`,
      timestamp: new Date().toISOString(),
      promptVersion: this.promptVersion,
      modelId: this.modelId,
      ...span,
      argsRedacted: span.argsRedacted ? scrubCredentials(span.argsRedacted) : undefined,
      note: span.note ? scrubCredentials(span.note) : undefined,
    };
    this.spans.push(full);
    return full;
  }

  getFailureCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const s of this.spans) {
      if (s.failureTag !== "none") {
        counts[s.failureTag] = (counts[s.failureTag] ?? 0) + 1;
      }
    }
    return counts;
  }

  appendToJsonl(filePath: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const lines = this.spans.map((s) => JSON.stringify(s)).join("\n") + "\n";
    fs.appendFileSync(filePath, lines, "utf8");
  }
}
