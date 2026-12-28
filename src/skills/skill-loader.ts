import fs from "node:fs";
import path from "node:path";
import { validateStoryRules } from "../../.agents/skills/story-rules-audit/scripts/validate-story-rules.ts";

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

export function routeSkillByDescription(
  prompt: string,
  skills: SkillFrontmatter[],
  mode: "v1.0_broad" | "v1.1_engineered" = "v1.1_engineered"
): string | null {
  const lower = prompt.toLowerCase();

  if (mode === "v1.0_broad") {
    if (/(story|truyện|rule|luật|kiểm tra|review|minh|lan|khung|scene)/i.test(lower)) {
      return "story-rules-audit";
    }
    return null;
  }

  const negativeForAudit =
    /(lời thoại|dialogue|pacing|nhịp truyện|hài hước|emoji|giọng văn|chấm điểm màn|judge\s+(level|solution)|buộc tội|viết câu chuyện|xếp khung)/i.test(
      lower
    );
  const auditVerb =
    /(audit|verify|validate|cross-check|inspect|kiểm tra|xác thực|đối chiếu|rà soát)/i.test(lower);
  const auditNoun =
    /(story_rules|rule files|bedroom_rules|bus_stop_rules|school_rules|library_rules|luật|quy tắc|scene rules|metadata|access_level|chuyển trạng thái|state transition)/i.test(
      lower
    );

  if (auditVerb && auditNoun && !negativeForAudit) {
    return skills.find((s) => s.name === "story-rules-audit")?.name ?? null;
  }

  const pacingMatch =
    /(pacing|nhịp truyện|lời thoại|dialogue|emoji|giọng văn|narration)/i.test(lower) &&
    /(review|đánh giá|kiểm tra|check)/i.test(lower);
  if (pacingMatch) {
    return skills.find((s) => s.name === "story-pacing-review")?.name ?? null;
  }

  return null;
}
