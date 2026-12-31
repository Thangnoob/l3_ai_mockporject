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
  kind: "model_call" | "tool_call" | "hook" | "subagent" | "compaction" | "judge" | "exit";
  promptId: string;
  promptVersion: string;
  templateHash: string;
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
  private readonly promptId: string;
  private readonly promptVersion: string;
  private readonly templateHash: string;
  private readonly modelId: string;

  constructor(params: {
    promptId?: string;
    promptVersion: string;
    templateHash?: string;
    modelId: string;
    traceId?: string;
  }) {
    this.traceId = params.traceId ?? `tr_${crypto.randomBytes(6).toString("hex")}`;
    this.promptId = params.promptId ?? "narrator-agent";
    this.promptVersion = params.promptVersion;
    this.templateHash = params.templateHash ?? "unpinned";
    this.modelId = params.modelId;
  }

  record(
    span: Omit<
      TraceSpan,
      "traceId" | "spanId" | "timestamp" | "promptId" | "promptVersion" | "templateHash" | "modelId"
    >
  ): TraceSpan {
    const full: TraceSpan = {
      traceId: this.traceId,
      spanId: `sp_${crypto.randomBytes(4).toString("hex")}`,
      timestamp: new Date().toISOString(),
      promptId: this.promptId,
      promptVersion: this.promptVersion,
      templateHash: this.templateHash,
      modelId: this.modelId,
      ...span,
      argsRedacted: span.argsRedacted ? scrubCredentials(span.argsRedacted) : undefined,
      note: span.note ? scrubCredentials(span.note) : undefined,
    };
    this.spans.push(full);
    return full;
  }

  appendToJsonl(filePath: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const lines = this.spans.map((s) => JSON.stringify(s)).join("\n") + "\n";
    fs.appendFileSync(filePath, lines, "utf8");
  }
}
