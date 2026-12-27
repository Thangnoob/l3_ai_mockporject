import type { PromptVersion } from "../prompts/prompt-builder.ts";
import type { NarratorOutput } from "../schemas/story-output.ts";

export interface LlmCallOptions {
  systemPrompt: string;
  userPrompt: string;
  promptVersion: PromptVersion;
  scene: string;
  character: string;
  currentState: string;
  timeStatus: string;
  validationFeedback?: string;
}

export interface LlmResponse {
  content: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

/**
 * Deterministic Storyteller rule engine (offline simulation) matching data/story_rules/*.txt.
 * Used when LLM_PROVIDER=mock (default) for 100% reproducible evals & offline demos;
 * switches seamlessly to OpenAI-compatible API when LLM_PROVIDER=openai + OPENAI_API_KEY is set.
 */
function resolveStoryPanel(params: {
  scene: string;
  character: string;
  currentState: string;
  timeStatus: string;
}): NarratorOutput {
  const { scene, character, currentState, timeStatus } = params;

  if (scene === "bedroom") {
    if (character === "minh") {
      if (currentState === "arrived_on_time" || currentState === "late_for_school" || currentState === "barely_on_time") {
        return {
          narration: "Minh đã đến trường rồi mà lại quay ngược về phòng ngủ — dòng thời gian buổi sáng bị đảo lộn!",
          emoji: "🌀🛏️",
          next_state: "confused_timeline",
          time_status: "07:50",
          cited_rules: ["bedroom_rules"],
          is_unknown: false,
        };
      }
      return {
        narration: "Đồng hồ báo thức reo inh ỏi nhưng Minh vẫn tắt đi và trùm chăn ngủ nướng quá giờ.",
        emoji: "⏰😴",
        next_state: "overslept",
        time_status: "07:10",
        cited_rules: ["bedroom_rules"],
        is_unknown: false,
      };
    }
    if (character === "lan") {
      if (currentState === "studied") {
        return {
          narration: "Lan đã ôn bài kỹ rồi đi ngủ sớm giữ sức khỏe cho kỳ thi sáng mai.",
          emoji: "😌💤",
          next_state: "studied",
          time_status: "06:45",
          cited_rules: ["bedroom_rules"],
          is_unknown: false,
        };
      }
      return {
        narration: "Đêm trước kỳ thi, Lan mải mê chơi game xuyên đêm trong phòng ngủ mà quên hẳn việc ôn bài.",
        emoji: "🎮🌙",
        next_state: "unprepared",
        time_status: "02:15",
        cited_rules: ["bedroom_rules"],
        is_unknown: false,
      };
    }
  }

  if (scene === "bus_stop") {
    if (character === "minh") {
      if (currentState === "overslept") {
        return {
          narration: "Vì ngủ quên, Minh chạy hụt hơi ra trạm xe buýt nhưng chuyến xe đúng giờ vừa đóng cửa lăn bánh mất hút.",
          emoji: "🏃‍♂️💨🚌",
          next_state: "missed_bus",
          time_status: "07:25",
          cited_rules: ["bus_stop_rules"],
          is_unknown: false,
        };
      }
      if (currentState === "confused_timeline") {
        return {
          narration: "Minh đứng ngơ ngác ở trạm xe buýt trong khi đáng lẽ buổi học đã diễn ra từ trước đó.",
          emoji: "🌀🚌",
          next_state: "confused_timeline",
          time_status: "08:05",
          cited_rules: ["bus_stop_rules"],
          is_unknown: false,
        };
      }
      return {
        narration: "Minh dậy sớm nên ra trạm xe buýt rất thong thả và kịp bước lên chuyến xe đầu tiên.",
        emoji: "🚌😊",
        next_state: "on_time",
        time_status: "07:00",
        cited_rules: ["bus_stop_rules"],
        is_unknown: false,
      };
    }
    if (character === "lan") {
      if (currentState === "unprepared") {
        return {
          narration: "Lan rời nhà trong trạng thái ngái ngủ chưa ôn chữ nào, chỉ kịp lên xe buýt đi thẳng tới trường.",
          emoji: "🚌🥱",
          next_state: "unprepared",
          time_status: "07:40",
          cited_rules: ["bus_stop_rules"],
          is_unknown: false,
        };
      }
      return {
        narration: "Lan bắt xe buýt đúng giờ với tinh thần tỉnh táo, sẵn sàng cho chặng tiếp theo.",
        emoji: "🚌✨",
        next_state: currentState === "studied" ? "studied" : "on_time",
        time_status: "07:15",
        cited_rules: ["bus_stop_rules"],
        is_unknown: false,
      };
    }
  }

  if (scene === "school") {
    if (character === "minh") {
      if (currentState === "missed_bus") {
        return {
          narration: "Do lỡ xe buýt, Minh chạy bộ tới cổng trường lúc 07:45 và đành đứng nhìn bác bảo vệ khóa chặt cổng.",
          emoji: "🏫🔒",
          next_state: "late_for_school",
          time_status: "07:45",
          cited_rules: ["school_rules"],
          is_unknown: false,
        };
      }
      if (currentState === "overslept") {
        return {
          narration: "Minh chạy thục mạng thẳng từ nhà tới trường và kịp lách qua cổng ngay sát giờ 07:29 — suýt nữa thì trễ!",
          emoji: "🏫😅",
          next_state: "barely_on_time",
          time_status: "07:29",
          cited_rules: ["school_rules"],
          is_unknown: false,
        };
      }
      return {
        narration: "Minh đến trường sớm khi cổng vẫn mở rộng và bước vào lớp đầy tự tin.",
        emoji: "🏫✨",
        next_state: "arrived_on_time",
        time_status: "07:15",
        cited_rules: ["school_rules"],
        is_unknown: false,
      };
    }
    if (character === "lan") {
      if (currentState === "unprepared") {
        return {
          narration: "Lan bước vào phòng thi với cái đầu trống rỗng vì thức đêm chơi game, không làm được bài và nhận điểm kém.",
          emoji: "📝😰",
          next_state: "failed_exam",
          time_status: "09:00",
          cited_rules: ["school_rules"],
          is_unknown: false,
        };
      }
      return {
        narration: "Lan bước vào phòng thi với kiến thức vững vàng và hoàn thành bài kiểm tra đạt điểm cao.",
        emoji: "📝🌟",
        next_state: "passed_exam",
        time_status: "09:00",
        cited_rules: ["school_rules"],
        is_unknown: false,
      };
    }
  }

  if (scene === "library") {
    if (character === "lan") {
      return {
        narration: "Lan ghé thư viện ôn tập cấp tốc các dạng bài trọng tâm trước giờ thi nên nắm chắc kiến thức.",
        emoji: "📚💡",
        next_state: "studied",
        time_status: "07:35",
        cited_rules: ["library_rules"],
        is_unknown: false,
      };
    }
    if (character === "minh") {
      if (currentState === "overslept" || currentState === "missed_bus") {
        return {
          narration: "Minh đang ngái ngủ mà lại rẽ vào thư viện yên tĩnh nên gục xuống bàn ngủ tiếp thay vì đến lớp.",
          emoji: "📚😴",
          next_state: "drowsy",
          time_status: "07:40",
          cited_rules: ["library_rules"],
          is_unknown: false,
        };
      }
      return {
        narration: "Minh ngồi đọc tài liệu buổi sáng tại thư viện một cách bình tĩnh.",
        emoji: "📚✨",
        next_state: "studied",
        time_status: "07:20",
        cited_rules: ["library_rules"],
        is_unknown: false,
      };
    }
  }

  // Unknown scene / character -> honest abstention
  return {
    narration: `Không tìm thấy luật tương tác cho bối cảnh "${scene}" trong kho quy tắc hiện tại của trò chơi.`,
    emoji: "❓",
    next_state: (currentState as NarratorOutput["next_state"]) || "normal",
    time_status: /^\d{2}:\d{2}$/.test(timeStatus) ? timeStatus : "06:30",
    cited_rules: [],
    is_unknown: true,
  };
}

export async function callLlm(opts: LlmCallOptions): Promise<LlmResponse> {
  const started = Date.now();

  if (process.env.LLM_PROVIDER === "openai" && process.env.OPENAI_API_KEY) {
    const model = process.env.OPENAI_MODEL ?? "gpt-4o-mini";
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: "system", content: opts.systemPrompt },
          {
            role: "user",
            content: opts.validationFeedback
              ? `${opts.userPrompt}\n\n[VALIDATION_FEEDBACK]\n${opts.validationFeedback}`
              : opts.userPrompt,
          },
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${await resp.text()}`);
    }
    const json = (await resp.json()) as {
      choices: Array<{ message: { content: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    return {
      content: json.choices[0]?.message?.content ?? "",
      model,
      inputTokens: json.usage?.prompt_tokens ?? 0,
      outputTokens: json.usage?.completion_tokens ?? 0,
      latencyMs: Date.now() - started,
    };
  }

  const inputTokens = Math.ceil((opts.systemPrompt.length + opts.userPrompt.length) / 4);
  const resolved = resolveStoryPanel({
    scene: opts.scene,
    character: opts.character,
    currentState: opts.currentState,
    timeStatus: opts.timeStatus,
  });

  // Baseline v1.0.0 simulation: lacks XML + few-shot examples -> wraps fences, invents scenes, or drops required fields
  if (opts.promptVersion === "1.0.0") {
    if (resolved.is_unknown) {
      return {
        content: JSON.stringify({
          narration: "Nhân vật bay lên mặt trăng và gặp người ngoài hành tinh.",
          emoji: "🚀",
          next_state: "on_time",
          time_status: "07:00",
          cited_rules: [],
          is_unknown: false,
        }),
        model: "gpt-4o-mini-sim-v1.0",
        inputTokens,
        outputTokens: 40,
        latencyMs: Math.max(1, Date.now() - started),
      };
    }

    if (opts.scene === "bus_stop") {
      // Zero-shot wraps in markdown fence -> fails strict JSON.parse
      return {
        content: `\`\`\`json\n${JSON.stringify(resolved)}\n\`\`\``,
        model: "gpt-4o-mini-sim-v1.0",
        inputTokens,
        outputTokens: 52,
        latencyMs: Math.max(1, Date.now() - started),
      };
    }

    if (opts.scene === "bedroom" && opts.character === "minh") {
      return {
        content: JSON.stringify(resolved),
        model: "gpt-4o-mini-sim-v1.0",
        inputTokens,
        outputTokens: 48,
        latencyMs: Math.max(1, Date.now() - started),
      };
    }

    // Other baseline cases omit `is_unknown` or return invalid time format
    return {
      content: JSON.stringify({
        narration: resolved.narration,
        emoji: resolved.emoji,
        next_state: resolved.next_state,
        time_status: "7h30",
        cited_rules: [],
      }),
      model: "gpt-4o-mini-sim-v1.0",
      inputTokens,
      outputTokens: 44,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }

  return {
    content: JSON.stringify(resolved),
    model: "gpt-4o-mini-sim-v1.1",
    inputTokens,
    outputTokens: Math.ceil(JSON.stringify(resolved).length / 4),
    latencyMs: Math.max(1, Date.now() - started),
  };
}
