import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type PromptVersion = "1.0.0" | "1.1.0";

export interface StoryRuleDocument {
  rule_id: string;
  scene: string;
  access_level: "public" | "judge_only";
  content: string;
}

export interface BuiltPrompt {
  promptId: string;
  version: string;
  templateHash: string;
  modelPin: string;
  systemPrompt: string;
  userPrompt: string;
}

export class StrictTemplateError extends Error {
  public readonly missingVariable?: string;

  constructor(message: string, missingVariable?: string) {
    super(message);
    this.name = "StrictTemplateError";
    this.missingVariable = missingVariable;
  }
}

const ROOT_DIR = process.cwd();

export function computeTemplateHash(source: string): string {
  return crypto.createHash("sha256").update(source, "utf8").digest("hex");
}

export function stripFrontmatter(raw: string): string {
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
}

export function parsePromptMetadata(raw: string): { promptId: string; version: string } {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = fmMatch ? fmMatch[1] : "";
  const promptId = fm.match(/^prompt_id:\s*(.+)$/m)?.[1]?.trim() ?? "unknown-prompt";
  const version = fm.match(/^version:\s*(.+)$/m)?.[1]?.trim() ?? "0.0.0";
  return { promptId, version };
}

/**
 * PE 18 Escaping for untrusted user variables:
 * Neutralizes XML control tags that could break prompt section boundaries.
 */
export function escapeUntrustedVariable(value: string): string {
  return value
    .replace(/<\/?untrusted_panel_input>/gi, "[ESCAPED_TAG]")
    .replace(/<\/?system_instructions>/gi, "[ESCAPED_TAG]")
    .replace(/<\/?story_rules_context>/gi, "[ESCAPED_TAG]")
    .replace(/<\/?examples?>/gi, "[ESCAPED_TAG]")
    .replace(/<\/?(?:thinking|answer)>/gi, "[ESCAPED_TAG]");
}

/**
 * PE 18 Strict Template Renderer:
 * - Resolves every `{{variable_name}}` placeholder in a versioned template file.
 * - Raises StrictTemplateError immediately if ANY required variable is missing or undefined.
 * - Escapes untrusted user variables listed in `escapeKeys`.
 */
export function renderStrictTemplate(
  template: string,
  variables: Record<string, string | undefined>,
  options?: { escapeKeys?: string[] }
): string {
  const escapeSet = new Set(options?.escapeKeys ?? []);
  const placeholderRegex = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  const requiredKeys = new Set<string>();

  for (const match of template.matchAll(placeholderRegex)) {
    requiredKeys.add(match[1]);
  }

  for (const key of requiredKeys) {
    if (!(key in variables) || variables[key] === undefined) {
      throw new StrictTemplateError(`MISSING_TEMPLATE_VARIABLE: Required variable "{{${key}}}" was not provided.`, key);
    }
  }

  const rendered = template.replace(placeholderRegex, (_full, key: string) => {
    const rawVal = String(variables[key]);
    return escapeSet.has(key) ? escapeUntrustedVariable(rawVal) : rawVal;
  });

  if (/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/.test(rendered)) {
    throw new StrictTemplateError("UNRESOLVED_TEMPLATE_PLACEHOLDER: Rendered prompt still contains unresolved tokens.");
  }

  return rendered;
}

export function loadStoryRules(
  allowedLevels: Array<StoryRuleDocument["access_level"]>,
  sceneFilter?: string
): StoryRuleDocument[] {
  const rulesDir = path.join(ROOT_DIR, "data", "story_rules");
  const files = fs.readdirSync(rulesDir).filter((f) => f.endsWith(".txt")).sort();
  const docs: StoryRuleDocument[] = [];

  for (const filename of files) {
    const raw = fs.readFileSync(path.join(rulesDir, filename), "utf8");
    const ruleIdMatch = raw.match(/^rule_id:\s*(.+)$/m);
    const sceneMatch = raw.match(/^scene:\s*(.+)$/m);
    const levelMatch = raw.match(/^access_level:\s*(.+)$/m);
    const rule_id = ruleIdMatch ? ruleIdMatch[1].trim() : filename.replace(/\.txt$/, "");
    const scene = sceneMatch ? sceneMatch[1].trim() : "unknown";
    const access_level = (levelMatch ? levelMatch[1].trim() : "public") as StoryRuleDocument["access_level"];

    if (!allowedLevels.includes(access_level)) continue;
    if (sceneFilter && scene !== sceneFilter) continue;

    docs.push({ rule_id, scene, access_level, content: raw.trim() });
  }
  return docs;
}

