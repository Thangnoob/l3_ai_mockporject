import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { DetectiveMcpClient } from "../mcp/client.ts";
import { runBoundedMinhAgent } from "../agent/agent-loop.ts";
import { AgentStateStore } from "../agent/state-store.ts";

async function main() {
  const mcp = new DetectiveMcpClient({ actorRole: "minh" });
  const stateStore = new AgentStateStore(path.join(process.cwd(), "data", "checkpoints"), "minh-cli");
  await mcp.connect();

  const saved = stateStore.load();
  let trustScore = saved?.trustScore ?? 50;
  let cluesUnlocked = saved?.cluesUnlocked ?? [];

  console.log("=== BÍ MẬT PHÒNG LAB SỐ 4 — MINH AGENT CLI (G4) ===");
  console.log(`Trang thai khoi phuc: Trust(Minh)=${trustScore}/100 | Clues=${JSON.stringify(cluesUnlocked)}`);
  console.log('Nhap cau hoi cho Minh (hoac go "exit" de thoat):\n');

  const rl = readline.createInterface({ input, output });
  try {
    while (true) {
      const userLine = (await rl.question("Dieu tra vien > ")).trim();
      if (!userLine) continue;
      if (userLine.toLowerCase() === "exit" || userLine.toLowerCase() === "quit") break;

      const res = await runBoundedMinhAgent({
        playerInput: userLine,
        trustScore,
        cluesUnlocked,
        stateStore,
        toolExecutor: async (toolName, args) => {
          const r = await mcp.callTool(toolName, args);
          return { isError: r.isError, data: r.data };
        },
      });

      trustScore = res.newTrustScore;
      cluesUnlocked = res.cluesUnlocked;

      console.log(`\nMinh [${res.output?.mood ?? "unknown"} | Trust ${trustScore}/100] > ${res.output?.npc_reply ?? res.note}`);
      console.log(`  [trace=${res.traceId} | status=${res.status} | turns=${res.turnsExecuted} | clues=${JSON.stringify(cluesUnlocked)}]\n`);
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
