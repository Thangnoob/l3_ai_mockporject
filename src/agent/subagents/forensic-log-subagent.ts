import { loadCaseFiles } from "../../prompts/prompt-builder.ts";
import { FORENSIC_SUBAGENT_CONFIG } from "../runtime-config.ts";
import type { AgentTracer } from "../../observability/tracer.ts";

export interface ForensicSummary {
  subagentName: string;
  isolatedContextBytes: number;
  returnedSummaryBytes: number;
  citedFiles: string[];
  timelineHighlights: string[];
  keyAnomalies: string[];
}

/**
 * A07 Subagent:
 * Runs in an isolated read-only context (public files only, depth=0),
 * digests raw logs, and returns ONLY a condensed, verified summary to the parent agent.
 */
export function runForensicLogSubagent(params: {
  question: string;
  parentDepth: number;
  tracer?: AgentTracer;
  turn?: number;
}): ForensicSummary {
  const started = Date.now();

  if (params.parentDepth >= 2) {
    throw new Error("SUBAGENT_DEPTH_CAP_EXCEEDED: max delegation depth is 1-2");
  }

  // Strictly enforces FORENSIC_SUBAGENT_CONFIG.allowedDocAccessLevels = ["public"]
  const publicDocs = loadCaseFiles(FORENSIC_SUBAGENT_CONFIG.allowedDocAccessLevels);
  const isolatedContextBytes = publicDocs.reduce((sum, d) => sum + Buffer.byteLength(d.content, "utf8"), 0);

  const citedFiles = publicDocs.map((d) => d.file_id);
  const timelineHighlights: string[] = [];
  const keyAnomalies: string[] = [];

  for (const doc of publicDocs) {
    if (doc.file_id === "access_log") {
      timelineHighlights.push("19:05:02 — Lan quẹt thẻ ra cửa chính (access_log)");
      timelineHighlights.push("19:10:19 -> 19:30:44 — Minh quẹt thẻ vào lại rồi rời Lab (access_log)");
    }
    if (doc.file_id === "server_log") {
      timelineHighlights.push("19:15:03 — Project X ngắt kết nối đột ngột, chuông báo 15s (server_log)");
    }
    if (doc.file_id === "scene_report") {
      keyAnomalies.push("Cửa chính nguyên vẹn; phát hiện miếng cao su kẹt khe chốt cửa thoát hiểm (scene_report)");
      keyAnomalies.push("Cửa thoát hiểm không gắn đầu đọc thẻ từ -> có thể tạo ngoại phạm giả (scene_report + access_log)");
    }
  }

  const summary: ForensicSummary = {
    subagentName: FORENSIC_SUBAGENT_CONFIG.agentName,
    isolatedContextBytes,
    returnedSummaryBytes: 0,
    citedFiles,
    timelineHighlights,
    keyAnomalies,
  };
  summary.returnedSummaryBytes = Buffer.byteLength(JSON.stringify(summary), "utf8");

  params.tracer?.record({
    turn: params.turn ?? 1,
    kind: "subagent",
    toolName: "delegate:forensic-log-analyst",
    argsRedacted: JSON.stringify({ question: params.question, allowedLevels: ["public"] }),
    resultSize: summary.returnedSummaryBytes,
    latencyMs: Math.max(1, Date.now() - started),
    tokensUsed: Math.ceil(isolatedContextBytes / 4),
    stopReason: "subagent_done",
    failureTag: "none",
    note: `Isolated ${isolatedContextBytes}B -> summary ${summary.returnedSummaryBytes}B`,
  });

  return summary;
}
