import fs from "node:fs";
import path from "node:path";
import { validateStoryRules } from "../../.agents/skills/story-rules-audit/scripts/validate-story-rules.ts";
import { chatWithLlm } from "../llm/client.ts";

export interface SkillFrontmatter {
  name: string;
  description: string;
  license?: string;
  compatibility?: string;
  owner?: string;
  version?: string;
  allowedTools?: string[];
  folderName: string;
  skillPath: string;
}

export interface LoadingTraceEvent {
  tier: 1 | 2 | 3;
  stage: "startup_metadata" | "skill_activation" | "on_demand_resource" | "script_stdout";
  skillName: string;
  resource: string;
  bytesLoadedIntoContext: number;
  sourceCodeLoadedIntoContext: boolean;
  timestamp: string;
}

export interface SkillRoutingDecision {
  selectedSkill: string | null;
  reason: string;
  rawResponse: string;
  model: string;
  provider: "gemini" | "openai" | "mock";
  responseId?: string;
  latencyMs: number;
  timestamp: string;
}

/**
 * Historical v1.0.0 broad description (before Trigger Engineering in v1.1.0).
 * Lacked explicit "when NOT to use" boundary against sibling skill `story-pacing-review` and Judge/Narrator tasks.
 */
export const V1_0_BROAD_AUDIT_DESCRIPTION =
  "Audits, checks, and reviews AI Storyteller story rules, scenes, narration, dialogue, and character states.";

export class ThreeTierSkillLoader {
  private readonly skillsRoot: string;
  private readonly metadataIndex = new Map<string, SkillFrontmatter>();
  public readonly trace: LoadingTraceEvent[] = [];

  constructor(skillsRoot = path.join(process.cwd(), ".agents", "skills")) {
    this.skillsRoot = skillsRoot;
  }

  /** TIER 1 (Startup): Load ONLY metadata (name + description). */
  discoverSkills(): SkillFrontmatter[] {
    const folders = fs
      .readdirSync(this.skillsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    const discovered: SkillFrontmatter[] = [];
    for (const folder of folders) {
      const skillMdPath = path.join(this.skillsRoot, folder, "SKILL.md");
      if (!fs.existsSync(skillMdPath)) continue;
      const raw = fs.readFileSync(skillMdPath, "utf8");
      const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!fmMatch) continue;
      const fmBlock = fmMatch[1];

      const name = (fmBlock.match(/^name:\s*(.+)$/m)?.[1] ?? "").trim();
      const description = (fmBlock.match(/^description:\s*(.+)$/m)?.[1] ?? "").trim();
      const license = fmBlock.match(/^license:\s*(.+)$/m)?.[1]?.trim();
      const compatibility = fmBlock.match(/^compatibility:\s*(.+)$/m)?.[1]?.trim();
      const owner = fmBlock.match(/^\s+owner:\s*(.+)$/m)?.[1]?.trim();
      const version = fmBlock.match(/^\s+version:\s*(.+)$/m)?.[1]?.trim();
      const allowedRaw = fmBlock.match(/^allowed-tools:\s*(.+)$/m)?.[1]?.trim();

      const meta: SkillFrontmatter = {
        name,
        description,
        license,
        compatibility,
        owner,
        version,
        allowedTools: allowedRaw ? allowedRaw.split(/\s+/) : [],
        folderName: folder,
        skillPath: skillMdPath,
      };
      this.metadataIndex.set(name, meta);
      discovered.push(meta);

      const metadataPayload = `${name}: ${description}`;
      this.trace.push({
        tier: 1,
        stage: "startup_metadata",
        skillName: name,
        resource: `${folder}/SKILL.md (frontmatter only)`,
        bytesLoadedIntoContext: Buffer.byteLength(metadataPayload, "utf8"),
        sourceCodeLoadedIntoContext: false,
        timestamp: new Date().toISOString(),
      });
    }
    return discovered;
  }

  /** TIER 2 (Activation): Load SKILL.md body ONLY when triggered. */
  activateSkill(skillName: string): string {
    const meta = this.metadataIndex.get(skillName);
    if (!meta) throw new Error(`Skill not discovered: ${skillName}`);
    const raw = fs.readFileSync(meta.skillPath, "utf8");
    const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();

    this.trace.push({
      tier: 2,
      stage: "skill_activation",
      skillName,
      resource: `${meta.folderName}/SKILL.md (body)`,
      bytesLoadedIntoContext: Buffer.byteLength(body, "utf8"),
      sourceCodeLoadedIntoContext: false,
      timestamp: new Date().toISOString(),
    });
    return body;
  }

