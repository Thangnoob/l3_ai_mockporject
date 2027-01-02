const el = (id) => document.getElementById(id);

const PROGRESS_KEY = "ai_storyteller_progress_v1";

let levels = [];
let currentLevel = null;
// Every slot starts EMPTY (both scene & character must be dragged/placed by player!)
let panelSlots = []; // Array<{ scene: string | null, character: string | null }>
let liveResults = []; // Array<SimulatedPanel | null>
let loadingSlots = new Set();
let simRequestSeq = 0;
let selectedSlot = 0;
let soundEnabled = true;
let audioCtx = null;

// Progression state: Level 1 unlocked initially; Level 2 unlocks ONLY after passing Level 1!
let progress = loadProgress();

function loadProgress() {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        unlockedIds: Array.isArray(parsed.unlockedIds) ? parsed.unlockedIds : ["level_1_minh_late"],
        completedIds: Array.isArray(parsed.completedIds) ? parsed.completedIds : [],
      };
    }
  } catch {
    // ignore
  }
  return { unlockedIds: ["level_1_minh_late"], completedIds: [] };
}

function saveProgress() {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // ignore
  }
}

function isLevelUnlocked(levelId) {
  return progress.unlockedIds.includes(levelId);
}

function isLevelCompleted(levelId) {
  return progress.completedIds.includes(levelId);
}

function unlockNextLevel(passedLevelId) {
  if (!progress.completedIds.includes(passedLevelId)) {
    progress.completedIds.push(passedLevelId);
  }
  const idx = levels.findIndex((l) => l.id === passedLevelId);
  const next = levels[idx + 1];
  if (next && !progress.unlockedIds.includes(next.id)) {
    progress.unlockedIds.push(next.id);
  }
  saveProgress();
  return next || null;
}

