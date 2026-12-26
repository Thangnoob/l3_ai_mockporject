import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { evaluateToolPermission, scrubCredentials, type CallerRole } from "./permissions.ts";
import { validateToolCall } from "./tool-schemas.ts";

export interface McpToolTrace {
  toolName: string;
  argsRedacted: string;
  hostDecision: string;
  isError: boolean;
  responsePreview: string;
  latencyMs: number;
}

export class DetectiveMcpClient {
  private client: Client;
  private transport: StdioClientTransport | null = null;
  private actorRole: CallerRole;
  private stateFilePath?: string;
  public readonly traces: McpToolTrace[] = [];

  constructor(options: { actorRole: CallerRole; stateFilePath?: string }) {
    this.actorRole = options.actorRole;
    this.stateFilePath = options.stateFilePath;
    this.client = new Client(
      { name: `lab4-host-client-${options.actorRole}`, version: "1.0.0" },
      { capabilities: {} }
    );
  }

  async connect(): Promise<void> {
    const serverScript = path.join(process.cwd(), "src", "mcp", "server.ts");
    const tsxBin = path.join(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsx.cmd" : "tsx"
    );

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === "string") env[k] = v;
    }
    env.MCP_ACTOR_ROLE = this.actorRole;
    if (this.stateFilePath) {
      env.LAB4_STATE_FILE = this.stateFilePath;
    }

    this.transport = new StdioClientTransport({
      command: tsxBin,
      args: [serverScript],
      env,
      stderr: "pipe",
    });

    await this.client.connect(this.transport);
  }

  async listTools() {
    return this.client.listTools();
  }

  async listResources() {
    return this.client.listResources();
  }

  async listPrompts() {
    return this.client.listPrompts();
  }

  async readResource(uri: string) {
    return this.client.readResource({ uri });
  }

  /**
   * Host-side validation + allow/ask/deny gate BEFORE calling MCP Server (defense-in-depth).
   */
  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    opts?: { humanApproved?: boolean; bypassHostCheckForServerTest?: boolean }
  ): Promise<{ isError: boolean; data: Record<string, unknown>; hostDecision: string }> {
    const started = Date.now();
    const redactedArgs = scrubCredentials(JSON.stringify(args));

    // Host-side schema validation (can be bypassed explicitly only when testing server-side enforcement)
    if (!opts?.bypassHostCheckForServerTest) {
      const schemaCheck = validateToolCall(toolName, args);
      if (!schemaCheck.ok) {
        const resp = { is_error: true, error: schemaCheck.error };
        this.traces.push({
          toolName,
          argsRedacted: redactedArgs,
          hostDecision: "schema_invalid",
          isError: true,
          responsePreview: scrubCredentials(JSON.stringify(resp)),
          latencyMs: Date.now() - started,
        });
        return { isError: true, data: resp, hostDecision: "schema_invalid" };
      }

      const perm = evaluateToolPermission({
        toolName,
        args,
        actorRole: this.actorRole,
        humanApproved: opts?.humanApproved,
      });

      if (perm.decision !== "allow") {
        const resp = {
          is_error: true,
          decision: perm.decision,
          rule_id: perm.ruleId,
          error: perm.reason,
        };
        this.traces.push({
          toolName,
          argsRedacted: redactedArgs,
          hostDecision: perm.decision,
          isError: true,
          responsePreview: scrubCredentials(JSON.stringify(resp)),
          latencyMs: Date.now() - started,
        });
        return { isError: true, data: resp, hostDecision: perm.decision };
      }
    }

    const result = await this.client.callTool({
      name: toolName,
      arguments: args,
      _meta: opts?.humanApproved ? { humanApproved: true } : undefined,
    });

    const firstContent = Array.isArray(result.content) ? result.content[0] : undefined;
    const rawText =
      firstContent && typeof firstContent === "object" && "text" in firstContent
        ? String(firstContent.text)
        : "{}";

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = { raw: rawText };
    }

    const isError = Boolean(result.isError || parsed.is_error);
    this.traces.push({
      toolName,
      argsRedacted: redactedArgs,
      hostDecision: opts?.bypassHostCheckForServerTest ? "server_enforced" : "allow",
      isError,
      responsePreview: scrubCredentials(rawText.slice(0, 240)),
      latencyMs: Date.now() - started,
    });

    return {
      isError,
      data: parsed,
      hostDecision: opts?.bypassHostCheckForServerTest ? "server_enforced" : "allow",
    };
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