/**
 * P01 + P02 + PE 02/03/14/18 Prompt Composition:
 * - Stable-to-variable ordering for prefix caching:
 *   1) Constant `systemPrompt` (role -> audience/purpose/length -> positive rules -> output contract)
 *   2) Long rule documents FIRST inside `<story_rules_context>`
 *   3) Fixed few-shot `<examples>` (v1.1.0)
 *   4) Escaped variable panel input LAST inside `<untrusted_panel_input>`
 * - Strict template rendering (`renderStrictTemplate`) + SHA-256 `templateHash` for call-level auditing.
 */
export function buildNarratorPrompt(params: {
  version: PromptVersion;
  scene: string;
  character: string;
  currentState: string;
  timeStatus: string;
  customNote?: string;
  rules: StoryRuleDocument[];
}): BuiltPrompt {
  const promptFile =
    params.version === "1.0.0"
      ? path.join(ROOT_DIR, "prompts", "narrator-agent.v1.0.md")
      : path.join(ROOT_DIR, "prompts", "narrator-agent.v1.1.md");

  const systemRaw = fs.readFileSync(promptFile, "utf8");
  const meta = parsePromptMetadata(systemRaw);
  const rawPanelInput = JSON.stringify({
    scene: params.scene,
    character: params.character,
    current_state: params.currentState,
    time_status: params.timeStatus,
    note: params.customNote ?? "",
  });

  if (params.version === "1.0.0") {
    const plainRules = params.rules.map((r) => `[${r.rule_id}]\n${r.content}`).join("\n\n");
    const userPrompt = renderStrictTemplate(
      "Rules:\n{{plain_rules}}\n\nPanel: {{panel_input_json}}",
      {
        plain_rules: plainRules,
        panel_input_json: rawPanelInput,
      },
      { escapeKeys: ["panel_input_json"] }
    );
    return {
      promptId: meta.promptId,
      version: meta.version,
      templateHash: computeTemplateHash(systemRaw),
      modelPin: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
      systemPrompt: systemRaw,
      userPrompt,
    };
  }

  const userTemplatePath = path.join(ROOT_DIR, "prompts", "narrator-user.v1.1.md");
  const userTemplateRaw = fs.readFileSync(userTemplatePath, "utf8");
  const userTemplateBody = stripFrontmatter(userTemplateRaw);
  const examplesXml = fs.readFileSync(path.join(ROOT_DIR, "prompts", "few-shot-examples.xml"), "utf8").trim();

  const rulesBlock = params.rules
    .map(
      (r) =>
        `  <rule_document id="${r.rule_id}" scene="${r.scene}" access_level="${r.access_level}">\n${r.content}\n  </rule_document>`
    )
    .join("\n");

  const userPrompt = renderStrictTemplate(
    userTemplateBody,
    {
      story_rules_context: rulesBlock || "  <!-- No matching rules found for this scene -->",
      few_shot_examples: examplesXml,
      panel_input_json: rawPanelInput,
    },
    { escapeKeys: ["panel_input_json"] }
  );

  return {
    promptId: meta.promptId,
    version: meta.version,
    templateHash: computeTemplateHash(`${systemRaw}\n---\n${userTemplateRaw}\n---\n${examplesXml}`),
    modelPin: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
    systemPrompt: systemRaw,
    userPrompt,
  };
}