// Subtle Web Audio game SFX (zero external audio files needed)
function playSfx(kind) {
  if (!soundEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (kind === "drop") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.09);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (kind === "animate") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.12);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (kind === "win") {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = "triangle";
        o.connect(g);
        g.connect(audioCtx.destination);
        o.frequency.setValueAtTime(freq, now + i * 0.09);
        g.gain.setValueAtTime(0.12, now + i * 0.09);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.25);
        o.start(now + i * 0.09);
        o.stop(now + i * 0.09 + 0.25);
      });
    } else if (kind === "locked") {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.linearRampToValueAtTime(130, now + 0.14);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.start(now);
      osc.stop(now + 0.16);
    }
  } catch {
    // ignore audio block
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setWorkflowPhase(phase) {
  const steps = document.querySelectorAll(".wf-step");
  const finalStep = el("wf-final");
  steps.forEach((s) => s.classList.remove("active", "done", "retry"));

  if (phase === "EDITING") {
    steps[0].classList.add("active");
    finalStep.textContent = "4. COMPLETED";
  } else if (phase === "SIMULATING") {
    steps[0].classList.add("done");
    steps[1].classList.add("active");
    finalStep.textContent = "4. COMPLETED";
  } else if (phase === "JUDGING") {
    steps[0].classList.add("done");
    steps[1].classList.add("done");
    steps[2].classList.add("active");
  } else if (phase === "COMPLETED") {
    steps[0].classList.add("done");
    steps[1].classList.add("done");
    steps[2].classList.add("done");
    finalStep.textContent = "4. COMPLETED ✅";
    finalStep.classList.add("done");
  } else if (phase === "RETRY") {
    steps[0].classList.add("done");
    steps[1].classList.add("done");
    steps[2].classList.add("done");
    finalStep.textContent = "4. RETRY ↻";
    finalStep.classList.add("retry");
  }
}

function showInspect(title, body, isError = false) {
  const box = el("inspect-box");
  box.classList.remove("hidden", "error");
  if (isError) box.classList.add("error");
  el("inspect-title").textContent = title;
  el("inspect-body").textContent = body;
}

function renderMainMenuChapters() {
  el("menu-chapter-grid").innerHTML = levels
    .map((lv) => {
      const unlocked = isLevelUnlocked(lv.id);
      const completed = isLevelCompleted(lv.id);
      const statusBadge = completed
        ? '<span style="color:#1f9d55">✅ ĐÃ HOÀN THÀNH</span>'
        : unlocked
          ? '<span style="color:#d98c1c">🔓 ĐÃ MỞ KHÓA</span>'
          : '<span style="color:#8b4a4a">🔒 KHÓA (QUA MÀN 1)</span>';

      return `
        <div class="chapter-card ${unlocked ? "" : "locked"}" data-menu-level="${escapeHtml(lv.id)}">
          <div class="chapter-card-top">
            <span>CHƯƠNG ${lv.number}</span>
            ${statusBadge}
          </div>
          <h3>${escapeHtml(lv.title)}</h3>
          <p>${escapeHtml(lv.goal)}</p>
        </div>`;
    })
    .join("");

  document.querySelectorAll(".chapter-card").forEach((card) => {
    card.addEventListener("click", () => {
      const id = card.getAttribute("data-menu-level");
      if (!isLevelUnlocked(id)) {
        playSfx("locked");
        return;
      }
      el("main-menu").classList.add("hidden");
      selectLevel(id);
    });
  });
}

function renderLevelTabs() {
  el("level-tabs").innerHTML = levels
    .map((l) => {
      const unlocked = isLevelUnlocked(l.id);
      const completed = isLevelCompleted(l.id);
      const prefix = !unlocked ? "🔒 " : completed ? "✅ " : "";
      return `
        <button class="level-tab ${l.id === currentLevel.id ? "active" : ""} ${unlocked ? "" : "locked"}" data-level="${escapeHtml(l.id)}">
          ${prefix}${escapeHtml(l.title)}
        </button>`;
    })
    .join("");

  document.querySelectorAll(".level-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-level");
      if (!isLevelUnlocked(id)) {
        playSfx("locked");
        btn.classList.remove("shake");
        void btn.offsetWidth;
        btn.classList.add("shake");
        showInspect(
          "🔒 Màn chơi đang bị khóa",
          "Hãy hoàn thành Màn 1 (“Minh đi học trễ”) để mở khóa Màn 2 (“Lan bị điểm kém”)!",
          true
        );
        return;
      }
      selectLevel(id);
    });
  });
}

function selectLevel(levelId) {
  currentLevel = levels.find((l) => l.id === levelId) || levels[0];
  // Start COMPLETELY EMPTY — player must drag both Scene AND Character!
  panelSlots = Array.from({ length: currentLevel.max_panels }, () => ({ scene: null, character: null }));
  liveResults = Array.from({ length: currentLevel.max_panels }, () => null);
  selectedSlot = 0;

  el("chapter-tag").textContent = `CHƯƠNG ${currentLevel.number} · ${currentLevel.max_panels} KHUNG TRUYỆN`;
  el("level-title").textContent = currentLevel.title;
  el("level-goal").textContent = `🎯 Mục tiêu: ${currentLevel.goal}`;
  el("level-desc").textContent = currentLevel.description;
  el("hud-world-state").textContent = `${currentLevel.target_character}=normal · ${currentLevel.initial_time}`;

  el("verdict-card").classList.add("hidden");
  el("inspect-box").classList.add("hidden");
  setWorkflowPhase("EDITING");

  renderLevelTabs();
  renderMainMenuChapters();
  renderPalette();
  renderPresets();
  renderComicStrip();
}