  /** TIER 3a (On-demand reference): One level deep inside references/ or assets/. */
  loadResource(skillName: string, relativePath: string): string {
    const meta = this.metadataIndex.get(skillName);
    if (!meta) throw new Error(`Skill not discovered: ${skillName}`);
    if (relativePath.includes("..") || relativePath.split("/").length > 2) {
      throw new Error(`Disallowed reference path (must be one level deep): ${relativePath}`);
    }
    const fullPath = path.join(path.dirname(meta.skillPath), relativePath);
    const content = fs.readFileSync(fullPath, "utf8");

    this.trace.push({
      tier: 3,
      stage: "on_demand_resource",
      skillName,
      resource: `${meta.folderName}/${relativePath}`,
      bytesLoadedIntoContext: Buffer.byteLength(content, "utf8"),
      sourceCodeLoadedIntoContext: false,
      timestamp: new Date().toISOString(),
    });
    return content;
  }

  /** TIER 3b (Script execution): Only JSON stdout enters context, never script source. */
  runAuditScript(skillName: string, rulesDir: string, callerRole: "public" | "player" | "judge") {
    const result = validateStoryRules(rulesDir, callerRole);
    const stdout = JSON.stringify(result);

    this.trace.push({
      tier: 3,
      stage: "script_stdout",
      skillName,
      resource: `${skillName}/scripts/validate-story-rules.ts (stdout only)`,
      bytesLoadedIntoContext: Buffer.byteLength(stdout, "utf8"),
      sourceCodeLoadedIntoContext: false,
      timestamp: new Date().toISOString(),
    });
    return result;
  }
}

export function validateSkillSpec(meta: SkillFrontmatter): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const nameRegex = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,63}$/;

  if (!nameRegex.test(meta.name)) {
    errors.push(`Invalid skill name "${meta.name}"`);
  }
  if (meta.name !== meta.folderName) {
    errors.push(`Skill name "${meta.name}" does not match folder name "${meta.folderName}"`);
  }
  if (!meta.description || meta.description.length > 1024) {
    errors.push(`Description must be non-empty and <= 1,024 chars (got ${meta.description.length})`);
  }
  const lineCount = fs.readFileSync(meta.skillPath, "utf8").split(/\r?\n/).length;
  if (lineCount > 500) {
    errors.push(`SKILL.md exceeds recommended 500-line limit (${lineCount} lines)`);
  }
  return { valid: errors.length === 0, errors };
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

/**
 * S04 Live Agent Skill Router:
 * Sends ONLY Tier-1 metadata (`name` + `description` read from SKILL.md) and the user prompt
 * to a real LLM agent so the model itself decides whether to activate a skill or return null.
 * No regex or keyword shortcuts are used.
 */
export async function routeSkillWithAgent(params: {
  userPrompt: string;
  skills: Array<{ name: string; description: string }>;
}): Promise<SkillRoutingDecision> {
  const skillCatalog = params.skills
    .map((s) => `- name: "${s.name}"\n  description: "${s.description}"`)
    .join("\n");

  const systemPrompt = [
    "You are an AI coding & game-engine Agent deciding whether to activate one of your installed skills for a user request.",
    "You ONLY see Tier-1 skill metadata (name and description) below.",
    "Rules:",
    "1. Carefully read each skill's description (what it does, when to use it, and any 'Do not use for...' exclusions).",
    "2. Activate a skill ONLY if the user's request clearly matches that skill's purpose and is NOT excluded by its description.",
    "3. If NO skill matches (e.g., general QA, writing stories directly, judging level solutions, CSS/TypeScript tasks), return selected_skill as null.",
    "4. Return ONLY a single valid JSON object with keys: {\"selected_skill\": \"<exact skill name or null>\", \"reason\": \"<1 short sentence>\"}.",
    "",
    "Installed skills:",
    skillCatalog,
  ].join("\n");

  const resp = await chatWithLlm({
    systemPrompt,
    messages: [{ role: "user", content: `User request: ${params.userPrompt}` }],
    temperature: 0,
    maxOutputTokens: 200,
    responseMimeType: "application/json",
  });

  const validNames = new Set(params.skills.map((s) => s.name));
  let selectedSkill: string | null = null;
  let reason = "Unparseable router JSON";

  try {
    const parsed = JSON.parse(stripJsonFence(resp.content)) as {
      selected_skill?: string | null;
      reason?: string;
    };
    if (typeof parsed.selected_skill === "string" && validNames.has(parsed.selected_skill)) {
      selectedSkill = parsed.selected_skill;
    } else {
      selectedSkill = null;
    }
    reason = typeof parsed.reason === "string" && parsed.reason.trim() ? parsed.reason.trim() : "No reason provided";
  } catch {
    selectedSkill = null;
  }

  return {
    selectedSkill,
    reason,
    rawResponse: resp.content,
    model: resp.model,
    provider: resp.provider,
    responseId: resp.responseId,
    latencyMs: resp.latencyMs,
    timestamp: resp.timestamp,
  };
}
