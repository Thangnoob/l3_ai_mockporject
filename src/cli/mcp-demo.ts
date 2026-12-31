import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { StorytellerMcpClient } from "../mcp/client.ts";

/**
 * Live MCP Stdio Client -> Server Demo (T02):
 * Spawns `src/mcp/server.ts` over StdioServerTransport (JSON-RPC 2.0 via @modelcontextprotocol/sdk)
 * and exercises all 3 MCP server primitives: Tools, Resources, and Prompts, plus a denied-call check.
 */
async function main() {
  const tempState = path.join(os.tmpdir(), `storyteller-mcp-demo-${Date.now()}.json`);
  const narratorClient = new StorytellerMcpClient({ actorRole: "narrator", stateFilePath: tempState });

  console.log("=======================================================================");
  console.log("  AI STORYTELLER — LIVE MCP CLIENT <-> SERVER DEMO (stdio JSON-RPC 2.0)");
  console.log("=======================================================================\n");

  try {
    console.log("[1/5] Connecting MCP Client (role=narrator) to src/mcp/server.ts via stdio...");
    await narratorClient.connect();
    console.log("      Connected! Capability negotiation succeeded.\n");

    const toolsRes = await narratorClient.listTools();
    console.log(`[2/5] Primitive 1 — tools/list (${toolsRes.tools.length} tools discovered):`);
    for (const t of toolsRes.tools) {
      console.log(`      • ${t.name} — ${t.description}`);
    }

    const resourcesRes = await narratorClient.listResources();
    console.log(`\n[3/5] Primitive 2 — resources/list (${resourcesRes.resources.length} resources discovered):`);
    for (const r of resourcesRes.resources) {
      console.log(`      • ${r.uri} (${r.mimeType}) — ${r.name}`);
    }
    const readRes = await narratorClient.readResource("story://rules/bedroom_rules.txt");
    const firstRes = readRes.contents[0];
    const resPreview = firstRes && "text" in firstRes ? firstRes.text.split(/\r?\n/).slice(0, 6).join(" | ") : "";
    console.log(`      -> resources/read(story://rules/bedroom_rules.txt): "${resPreview}..."`);

    const promptsRes = await narratorClient.listPrompts();
    console.log(`\n[4/5] Primitive 3 — prompts/list (${promptsRes.prompts.length} prompts discovered):`);
    for (const p of promptsRes.prompts) {
      console.log(`      • ${p.name} — ${p.description}`);
    }
    const promptMsg = await narratorClient.getPrompt("narrate_panel", { scene: "bedroom" });
    const firstMsg = promptMsg.messages[0];
    const msgText =
      firstMsg && firstMsg.content && firstMsg.content.type === "text" ? firstMsg.content.text : "";
    console.log(`      -> prompts/get(narrate_panel, scene=bedroom): "${msgText}"`);

    console.log("\n[5/5] Live tools/call over JSON-RPC 2.0 stdio:");
    const allowedCall = await narratorClient.callTool("search_story_rules", {
      scene: "bedroom",
      character: "minh",
      current_state: "normal",
      caller_role: "narrator",
    });
    console.log(
      `      • ALLOW search_story_rules(bedroom/minh/normal) -> isError=${allowedCall.isError}, docs=${Array.isArray(allowedCall.data.docs) ? allowedCall.data.docs.length : 0}`
    );

    const invalidCall = await narratorClient.callTool("update_character_state", {
      character: "minh",
      new_state: "overslept",
      time_status: "7h10",
      reason: "bad time format test",
      idempotency_key: "demo-bad-clock-001",
    });
    console.log(
      `      • ERROR update_character_state(time_status="7h10") -> isError=${invalidCall.isError}, error=${String(invalidCall.data.error)}`
    );

    const deniedCall = await narratorClient.callTool("delete_story_rule", {
      filename: "school_rules.txt",
    });
    console.log(
      `      • DENY  delete_story_rule(school_rules.txt) -> isError=${deniedCall.isError}, decision=${String(deniedCall.data.decision)}, rule_id=${String(deniedCall.data.rule_id)}`
    );

    console.log("\nMCP Client <-> Server live stdio demo completed successfully.");
  } finally {
    await narratorClient.close();
    if (fs.existsSync(tempState)) fs.unlinkSync(tempState);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