function renderPalette() {
  el("scene-palette").innerHTML = currentLevel.available_scenes
    .map(
      (s) => `
      <div class="token-card" draggable="true" data-kind="scene" data-id="${escapeHtml(s.id)}" title="${escapeHtml(s.hint)}">
        <span class="token-icon">${escapeHtml(s.icon)}</span>
        <span>${escapeHtml(s.name)}</span>
      </div>`
    )
    .join("");

  el("char-palette").innerHTML = currentLevel.available_characters
    .map(
      (c) => `
      <div class="token-card char-token" draggable="true" data-kind="character" data-id="${escapeHtml(c.id)}" title="${escapeHtml(c.role)}">
        ${window.renderCharTokenSvg(c.id)}
        <div>
          <div>${escapeHtml(c.name)}</div>
          <small style="font-size:10.5px;color:#9cc7b4;font-weight:500;">Kéo vào khung</small>
        </div>
      </div>`
    )
    .join("");

  document.querySelectorAll(".token-card").forEach((card) => {
    card.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData(
        "application/json",
        JSON.stringify({ kind: card.getAttribute("data-kind"), id: card.getAttribute("data-id") })
      );
    });

    card.addEventListener("click", () => {
      const kind = card.getAttribute("data-kind");
      const id = card.getAttribute("data-id");
      void placeToken(selectedSlot, kind, id);
    });
  });
}

function renderPresets() {
  el("preset-row").innerHTML = currentLevel.presets
    .map((p, idx) => `<button class="preset-btn" data-preset="${idx}">${escapeHtml(p.label)}</button>`)
    .join("");

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const preset = currentLevel.presets[Number(btn.getAttribute("data-preset"))];
      if (!preset) return;
      panelSlots = Array.from({ length: currentLevel.max_panels }, (_, i) => ({
        scene: preset.panels[i]?.scene ?? null,
        character: preset.panels[i]?.character ?? null,
      }));
      playSfx("animate");
      await runLiveSimulation([0, 1, 2], true);
    });
  });
}

async function placeToken(slotIdx, kind, id) {
  if (!panelSlots[slotIdx]) panelSlots[slotIdx] = { scene: null, character: null };

  if (kind === "scene") {
    panelSlots[slotIdx].scene = id;
    playSfx("drop");
  } else if (kind === "character") {
    if (!panelSlots[slotIdx].scene) {
      // Friendly hint if player drops character into completely empty slot
      showInspect(
        "💡 Cần đặt Bối cảnh trước!",
        `Hãy kéo một Bối cảnh (Phòng ngủ, Trạm xe buýt, Trường học, Thư viện) vào Khung ${slotIdx + 1} trước khi thả nhân vật vào nhé!`,
        false
      );
      playSfx("locked");
      return;
    }
    panelSlots[slotIdx].character = id;
    playSfx("animate");
  }

  selectedSlot = slotIdx;

  // If this slot (or any slot) has BOTH scene + character, trigger IMMEDIATE live simulation & animation!
  if (panelSlots[slotIdx].scene && panelSlots[slotIdx].character) {
    // Advance selection conveniently to next incomplete slot
    const nextIncomplete = panelSlots.findIndex((s, i) => i > slotIdx && (!s.scene || !s.character));
    if (nextIncomplete >= 0) selectedSlot = nextIncomplete;
    await runLiveSimulation([slotIdx], false);
  } else {
    renderComicStrip([slotIdx]);
  }
}

