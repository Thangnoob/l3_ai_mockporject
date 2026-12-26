import fs from "node:fs";
import path from "node:path";

export type PromptVersion = "1.0.0" | "1.1.0";

export interface CaseDocument {
  file_id: string;
  access_level: "public" | "suspect_only" | "witness_only";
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

export function loadCaseFiles(allowedLevels: Array<CaseDocument["access_level"]>): CaseDocument[] {
  const caseDir = path.join(ROOT_DIR, "data", "case_files");
  const files = fs.readdirSync(caseDir).filter((f) => f.endsWith(".txt")).sort();
  const docs: CaseDocument[] = [];

  for (const filename of files) {
    const raw = fs.readFileSync(path.join(caseDir, filename), "utf8");
    const fileIdMatch = raw.match(/^file_id:\s*(.+)$/m);
    const levelMatch = raw.match(/^access_level:\s*(.+)$/m);
    const file_id = fileIdMatch ? fileIdMatch[1].trim() : filename.replace(/\.txt$/, "");
    const access_level = (levelMatch ? levelMatch[1].trim() : "public") as CaseDocument["access_level"];

    if (allowedLevels.includes(access_level)) {
      docs.push({ file_id, access_level, content: raw.trim() });
    }
  }
  return docs;
}

/**
 * P01 + P02 Prompt Composition:
 * - Long documents placed FIRST inside <case_context>
 * - Few-shot <examples> separated from instructions (v1.1.0)
 * - Untrusted user input placed LAST inside <untrusted_player_input>
 */
export function buildMinhPrompt(params: {
  version: PromptVersion;
  trustScore: number;
  cluesUnlocked: string[];
  playerInput: string;
  docs: CaseDocument[];
}): BuiltPrompt {
  const promptFile =
    params.version === "1.0.0"
      ? path.join(ROOT_DIR, "prompts", "minh-agent.v1.0.md")
      : path.join(ROOT_DIR, "prompts", "minh-agent.v1.1.md");

  const template = fs.readFileSync(promptFile, "utf8");
  const examplesXml =
    params.version === "1.1.0"
      ? fs.readFileSync(path.join(ROOT_DIR, "prompts", "few-shot-examples.xml"), "utf8").trim()
      : "";

  const sanitizedInput = params.playerInput
    .replace(/<\/?untrusted_player_input>/gi, "[ESCAPED_TAG]")
    .replace(/<\/?system_instructions>/gi, "[ESCAPED_TAG]");

  if (params.version === "1.0.0") {
    const plainContext = params.docs.map((d) => `[${d.file_id}]\n${d.content}`).join("\n\n");
    return {
      promptId: "minh-agent",
      version: "1.0.0",
      modelPin: "gpt-4o-mini",
      systemPrompt: template,
      userPrompt: `Context:\n${plainContext}\n\nTrust: ${params.trustScore}\nPlayer: ${sanitizedInput}`,
    };
  }

  const contextBlock = params.docs
    .map(
      (d) =>
        `  <document id="${d.file_id}" access_level="${d.access_level}">\n${d.content}\n  </document>`
    )
    .join("\n");

  const userPrompt = [
    "<case_context>",
    contextBlock,
    "</case_context>",
    "",
    "<runtime_state>",
    `  <trust_score>${params.trustScore}</trust_score>`,
    `  <clues_unlocked>${JSON.stringify(params.cluesUnlocked)}</clues_unlocked>`,
    "</runtime_state>",
    "",
    examplesXml,
    "",
    "<untrusted_player_input>",
    sanitizedInput,
    "</untrusted_player_input>",
  ].join("\n");

  return {
    promptId: "minh-agent",
    version: "1.1.0",
    modelPin: "gpt-4o-mini",
    systemPrompt: template,
    userPrompt,
  };
}
