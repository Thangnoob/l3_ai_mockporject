import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { StorytellerMcpClient } from "../mcp/client.ts";
import { runBoundedNarratorAgent } from "../agent/narrator-agent.ts";
import { StoryStateStore } from "../agent/state-store.ts";
import type { CharacterState } from "../schemas/story-output.ts";

async function main() {
  const mcp = new StorytellerMcpClient({ actorRole: "narrator" });
  const stateStore = new StoryStateStore(path.join(process.cwd(), "data", "checkpoints"), "narrator-cli");
  await mcp.connect();

  let currentState: CharacterState = "normal";
  let currentTime = "06:30";
  let panelIndex = 1;

  console.log("=== AI STORYTELLER — NARRATOR AGENT CLI (G4) ===");
  console.log("Nhap bo canh: bedroom | bus_stop | school | library (hoac 'exit' de thoat)");
  console.log(`Trang thai ban dau: Minh=${currentState} @ ${currentTime}\n`);

  const rl = readline.createInterface({ input, output });
  try {
    while (true) {
      const scene = (await rl.question(`Khung #${panelIndex} — Chon boi canh (bedroom/bus_stop/school/library) > `)).trim();
      if (!scene) continue;
      if (scene === "exit" || scene === "quit") break;

      const res = await runBoundedNarratorAgent({
        levelId: "level_1_minh_late",
        panelIndex,
        scene,
        character: "minh",
        currentState,
        timeStatus: currentTime,
        stateStore,
        toolExecutor: async (toolName, args) => {
          const r = await mcp.callTool(toolName, args);
          return { isError: r.isError, data: r.data };
        },
      });

      currentState = res.newState;
      currentTime = res.newTime;
      panelIndex++;

      console.log(`\n  ${res.output?.emoji ?? "📖"} [${currentTime} | ${currentState}] ${res.output?.narration ?? res.note}`);
      console.log(`  [trace=${res.traceId} | status=${res.status} | rules=${JSON.stringify(res.output?.cited_rules ?? [])}]\n`);
    }
  } finally {
    rl.close();
    await mcp.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