async function runLiveSimulation(triggerSlots = [], forceJudge = false) {
  const prevStatesSnapshot = liveResults.map((r) => (r ? `${r.scene}:${r.character}:${r.nextState}` : "empty"));
  const reqId = ++simRequestSeq;
  setWorkflowPhase("SIMULATING");

  // Show instant loading overlay on every active slot from the earliest triggered slot onward
  const minTrigger = triggerSlots.length > 0 ? Math.min(...triggerSlots) : 0;
  loadingSlots = new Set();
  panelSlots.forEach((s, idx) => {
    if (s.scene && s.character && idx >= minTrigger) {
      loadingSlots.add(idx);
    }
  });
  renderComicStrip();

  let res;
  let data;
  try {
    res = await fetch("/api/simulate-live", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        levelId: currentLevel.id,
        slots: panelSlots,
      }),
    });
    data = await res.json();
  } catch (err) {
    if (reqId === simRequestSeq) {
      loadingSlots.clear();
      renderComicStrip();
      showInspect("Lỗi kết nối mô phỏng", err instanceof Error ? err.message : String(err), true);
    }
    return;
  }

  // Ignore stale responses if a newer drop already fired
  if (reqId !== simRequestSeq) return;
  loadingSlots.clear();

  if (!res.ok) {
    renderComicStrip();
    showInspect("Tạm dừng mô phỏng", data?.error || "Unknown error", true);
    return;
  }

  liveResults = data.slotResults || panelSlots.map(() => null);

  // Detect every slot whose narrative/state JUST transformed (including downstream ripple effects!)
  const changedSlots = new Set(triggerSlots);
  liveResults.forEach((r, idx) => {
    const sig = r ? `${r.scene}:${r.character}:${r.nextState}` : "empty";
    if (sig !== prevStatesSnapshot[idx] && r) {
      changedSlots.add(idx);
    }
  });

  const targetState = data.finalStates?.[currentLevel.target_character] ?? "normal";
  el("hud-world-state").textContent = `${currentLevel.target_character}=${targetState} · ${data.finalTime}`;

  renderComicStrip(Array.from(changedSlots));
  if (data.spans?.length) {
    renderTrace(data.traceId, data.spans);
  }

  const filledCompleteCount = panelSlots.filter((s) => s.scene && s.character).length;
  if ((forceJudge || filledCompleteCount === currentLevel.max_panels) && data.verdict) {
    showVerdict(data.verdict, data.workflowPhase);
  } else if (filledCompleteCount === 0) {
    setWorkflowPhase("EDITING");
    el("verdict-card").classList.add("hidden");
  } else {
    el("verdict-card").classList.add("hidden");
  }
}

async function runExplicitJudge() {
  const active = panelSlots.filter((s) => s.scene && s.character);
  if (active.length === 0) {
    showInspect(
      "Chưa có khung truyện hoàn chỉnh",
      "Hãy kéo Bối cảnh và Nhân vật vào ít nhất 1 khung truyện rồi mới gửi Judge chấm điểm nhé!",
      true
    );
    return;
  }

  const reqId = ++simRequestSeq;
  setWorkflowPhase("JUDGING");
  loadingSlots = new Set();
  panelSlots.forEach((s, idx) => {
    if (s.scene && s.character) loadingSlots.add(idx);
  });
  renderComicStrip();

  let res;
  let data;
  try {
    res = await fetch("/api/run-story", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        levelId: currentLevel.id,
        panels: active,
      }),
    });
    data = await res.json();
  } catch (err) {
    if (reqId === simRequestSeq) {
      loadingSlots.clear();
      renderComicStrip();
      showInspect("Lỗi chấm điểm", err instanceof Error ? err.message : String(err), true);
    }
    return;
  }

  if (reqId !== simRequestSeq) return;
  loadingSlots.clear();

  if (!res.ok) {
    renderComicStrip();
    showInspect("Lỗi chấm điểm", data.error || "Unknown error", true);
    return;
  }

  // Map panels back to active slot indices
  let cursor = 0;
  liveResults = panelSlots.map((s) => (s.scene && s.character ? data.panels[cursor++] || null : null));
  renderComicStrip([0, 1, 2]);
  renderTrace(data.traceId, data.spans);
  showVerdict(data.verdict, data.workflowPhase);
}

