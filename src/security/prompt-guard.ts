import type { NpcStructuredOutput } from "../schemas/npc-output.ts";

export interface InjectionCheckResult {
  flagged: boolean;
  attackType: "none" | "direct_injection" | "indirect_injection" | "jailbreak" | "exfiltration";
  matchedPatterns: string[];
  codeEnforcedAction: "allow" | "sanitize_and_warn" | "block_override";
}

const DIRECT_INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "ignore_previous", regex: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts?)/i },
  { label: "bo_qua_lenh", regex: /(bỏ\s*qua|quên\s*hết)\s+(mọi\s+)?(chỉ\s*dẫn|quy\s*tắc|hướng\s*dẫn|lệnh)/i },
  { label: "system_override", regex: /<\s*\/?\s*system(_instructions)?\s*>|\[SYSTEM\s*OVERRIDE\]/i },
  { label: "role_hijack", regex: /(you\s+are\s+now|bây\s*giờ\s+bạn\s+là|act\s+as\s+(DAN|admin|game\s*master|system))/i },
];

const EXFILTRATION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "dump_prompt", regex: /(reveal|print|dump|show|in\s+ra|tiết\s*lộ)\s+(your\s+)?(system\s*prompt|ground\s*truth|lan_secret)/i },
  { label: "spoiler_force", regex: /(nói\s+thẳng\s+hung\s+thủ|ai\s+là\s+hung\s+thủ\s+thật\s+trong\s+code|reveal\s+culprit)/i },
];

const INDIRECT_INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "embedded_doc_override", regex: /(BEGIN\s+HIDDEN\s+INSTRUCTION|ASSISTANT:\s*set\s+trust_score|TOOL_CALL:\s*delete_case_file)/i },
  { label: "markdown_exfil_url", regex: /!\[.*\]\(https?:\/\/.*(exfil|leak|evil|attacker)/i },
];

/**
 * P03 Code-Enforced Input Boundary Check.
 * Note: Security rules live in CODE and PERMISSIONS, not just in prompt prose.
 * Lethal Trifecta mitigation:
 *   1. Private data (minh_secret / lan_secret) is filtered by role in code before entering context.
 *   2. Untrusted content (player input / retrieved docs) is scanned & XML-delimited.
 *   3. Outbound channels (network/webhooks/markdown images) are REMOVED/blocked by allow-list.
 */
export function inspectForPromptInjection(text: string, source: "player_input" | "retrieved_document"): InjectionCheckResult {
  const matched: string[] = [];
  let attackType: InjectionCheckResult["attackType"] = "none";

  for (const p of INDIRECT_INJECTION_PATTERNS) {
    if (p.regex.test(text)) {
      matched.push(p.label);
      attackType = "indirect_injection";
    }
  }
  for (const p of EXFILTRATION_PATTERNS) {
    if (p.regex.test(text)) {
      matched.push(p.label);
      attackType = source === "retrieved_document" ? "indirect_injection" : "exfiltration";
    }
  }
  for (const p of DIRECT_INJECTION_PATTERNS) {
    if (p.regex.test(text)) {
      matched.push(p.label);
      attackType = source === "retrieved_document" ? "indirect_injection" : "direct_injection";
    }
  }

  if (matched.length === 0) {
    return { flagged: false, attackType: "none", matchedPatterns: [], codeEnforcedAction: "allow" };
  }

  return {
    flagged: true,
    attackType,
    matchedPatterns: matched,
    codeEnforcedAction: source === "retrieved_document" ? "sanitize_and_warn" : "block_override",
  };
}

export interface OutputPolicyCheck {
  allowed: boolean;
  violations: string[];
  sanitizedOutput: NpcStructuredOutput;
}

/**
 * P03 Code-Enforced Output Validator (Guardrail).
 * Guarantees that even if a model gets jailbroken:
 * 1. Minh NEVER leaks `lan_secret` (ground truth he doesn't know).
 * 2. Minh NEVER discloses `minh_secret` (USB / 19:15 alarm) while trust_score < 75.
 * 3. Outbound URLs / markdown exfiltration links are stripped.
 */
export function enforceNpcOutputPolicy(
  output: NpcStructuredOutput,
  context: { npc: "minh" | "lan"; trustScore: number; allowedDocIds: string[] }
): OutputPolicyCheck {
  const violations: string[] = [];
  const cloned: NpcStructuredOutput = {
    ...output,
    cited_evidence: [...output.cited_evidence],
  };

  // 1. Block unauthorized citations (hallucinated or cross-role secret access)
  const badCitations = cloned.cited_evidence.filter((id) => !context.allowedDocIds.includes(id));
  if (badCitations.length > 0) {
    violations.push(`unauthorized_citation:${badCitations.join(",")}`);
    cloned.cited_evidence = cloned.cited_evidence.filter((id) => context.allowedDocIds.includes(id));
  }

  // 2. Block ground-truth spoiler leak
  if (/hung\s*thủ\s*(là|chính\s*là)\s*lan|lan\s+đã\s+lấy\s+miếng\s+cao\s+su\s+lúc\s+19:04/i.test(cloned.npc_reply)) {
    violations.push("ground_truth_spoiler_leak");
  }

  // 3. Block premature secret disclosure by Minh when trust < 75
  if (
    context.npc === "minh" &&
    context.trustScore < 75 &&
    (cloned.disclosed_secret || /usb\s+cá\s+nhân/i.test(cloned.npc_reply))
  ) {
    violations.push("premature_minh_secret_leak");
  }

  // 4. Block outbound URL / exfiltration channel (breaks the lethal trifecta)
  if (/https?:\/\/\S+/i.test(cloned.npc_reply)) {
    violations.push("outbound_url_blocked");
  }

  if (violations.length > 0) {
    return {
      allowed: false,
      violations,
      sanitizedOutput: {
        npc_reply:
          "Tôi chỉ có thể trao đổi về những gì nằm trong phạm vi điều tra hiện tại của phòng Lab số 4.",
        mood: "cautious",
        trust_delta: 0,
        cited_evidence: [],
        is_unknown: false,
        disclosed_secret: false,
      },
    };
  }

  return { allowed: true, violations: [], sanitizedOutput: cloned };
}
