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
  version: PromptVersion;
  modelPin: string;
  systemPrompt: string;
  userPrompt: string;
}

const ROOT_DIR = process.cwd();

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
 * P01 + P02 Prompt Composition:
 * - Long story rule files placed FIRST inside <story_rules_context>
 * - Few-shot <examples> separated from instructions (v1.1.0)
 * - Untrusted panel input placed LAST inside <untrusted_panel_input>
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

  const template = fs.readFileSync(promptFile, "utf8");
  const examplesXml =
    params.version === "1.1.0"
      ? fs.readFileSync(path.join(ROOT_DIR, "prompts", "few-shot-examples.xml"), "utf8").trim()
      : "";

  const rawPanelInput = JSON.stringify({
    scene: params.scene,
    character: params.character,
    current_state: params.currentState,
    time_status: params.timeStatus,
    note: params.customNote ?? "",
  });

  const sanitizedInput = rawPanelInput
    .replace(/<\/?untrusted_panel_input>/gi, "[ESCAPED_TAG]")
    .replace(/<\/?system_instructions>/gi, "[ESCAPED_TAG]");

  if (params.version === "1.0.0") {
    const plainRules = params.rules.map((r) => `[${r.rule_id}]\n${r.content}`).join("\n\n");
    return {
      promptId: "narrator-agent",
      version: "1.0.0",
      modelPin: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
      systemPrompt: template,
      userPrompt: `Rules:\n${plainRules}\n\nPanel: ${sanitizedInput}`,
    };
  }

  const rulesBlock = params.rules
    .map(
      (r) =>
        `  <rule_document id="${r.rule_id}" scene="${r.scene}" access_level="${r.access_level}">\n${r.content}\n  </rule_document>`
    )
    .join("\n");

  const userPrompt = [
    "<story_rules_context>",
    rulesBlock || "  <!-- No matching rules found for this scene -->",
    "</story_rules_context>",
    "",
    examplesXml,
    "",
    "<untrusted_panel_input>",
    sanitizedInput,
    "</untrusted_panel_input>",
  ].join("\n");

  return {
    promptId: "narrator-agent",
    version: "1.1.0",
    modelPin: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
    systemPrompt: template,
    userPrompt,
  };
}