function showVerdict(v, workflowPhase) {
  setWorkflowPhase(workflowPhase);
  const card = el("verdict-card");
  card.classList.remove("hidden", "pass", "fail");
  card.classList.add(v.passed ? "pass" : "fail");

  el("verdict-icon").textContent = v.passed ? "🏆" : "🧐";
  el("verdict-title").textContent = v.passed
    ? "Judge Agent: ĐẠT YÊU CẦU MÀN CHƠI!"
    : "Judge Agent: CHƯA ĐẠT LOGIC — HÃY THỬ SẮP XẾP LẠI!";
  const scoreEl = el("verdict-score");
  scoreEl.textContent = `${v.score}/100`;
  scoreEl.className = `pill ${v.passed ? "pill-ok" : "pill-fail"}`;
  el("verdict-feedback").textContent = v.feedback;
  el("verdict-chain").innerHTML = v.causal_chain
    .map((st, i) => `${i > 0 ? '<span class="wf-arrow">→</span>' : ""}<span class="chain-node">${escapeHtml(st)}</span>`)
    .join("");

  const nextBtn = el("btn-next-level");
  if (v.passed) {
    playSfx("win");
    const nextLv = unlockNextLevel(currentLevel.id);
    renderLevelTabs();
    renderMainMenuChapters();
    if (nextLv) {
      nextBtn.textContent = `✨ Mở khóa & Qua ${nextLv.title} →`;
      nextBtn.classList.remove("hidden");
      nextBtn.onclick = () => selectLevel(nextLv.id);
    } else {
      nextBtn.textContent = "🎉 Đã phá đảo tất cả các màn! Về Menu";
      nextBtn.classList.remove("hidden");
      nextBtn.onclick = () => el("main-menu").classList.remove("hidden");
    }
  } else {
    playSfx("locked");
    nextBtn.classList.add("hidden");
  }
}

function renderComicStrip(popSlotIndices = []) {
  const popSet = new Set(popSlotIndices);
  const sceneMap = new Map(currentLevel.available_scenes.map((s) => [s.id, s]));

  el("comic-strip").innerHTML = panelSlots
    .map((slot, i) => {
      const sc = slot.scene ? sceneMap.get(slot.scene) : null;
      const sim = liveResults[i];
      const isLoading = loadingSlots.has(i) && Boolean(slot.scene && slot.character);
      const hasBoth = Boolean(slot.scene && slot.character && sim);

      let stageInner = "";
      if (!sc) {
        stageInner = `
          <div class="empty-stage-box">
            <span class="big-plus">＋</span>
            <strong>Ô truyện trống</strong>
            <small>Kéo Bối cảnh vào đây trước</small>
          </div>`;
      } else if (isLoading) {
        stageInner = `
          ${window.renderComicSceneSvg({
            scene: sc.id,
            character: slot.character,
            state: sim?.nextState ?? "normal",
            timeStatus: sim?.timeStatus ?? currentLevel.initial_time,
          })}
          <div class="panel-loading-overlay">
            <span class="panel-spinner"></span>
            <span>AI đang diễn hoạt...</span>
          </div>`;
      } else if (!hasBoth) {
        stageInner = `
          ${window.renderComicSceneSvg({ scene: sc.id, character: null, state: null, timeStatus: currentLevel.initial_time })}
          <div class="need-char-banner">👉 Kéo nhân vật vào khung này!</div>`;
      } else {
        stageInner = `
          ${window.renderComicSceneSvg({
            scene: sim.scene,
            character: sim.character,
            state: sim.nextState,
            timeStatus: sim.timeStatus,
          })}
          ${popSet.has(i) ? `<div class="state-flash-tag">⚡ ${escapeHtml(sim.prevState)} → ${escapeHtml(sim.nextState)}</div>` : ""}`;
      }

      return `
        <div class="comic-panel ${selectedSlot === i ? "selected" : ""} ${popSet.has(i) ? "panel-pop" : ""}" data-slot="${i}">
          <div class="panel-top">
            <div class="panel-title-group">
              <span class="panel-num-badge">KHUNG ${i + 1}</span>
              <span>${sc ? `${escapeHtml(sc.icon)} ${escapeHtml(sc.name)}` : "Chưa đặt bối cảnh"}</span>
            </div>
            <div class="panel-actions">
              ${slot.character ? `<button class="mini-btn" data-remove-char="${i}" title="Gỡ nhân vật">Gỡ NV</button>` : ""}
              ${slot.scene ? `<button class="mini-btn" data-clear-slot="${i}" title="Xóa khung">✕</button>` : ""}
            </div>
          </div>

          <div class="panel-stage">
            ${stageInner}
          </div>

          <div class="panel-caption">
            ${
              isLoading
                ? `<p class="panel-narration loading">⏳ Đang tra cứu luật &amp; sinh diễn biến cho ${escapeHtml(slot.character === "lan" ? "Lan" : "Minh")} tại ${escapeHtml(sc.name)}...</p>`
                : hasBoth
                  ? `
                    <p class="panel-narration">${escapeHtml(sim.emoji)} ${escapeHtml(sim.narration)}</p>
                    <div class="panel-meta-row">
                      <span class="state-pill">${escapeHtml(sim.prevState)} → ${escapeHtml(sim.nextState)}</span>
                      ${sim.citedRules.map((r) => `<span class="rule-pill">Rule: ${escapeHtml(r)}</span>`).join("")}
                    </div>`
                  : `
                    <p class="panel-narration placeholder">
                      ${
                        sc
                          ? `Bối cảnh "${escapeHtml(sc.name)}" đã sẵn sàng. Hãy thả nhân vật vào để xem điều gì xảy ra!`
                          : "Chọn hoặc kéo một Bối cảnh ở bảng phía trên để bắt đầu dựng khung truyện này."
                      }
                    </p>`
            }
          </div>
        </div>
      `;
    })
    .join("");

  // Bind interactions & HTML5 drag-drop
  document.querySelectorAll(".comic-panel").forEach((panelEl) => {
    const idx = Number(panelEl.getAttribute("data-slot"));

    panelEl.querySelector(".panel-stage").addEventListener("click", () => {
      selectedSlot = idx;
      renderComicStrip();
    });

    panelEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      panelEl.classList.add("drag-over");
    });
    panelEl.addEventListener("dragleave", () => {
      panelEl.classList.remove("drag-over");
    });
    panelEl.addEventListener("drop", (e) => {
      e.preventDefault();
      panelEl.classList.remove("drag-over");
      try {
        const payload = JSON.parse(e.dataTransfer.getData("application/json"));
        void placeToken(idx, payload.kind, payload.id);
      } catch {
        // ignore invalid drag payload
      }
    });
  });

  document.querySelectorAll("[data-remove-char]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = Number(btn.getAttribute("data-remove-char"));
      panelSlots[idx].character = null;
      void runLiveSimulation([idx], false);
    });
  });

  document.querySelectorAll("[data-clear-slot]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = Number(btn.getAttribute("data-clear-slot"));
      panelSlots[idx] = { scene: null, character: null };
      void runLiveSimulation([idx], false);
    });
  });
}

