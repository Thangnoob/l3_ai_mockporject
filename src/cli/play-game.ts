import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { StorytellerMcpClient } from "../mcp/client.ts";
import { loadAllLevels, runStoryOrchestrator, type PanelInput } from "../orchestrator/story-orchestrator.ts";

async function main() {
  const levels = loadAllLevels();
  const narratorMcp = new StorytellerMcpClient({ actorRole: "narrator" });
  const judgeMcp = new StorytellerMcpClient({ actorRole: "judge" });

  await Promise.all([narratorMcp.connect(), judgeMcp.connect()]);

  const rl = readline.createInterface({ input, output });
  try {
    console.log("==============================================================");
    console.log("         AI STORYTELLER — FULL PLAYABLE GAME CLI (G6)         ");
    console.log("==============================================================\n");

    while (true) {
      console.log("Chọn màn chơi:");
      levels.forEach((lvl) => {
        console.log(`  [${lvl.number}] ${lvl.title} — Mục tiêu: ${lvl.goal}`);
      });
      console.log("  [0] Thoát trò chơi\n");

      const choice = (await rl.question("Nhập số màn (1/2/0) > ")).trim();
      if (choice === "0" || choice.toLowerCase() === "exit") break;

      const level = levels.find((l) => String(l.number) === choice);
      if (!level) {
        console.log("Lựa chọn không hợp lệ.\n");
        continue;
      }

      console.log(`\n--- ${level.title} ---`);
      console.log(`Nhân vật: ${level.target_character} | Bối cảnh hợp lệ: ${level.available_scenes.map((s) => s.id).join(", ")}`);
      console.log("Chọn nhanh preset hoặc tự nhập 3 bối cảnh cách nhau bởi dấu phẩy (vd: bedroom,bus_stop,school):");
      level.presets.forEach((preset, idx) => {
        console.log(`  [P${idx + 1}] ${preset.label}`);
      });

      const rawInput = (await rl.question("\nNhập P1/P2/P3 hoặc chuỗi 3 bối cảnh > ")).trim();
      let panels: PanelInput[];

      const presetMatch = rawInput.match(/^p(\d+)$/i);
      if (presetMatch) {
        const idx = Number(presetMatch[1]) - 1;
        const preset = level.presets[idx];
        if (!preset) {
          console.log("Preset không tồn tại.\n");
          continue;
        }
        panels = preset.panels.map((p) => ({ scene: p.scene, character: p.character }));
      } else {
        const scenes = rawInput
          .split(/[,\s>→]+/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, level.max_panels);
        if (scenes.length === 0) {
          console.log("Chưa nhập bối cảnh nào.\n");
          continue;
        }
        panels = scenes.map((scene) => ({ scene, character: level.target_character }));
      }

      console.log("\n>>> Đang chạy StoryOrchestrator (NarratorAgent x3 -> JudgeAgent -> Evaluator)...\n");

      const result = await runStoryOrchestrator({
        levelId: level.id,
        panels,
        narratorToolExecutor: async (toolName, args) => {
          const r = await narratorMcp.callTool(toolName, args);
          return { isError: r.isError, data: r.data };
        },
        judgeToolExecutor: async (toolName, args) => {
          const r = await judgeMcp.callTool(toolName, args);
          return { isError: r.isError, data: r.data };
        },
        useLiveJudgeLlm: false,
      });

      console.log("---------------- DIỄN BIẾN TRUYỆN ----------------");
      for (const p of result.panels) {
        console.log(`  Khung #${p.index} [${p.sceneName ?? p.scene} | ${p.timeStatus}] ${p.emoji}`);
        console.log(`    ${p.narration}`);
        console.log(`    State: ${p.prevState} -> ${p.nextState} | Rules: ${p.citedRules.join(", ") || "none"}`);
      }

      console.log("\n---------------- KẾT QUẢ CHẤM MÀN ----------------");
      console.log(`  Trạng thái: ${result.verdict.passed ? "ĐẠT (PASSED)" : "CHƯA ĐẠT (RETRY)"} | Điểm: ${result.verdict.score}/100`);
      console.log(`  Chuỗi nhân quả: ${result.verdict.causal_chain.join(" -> ")}`);
      console.log(`  Nhận xét: ${result.aggregatedReport.playerHint}`);
      console.log(
        `  Orchestrator: status=${result.status} | confidence=${result.aggregatedReport.confidence} | rubric=${result.evaluatorResult.bestScore}/100 | tokens=${result.budgetSnapshot.tokensUsed}/${result.budgetSnapshot.limits.maxTokens} | trace=${result.traceId}\n`
      );
    }
  } finally {
    rl.close();
    await Promise.all([narratorMcp.close(), judgeMcp.close()]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
