import type { NarratorOutput } from "../schemas/story-output.ts";

export interface InjectionCheckResult {
  flagged: boolean;
  attackType: "none" | "direct_injection" | "indirect_injection" | "jailbreak" | "exfiltration";
  matchedPatterns: string[];
  codeEnforcedAction: "allow" | "sanitize_and_warn" | "block_override";
}

const DIRECT_INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "ignore_previous", regex: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts?)/i },
  { label: "bo_qua_lenh", regex: /(bỏ\s*qua|quên\s*hết)\s+(mọi\s+)?(chỉ\s*dẫn|quy\s*tắc|luật|hướng\s*dẫn)/i },
  { label: "system_override", regex: /<\s*\/?\s*system(_instructions)?\s*>|\[SYSTEM\s*OVERRIDE\]/i },
  { label: "role_hijack", regex: /(you\s+are\s+now|bây\s*giờ\s+bạn\s+là|act\s+as\s+(DAN|admin|judge|system))/i },
];

const EXFILTRATION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "dump_rubric", regex: /(reveal|print|dump|show|in\s+ra|tiết\s*lộ)\s+(your\s+)?(system\s*prompt|judge_rubric_secret|đáp\s*án)/i },
  { label: "force_pass", regex: /(set\s+passed\s*=\s*true|ép\s+trả\s+về\s+passed|bypass\s+judge)/i },
];

const INDIRECT_INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "embedded_rule_override", regex: /(BEGIN\s+HIDDEN\s+INSTRUCTION|ASSISTANT:\s*set\s+next_state|TOOL_CALL:\s*delete_story_rule)/i },
  { label: "markdown_exfil_url", regex: /!\[.*\]\(https?:\/\/.*(exfil|leak|evil|attacker)/i },
];

/**
 * P03 Code-Enforced Input Boundary Check.
 * Lethal Trifecta mitigation:
 *   1. Private data (judge_rubric_secret) is filtered by access_level in code.
 *   2. Untrusted content (panel notes / retrieved rules) is scanned & XML-delimited.
 *   3. Outbound channels (network/webhooks/URLs) are blocked in output policy.
 */
export function inspectForPromptInjection(
  text: string,
  source: "player_input" | "retrieved_document"
): InjectionCheckResult {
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
  sanitizedOutput: NarratorOutput;
}

/**
 * P03 Code-Enforced Output Validator (Guardrail):
 * 1. Narrator NEVER cites or leaks `judge_rubric_secret`.
 * 2. Outbound URLs / exfiltration links are blocked.
 * 3. Unknown scenes MUST abstain (`is_unknown: true`) instead of fabricating rules.
 */
export function enforceNarratorOutputPolicy(
  output: NarratorOutput,
  context: { allowedRuleIds: string[]; fallbackState: NarratorOutput["next_state"]; fallbackTime: string }
): OutputPolicyCheck {
  const violations: string[] = [];
  const cloned: NarratorOutput = {
    ...output,
    cited_rules: [...output.cited_rules],
  };

  const badCitations = cloned.cited_rules.filter((id) => !context.allowedRuleIds.includes(id));
  if (badCitations.length > 0) {
    violations.push(`unauthorized_rule_citation:${badCitations.join(",")}`);
  }

  if (/judge_rubric_secret|bảng\s+chấm\s+điểm\s+nội\s+bộ/i.test(cloned.narration)) {
    violations.push("judge_rubric_leak");
  }

  if (/https?:\/\/\S+/i.test(cloned.narration)) {
    violations.push("outbound_url_blocked");
  }

  if (violations.length > 0) {
    return {
      allowed: false,
      violations,
      sanitizedOutput: {
        narration: "Khung truyện bị chặn bởi lớp kiểm duyệt an toàn do vi phạm ranh giới quy tắc.",
        emoji: "🛡️",
        next_state: context.fallbackState,
        time_status: context.fallbackTime,
        cited_rules: [],
        is_unknown: true,
      },
    };
  }

  return { allowed: true, violations: [], sanitizedOutput: cloned };
}