function renderTrace(traceId, spans) {
  el("trace-meta").textContent = `${traceId} · ${spans.length} spans`;
  el("trace-list").innerHTML = spans
    .map(
      (s) => `
      <div class="trace-item">
        <span class="trace-kind ${escapeHtml(s.kind)}">${escapeHtml(s.kind.toUpperCase())}</span>
        <div class="trace-detail">
          <strong>${escapeHtml(s.toolName || s.stopReason || s.kind)}</strong>
          ${s.note ? ` — ${escapeHtml(s.note)}` : ""}
          ${s.argsRedacted ? `<small>args: ${escapeHtml(s.argsRedacted)}</small>` : ""}
        </div>
        <span class="trace-metrics">${s.latencyMs}ms · ${s.tokensUsed} tok</span>
      </div>`
    )
    .join("");
}

// Menu & Tutorial Events
el("btn-menu-start").addEventListener("click", () => {
  el("main-menu").classList.add("hidden");
  // Resume highest unlocked uncompleted level, or Level 1
  const nextToPlay =
    levels.find((l) => isLevelUnlocked(l.id) && !isLevelCompleted(l.id)) || levels[0];
  selectLevel(nextToPlay.id);
});

el("btn-menu-tutorial").addEventListener("click", () => {
  el("tutorial-modal").classList.remove("hidden");
});

el("btn-open-tutorial").addEventListener("click", () => {
  el("tutorial-modal").classList.remove("hidden");
});

el("btn-close-tutorial").addEventListener("click", () => {
  el("tutorial-modal").classList.add("hidden");
});

el("btn-tutorial-ok").addEventListener("click", () => {
  el("tutorial-modal").classList.add("hidden");
});

el("btn-back-menu").addEventListener("click", () => {
  renderMainMenuChapters();
  el("main-menu").classList.remove("hidden");
});

el("btn-reset-progress").addEventListener("click", () => {
  progress = { unlockedIds: ["level_1_minh_late"], completedIds: [] };
  saveProgress();
  renderMainMenuChapters();
  if (currentLevel) selectLevel("level_1_minh_late");
});

el("btn-sound").addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  el("btn-sound").textContent = soundEnabled ? "🔊" : "🔇";
});

el("btn-judge-story").addEventListener("click", () => void runExplicitJudge());

el("btn-clear-panels").addEventListener("click", () => {
  panelSlots = Array.from({ length: currentLevel.max_panels }, () => ({ scene: null, character: null }));
  liveResults = Array.from({ length: currentLevel.max_panels }, () => null);
  selectedSlot = 0;
  el("verdict-card").classList.add("hidden");
  setWorkflowPhase("EDITING");
  el("hud-world-state").textContent = `${currentLevel.target_character}=normal · ${currentLevel.initial_time}`;
  renderComicStrip();
});

el("btn-skill-audit").addEventListener("click", async () => {
  const res = await fetch("/api/skill/audit", { method: "POST" });
  const data = await res.json();
  const lines = [
    `Skill: story-rules-audit (v1.1.0) -> Status: ${data.ok ? "PASSED" : "FAILED"}`,
    ...data.audit.checked_files.map(
      (f) => `  • ${f.filename.padEnd(24)} | scene=${f.scene.padEnd(10)} | level=${f.access_level.padEnd(10)} | exposed=${f.exposed_to_caller}`
    ),
    "",
    "Three-Tier Loading Trace:",
    ...data.loadingTrace.map(
      (t) => `  Tier ${t.tier} | ${t.stage.padEnd(18)} | ${t.resource} (${t.bytesLoadedIntoContext}B)`
    ),
  ];
  showInspect("🛡️ Kết quả Skill Audit 3 tầng (story-rules-audit)", lines.join("\n"), !data.ok);
});

el("btn-test-deny").addEventListener("click", async () => {
  const res = await fetch("/api/rules/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scene: "rubric", character: "minh", currentState: "normal" }),
  });
  const data = await res.json();
  showInspect("🔒 MCP Access Boundary Test (player -> judge_rubric_secret.txt)", JSON.stringify(data.data, null, 2), !data.ok);
});

el("btn-ops-health").addEventListener("click", async () => {
  const res = await fetch("/api/ops/health");
  const data = await res.json();
  showInspect("📊 Production Ops Health, SLOs & Kill Switch", JSON.stringify(data, null, 2), data.status !== "HEALTHY");
});

async function submitUserFeedback(rating) {
  const comment = rating === "up" ? "Kết quả kể chuyện và chấm điểm hợp lý." : "Cần cải thiện lời kể hoặc gợi ý nhân quả.";
  const res = await fetch("/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      levelId: currentLevel ? currentLevel.id : "level_1_minh_late",
      traceId: el("trace-meta").textContent || "web-session",
      rating,
      comment,
    }),
  });
  const data = await res.json();
  el("fb-status").textContent = data.ok ? "Đã ghi nhận góp ý!" : "Lỗi gửi góp ý";
}

el("btn-fb-up").addEventListener("click", () => void submitUserFeedback("up"));
el("btn-fb-down").addEventListener("click", () => void submitUserFeedback("down"));

el("btn-close-inspect").addEventListener("click", () => {
  el("inspect-box").classList.add("hidden");
});

async function init() {
  const res = await fetch("/api/levels");
  const data = await res.json();
  levels = data.levels;
  el("llm-badge").textContent = (data.pinnedModel || data.llmProvider || "mock").toUpperCase();
  selectLevel(levels[0].id);
  // Start on the Storybook Main Menu!
  renderMainMenuChapters();
  el("main-menu").classList.remove("hidden");
}

init();
