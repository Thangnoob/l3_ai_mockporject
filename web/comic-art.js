/**
 * Storybook Animated SVG Comic Panel Renderer for AI Storyteller.
 * Draws:
 *  - Empty scenes (when only Scene Concept is placed — waiting for a character!)
 *  - Live animated Scene + Character + State interactions (triggered immediately on character drop!)
 */

function renderCharHead(character, x, y, mood = "normal") {
  const isMinh = character === "minh";
  const skin = isMinh ? "#f3c9a8" : "#f9dcc4";
  const hair = isMinh ? "#1c222e" : "#241c2c";
  const shirt = isMinh ? "#2e7d62" : "#3a6ea5";

  let eyes = "";
  let mouth = "";

  if (mood === "sleep") {
    eyes = `
      <path d="M${x - 9} ${y - 2} Q${x - 5} ${y + 2} ${x - 2} ${y - 2}" fill="none" stroke="#1e1b24" stroke-width="2" stroke-linecap="round"/>
      <path d="M${x + 2} ${y - 2} Q${x + 5} ${y + 2} ${x + 9} ${y - 2}" fill="none" stroke="#1e1b24" stroke-width="2" stroke-linecap="round"/>`;
    mouth = `<ellipse cx="${x}" cy="${y + 7}" rx="3.2" ry="4" fill="#a85751"/>`;
  } else if (mood === "panic" || mood === "shock") {
    eyes = `
      <circle cx="${x - 6}" cy="${y - 2}" r="3.4" fill="#fff" stroke="#1e1b24" stroke-width="1.4"/>
      <circle cx="${x - 6}" cy="${y - 2}" r="1.4" fill="#1e1b24"/>
      <circle cx="${x + 6}" cy="${y - 2}" r="3.4" fill="#fff" stroke="#1e1b24" stroke-width="1.4"/>
      <circle cx="${x + 6}" cy="${y - 2}" r="1.4" fill="#1e1b24"/>`;
    mouth = `<ellipse cx="${x}" cy="${y + 8}" rx="4.5" ry="5.5" fill="#9c3d3d"/>`;
  } else if (mood === "dizzy") {
    eyes = `
      <text x="${x - 9}" y="${y + 1}" font-size="9" font-weight="bold" fill="#1e1b24">@</text>
      <text x="${x + 2}" y="${y + 1}" font-size="9" font-weight="bold" fill="#1e1b24">@</text>`;
    mouth = `<path d="M${x - 5} ${y + 8} Q${x} ${y + 4} ${x + 5} ${y + 8}" fill="none" stroke="#1e1b24" stroke-width="2" stroke-linecap="round"/>`;
  } else if (mood === "happy" || mood === "focus") {
    eyes = `
      <circle cx="${x - 6}" cy="${y - 2}" r="2.2" fill="#1e1b24"/>
      <circle cx="${x + 6}" cy="${y - 2}" r="2.2" fill="#1e1b24"/>`;
    mouth =
      mood === "happy"
        ? `<path d="M${x - 6} ${y + 5} Q${x} ${y + 12} ${x + 6} ${y + 5}" fill="none" stroke="#9c4842" stroke-width="2.2" stroke-linecap="round"/>`
        : `<path d="M${x - 4} ${y + 7} Q${x} ${y + 9} ${x + 4} ${y + 7}" fill="none" stroke="#9c4842" stroke-width="2" stroke-linecap="round"/>`;
  } else {
    eyes = `
      <circle cx="${x - 6}" cy="${y - 2}" r="2.1" fill="#1e1b24"/>
      <circle cx="${x + 6}" cy="${y - 2}" r="2.1" fill="#1e1b24"/>`;
    mouth = `<line x1="${x - 4}" y1="${y + 7}" x2="${x + 4}" y2="${y + 7}" stroke="#9c4842" stroke-width="2" stroke-linecap="round"/>`;
  }

  const backHair = isMinh
    ? ""
    : `<path d="M${x - 19} ${y - 4} C${x - 21} ${y + 14}, ${x - 18} ${y + 24}, ${x - 10} ${y + 28} L${x + 10} ${y + 28} C${x + 18} ${y + 24}, ${x + 21} ${y + 14}, ${x + 19} ${y - 4} Z" fill="${hair}"/>`;

  const frontHair = isMinh
    ? `<path d="M${x - 17} ${y - 5} C${x - 17} ${y - 22}, ${x + 17} ${y - 22}, ${x + 17} ${y - 5} C${x + 10} ${y - 12}, ${x - 8} ${y - 11}, ${x - 17} ${y - 5} Z" fill="${hair}"/>`
    : `<path d="M${x - 18} ${y - 4} C${x - 18} ${y - 22}, ${x + 18} ${y - 22}, ${x + 18} ${y - 4} C${x + 8} ${y - 12}, ${x - 6} ${y - 8}, ${x - 18} ${y - 4} Z" fill="${hair}"/>`;

  const glasses = isMinh
    ? `<rect x="${x - 12}" y="${y - 6}" width="10" height="8" rx="2" fill="rgba(160,220,255,0.2)" stroke="#1e1b24" stroke-width="1.4"/>
       <rect x="${x + 2}" y="${y - 6}" width="10" height="8" rx="2" fill="rgba(160,220,255,0.2)" stroke="#1e1b24" stroke-width="1.4"/>
       <line x1="${x - 2}" y1="${y - 2}" x2="${x + 2}" y2="${y - 2}" stroke="#1e1b24" stroke-width="1.4"/>`
    : "";

  const sweat =
    mood === "panic" || mood === "shock"
      ? `<path class="svg-drop" d="M${x + 18} ${y - 10} Q${x + 22} ${y - 3} ${x + 18} ${y} Q${x + 14} ${y - 3} ${x + 18} ${y - 10} Z" fill="#62c4ff"/>`
      : "";

  return `
    <g class="char-figure">
      ${backHair}
      <path d="M${x - 18} ${y + 38} C${x - 16} ${y + 20}, ${x + 16} ${y + 20}, ${x + 18} ${y + 38} Z" fill="${shirt}" stroke="#1e1b24" stroke-width="2"/>
      <circle cx="${x}" cy="${y}" r="16" fill="${skin}" stroke="#1e1b24" stroke-width="2"/>
      ${frontHair}
      ${eyes}
      ${glasses}
      ${mouth}
      ${sweat}
    </g>
  `;
}

window.renderCharTokenSvg = function renderCharTokenSvg(character) {
  return `<svg viewBox="0 0 64 64" width="44" height="44" class="char-token-svg">
    <circle cx="32" cy="32" r="30" fill="${character === "minh" ? "#1d3b32" : "#22344d"}" stroke="${character === "minh" ? "#2fd67b" : "#62a8ff"}" stroke-width="2.5"/>
    ${renderCharHead(character, 32, 30, "happy")}
  </svg>`;
};

window.renderComicSceneSvg = function renderComicSceneSvg({ scene, character, state, timeStatus }) {
  const clock = timeStatus || "06:30";

  // ===================== BEDROOM =====================
  if (scene === "bedroom") {
    const isNight = character === "lan" && state === "unprepared";
    const sky = isNight ? "#121630" : "#5688c7";
    const wall = isNight ? "#242238" : "#f1e4c9";

    let actorLayer = "";
    if (!character) {
      actorLayer = `
        <g opacity="0.9">
          <rect x="78" y="100" width="144" height="36" rx="8" fill="#d96b6b" stroke="#1e1b24" stroke-width="2.5"/>
          <rect x="82" y="92" width="38" height="16" rx="6" fill="#fff" stroke="#1e1b24" stroke-width="2"/>
          <text x="150" y="123" text-anchor="middle" font-size="11" font-weight="700" fill="#fff5e6">Trống · Thả nhân vật vào!</text>
        </g>`;
    } else if (character === "minh" && state === "confused_timeline") {
      actorLayer = `
        <g class="anim-spin-slow" style="transform-origin: 150px 85px;">
          <circle cx="150" cy="85" r="46" fill="none" stroke="#b682ff" stroke-width="4" stroke-dasharray="10 8"/>
          <circle cx="150" cy="85" r="28" fill="none" stroke="#f5b942" stroke-width="3" stroke-dasharray="6 6"/>
        </g>
        <g class="anim-pop">${renderCharHead("minh", 150, 92, "dizzy")}</g>`;
    } else if (character === "minh") {
      actorLayer = `
        <!-- Bed + Minh snuggled sleeping -->
        <rect x="76" y="102" width="148" height="34" rx="8" fill="#c95d63" stroke="#1e1b24" stroke-width="2.5"/>
        <rect x="82" y="92" width="36" height="16" rx="6" fill="#fff" stroke="#1e1b24" stroke-width="2"/>
        <g class="anim-breathe" transform="translate(-40, 14) rotate(-18 112 96)">
          ${renderCharHead("minh", 112, 92, "sleep")}
        </g>
        <!-- Blanket tucked over Minh -->
        <path d="M116 98 Q166 86 220 104 L222 136 L114 136 Z" fill="#e07a5f" stroke="#1e1b24" stroke-width="2.5"/>
        <!-- Violently ringing Alarm Clock -->
        <g class="anim-ring" style="transform-origin: 252px 104px;">
          <circle cx="252" cy="106" r="15" fill="#f5b942" stroke="#1e1b24" stroke-width="2.2"/>
          <circle cx="252" cy="106" r="11" fill="#fff"/>
          <line x1="252" y1="106" x2="252" y2="99" stroke="#1e1b24" stroke-width="2"/>
          <line x1="252" y1="106" x2="258" y2="108" stroke="#e63946" stroke-width="2"/>
          <path d="M232 90 Q227 98 232 106" fill="none" stroke="#e63946" stroke-width="2.2" stroke-linecap="round"/>
          <path d="M272 90 Q277 98 272 106" fill="none" stroke="#e63946" stroke-width="2.2" stroke-linecap="round"/>
        </g>
        <!-- Floating Zzz -->
        <text x="128" y="64" class="anim-float-z" font-size="16" font-weight="900" fill="#2b2d42">Z</text>
        <text x="144" y="48" class="anim-float-z-2" font-size="20" font-weight="900" fill="#2b2d42">Z</text>
        <text x="164" y="34" class="anim-float-z-3" font-size="14" font-weight="900" fill="#4da3ff">z</text>`;
    } else if (character === "lan" && state === "unprepared") {
      actorLayer = `
        <!-- Gaming Desk + Glowing RGB Monitor -->
        <rect x="164" y="106" width="108" height="36" rx="4" fill="#3a3352" stroke="#1e1b24" stroke-width="2.5"/>
        <rect x="206" y="62" width="54" height="38" rx="4" fill="#111" stroke="#62a8ff" stroke-width="2.5"/>
        <rect x="211" y="67" width="44" height="28" fill="#24d1a0" class="anim-flicker"/>
        <polygon points="206,62 128,84 128,124 206,100" fill="#4da3ff" opacity="0.18"/>
        <!-- Lan happily gaming with headphones -->
        <g class="anim-pop">${renderCharHead("lan", 142, 88, "happy")}</g>
        <path d="M124 86 C124 66, 160 66, 160 86" fill="none" stroke="#f5b942" stroke-width="3.5"/>
        <rect x="120" y="81" width="7" height="12" rx="3" fill="#f5b942" stroke="#1e1b24" stroke-width="1.5"/>
        <rect x="157" y="81" width="7" height="12" rx="3" fill="#f5b942" stroke="#1e1b24" stroke-width="1.5"/>
        <!-- Closed neglected textbook on floor -->
        <rect x="64" y="122" width="38" height="14" rx="2" fill="#e63946" stroke="#1e1b24" stroke-width="2"/>
        <text x="83" y="132" text-anchor="middle" font-size="8" font-weight="800" fill="#fff">TOÁN</text>`;
    } else {
      actorLayer = `
        <rect x="76" y="102" width="148" height="34" rx="8" fill="#5e9c76" stroke="#1e1b24" stroke-width="2.5"/>
        <g class="anim-breathe">${renderCharHead(character, 126, 88, "sleep")}</g>
        <circle cx="195" cy="48" r="18" fill="#fff" stroke="#1e1b24" stroke-width="2"/>
        <text x="195" y="54" text-anchor="middle" font-size="14" font-weight="900" fill="#1f9d55">A+</text>`;
    }

    return `<svg viewBox="0 0 300 156" class="comic-svg">
      <rect width="300" height="156" fill="${wall}"/>
      <!-- Floor -->
      <rect y="126" width="300" height="30" fill="${isNight ? "#181626" : "#d8c3a5"}"/>
      <!-- Window -->
      <rect x="20" y="18" width="66" height="54" rx="4" fill="${sky}" stroke="#1e1b24" stroke-width="2.5"/>
      ${isNight ? '<circle cx="44" cy="38" r="9" fill="#ffe680"/><circle cx="64" cy="30" r="2" fill="#fff"/><circle cx="72" cy="48" r="2" fill="#fff"/>' : '<circle cx="62" cy="38" r="10" fill="#ffd166"/>'}
      <line x1="53" y1="18" x2="53" y2="72" stroke="#1e1b24" stroke-width="2"/>
      <line x1="20" y1="45" x2="86" y2="45" stroke="#1e1b24" stroke-width="2"/>
      <!-- Nightstand -->
      <rect x="234" y="114" width="40" height="28" rx="3" fill="#8d6e63" stroke="#1e1b24" stroke-width="2"/>
      ${actorLayer}
      <rect x="236" y="8" width="56" height="20" rx="6" fill="rgba(20,18,28,0.82)"/>
      <text x="264" y="22" text-anchor="middle" font-family="monospace" font-size="11" font-weight="700" fill="#f5b942">${clock}</text>
    </svg>`;
  }

  // ===================== BUS STOP =====================
  if (scene === "bus_stop") {
    let actorLayer = "";
    if (!character) {
      actorLayer = `
        <rect x="92" y="102" width="76" height="12" rx="3" fill="#a87c4f" stroke="#1e1b24" stroke-width="2"/>
        <text x="150" y="142" text-anchor="middle" font-size="11" font-weight="700" fill="#e6edf5">Trạm vắng · Thả nhân vật vào!</text>`;
    } else if (state === "missed_bus") {
      actorLayer = `
        <!-- Departing Yellow Bus zooming off right! -->
        <g class="anim-bus-leave">
          <rect x="172" y="54" width="112" height="62" rx="8" fill="#f5b942" stroke="#1e1b24" stroke-width="2.5"/>
          <rect x="182" y="64" width="28" height="22" rx="3" fill="#9cd3ff" stroke="#1e1b24" stroke-width="1.8"/>
          <rect x="218" y="64" width="28" height="22" rx="3" fill="#9cd3ff" stroke="#1e1b24" stroke-width="1.8"/>
          <rect x="254" y="64" width="22" height="22" rx="3" fill="#9cd3ff" stroke="#1e1b24" stroke-width="1.8"/>
          <circle cx="196" cy="116" r="10" fill="#222" stroke="#111" stroke-width="2"/>
          <circle cx="262" cy="116" r="10" fill="#222" stroke="#111" stroke-width="2"/>
          <circle cx="158" cy="108" r="8" fill="#dfe6ed" opacity="0.85"/>
          <circle cx="144" cy="100" r="11" fill="#dfe6ed" opacity="0.65"/>
        </g>
        <!-- Minh sprinting desperately -->
        <g class="anim-sprint">${renderCharHead(character, 92, 86, "panic")}</g>
        <line x1="42" y1="84" x2="62" y2="84" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>
        <line x1="36" y1="96" x2="58" y2="96" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>`;
    } else if (state === "confused_timeline") {
      actorLayer = `
        <g class="anim-pop">${renderCharHead(character, 146, 86, "dizzy")}</g>
        <text x="190" y="62" font-size="22" font-weight="900" fill="#b682ff">???</text>`;
    } else {
      const mood = state === "unprepared" ? "sleep" : "happy";
      actorLayer = `
        <!-- Bus stopped neatly at curb -->
        <g class="anim-bus-arrive">
          <rect x="132" y="54" width="138" height="62" rx="8" fill="#f5b942" stroke="#1e1b24" stroke-width="2.5"/>
          <rect x="144" y="64" width="32" height="22" rx="3" fill="#bce3ff" stroke="#1e1b24" stroke-width="1.8"/>
          <rect x="184" y="64" width="32" height="22" rx="3" fill="#bce3ff" stroke="#1e1b24" stroke-width="1.8"/>
          <rect x="226" y="62" width="24" height="46" rx="3" fill="#2b2d42" stroke="#1e1b24" stroke-width="1.8"/>
          <circle cx="160" cy="116" r="10" fill="#222"/>
          <circle cx="242" cy="116" r="10" fill="#222"/>
        </g>
        <g class="anim-pop">${renderCharHead(character, 98, 86, mood)}</g>
        ${mood === "happy" ? '<text x="116" y="54" font-size="16">✨</text>' : '<text x="116" y="58" font-size="14" font-weight="800" fill="#2b2d42">🥱</text>'}`;
    }

    return `<svg viewBox="0 0 300 156" class="comic-svg">
      <rect width="300" height="114" fill="#9ed0f5"/>
      <circle cx="48" cy="30" r="14" fill="#ffe680"/>
      <!-- Road -->
      <rect y="114" width="300" height="42" fill="#3a404d"/>
      <line x1="10" y1="136" x2="290" y2="136" stroke="#f5b942" stroke-width="3" stroke-dasharray="18 14"/>
      <!-- Bus Stop Signpost -->
      <rect x="44" y="42" width="5" height="72" fill="#2b2d42"/>
      <rect x="30" y="34" width="34" height="22" rx="4" fill="#2b70c9" stroke="#1e1b24" stroke-width="2"/>
      <text x="47" y="49" text-anchor="middle" font-size="10" font-weight="900" fill="#fff">BUS</text>
      ${actorLayer}
      <rect x="236" y="8" width="56" height="20" rx="6" fill="rgba(20,18,28,0.82)"/>
      <text x="264" y="22" text-anchor="middle" font-family="monospace" font-size="11" font-weight="700" fill="#f5b942">${clock}</text>
    </svg>`;
  }

  // ===================== SCHOOL =====================
  if (scene === "school") {
    let actorLayer = "";
    if (!character) {
      actorLayer = `
        <rect x="108" y="76" width="84" height="58" fill="#98c1d9" stroke="#1e1b24" stroke-width="2.5"/>
        <text x="150" y="148" text-anchor="middle" font-size="11" font-weight="700" fill="#2b2d42">Cổng trường · Thả nhân vật vào!</text>`;
    } else if (state === "late_for_school") {
      actorLayer = `
        <!-- Locked Iron Gate Bars -->
        <rect x="96" y="70" width="108" height="66" fill="#465266" stroke="#1e1b24" stroke-width="2.5"/>
        <g stroke="#1e1b24" stroke-width="3">
          <line x1="114" y1="70" x2="114" y2="136"/>
          <line x1="132" y1="70" x2="132" y2="136"/>
          <line x1="150" y1="70" x2="150" y2="136"/>
          <line x1="168" y1="70" x2="168" y2="136"/>
          <line x1="186" y1="70" x2="186" y2="136"/>
        </g>
        <!-- Giant Slamming Padlock -->
        <g class="anim-stamp" style="transform-origin: 150px 104px;">
          <path d="M140 96 V86 A10 10 0 0 1 160 86 V96" fill="none" stroke="#ffd166" stroke-width="4"/>
          <rect x="134" y="94" width="32" height="24" rx="5" fill="#f5b942" stroke="#1e1b24" stroke-width="2.2"/>
          <circle cx="150" cy="105" r="3.5" fill="#1e1b24"/>
        </g>
        <!-- Shocked Minh outside locked gate -->
        <g class="anim-pop">${renderCharHead("minh", 64, 98, "shock")}</g>
        <text x="218" y="96" font-size="13" font-weight="900" fill="#e63946">TRỄ GIỜ!</text>`;
    } else if (state === "failed_exam") {
      actorLayer = `
        <!-- Exam Room Desk -->
        <rect x="70" y="106" width="160" height="36" rx="4" fill="#b08968" stroke="#1e1b24" stroke-width="2.5"/>
        <g class="anim-pop">${renderCharHead("lan", 122, 86, "panic")}</g>
        <!-- Exam Paper with slamming RED 3.5 grade! -->
        <rect x="164" y="76" width="52" height="58" rx="3" fill="#fff" stroke="#1e1b24" stroke-width="2"/>
        <line x1="172" y1="90" x2="206" y2="90" stroke="#ccc" stroke-width="2"/>
        <line x1="172" y1="100" x2="200" y2="100" stroke="#ccc" stroke-width="2"/>
        <g class="anim-stamp" style="transform-origin: 190px 114px;">
          <circle cx="190" cy="112" r="16" fill="none" stroke="#e63946" stroke-width="2.5"/>
          <text x="190" y="117" text-anchor="middle" font-size="14" font-weight="900" fill="#e63946">3.5</text>
        </g>`;
    } else if (state === "passed_exam") {
      actorLayer = `
        <rect x="70" y="106" width="160" height="36" rx="4" fill="#b08968" stroke="#1e1b24" stroke-width="2.5"/>
        <g class="anim-pop">${renderCharHead("lan", 122, 86, "happy")}</g>
        <rect x="164" y="74" width="54" height="60" rx="3" fill="#fff" stroke="#1e1b24" stroke-width="2"/>
        <g class="anim-stamp" style="transform-origin: 191px 106px;">
          <text x="191" y="110" text-anchor="middle" font-size="16" font-weight="900" fill="#1f9d55">9.5★</text>
        </g>`;
    } else {
      const mood = state === "barely_on_time" ? "panic" : "happy";
      actorLayer = `
        <!-- Open School Gate -->
        <rect x="108" y="72" width="84" height="64" fill="#dff6ff" stroke="#1e1b24" stroke-width="2.5"/>
        <g class="anim-pop">${renderCharHead(character, 150, 96, mood)}</g>
        <text x="150" y="64" text-anchor="middle" font-size="11" font-weight="900" fill="#1f9d55">${state === "barely_on_time" ? "SUÝT TRỄ!" : "ĐÚNG GIỜ!"}</text>`;
    }

    return `<svg viewBox="0 0 300 156" class="comic-svg">
      <rect width="300" height="156" fill="#cde8ff"/>
      <rect y="128" width="300" height="28" fill="#d8cfc0"/>
      <!-- School Building -->
      <rect x="34" y="34" width="232" height="96" rx="4" fill="#f2d399" stroke="#1e1b24" stroke-width="2.5"/>
      <polygon points="24,36 150,8 276,36" fill="#c8553d" stroke="#1e1b24" stroke-width="2.5"/>
      <circle cx="150" cy="46" r="13" fill="#fff" stroke="#1e1b24" stroke-width="2"/>
      <line x1="150" y1="46" x2="150" y2="38" stroke="#1e1b24" stroke-width="2"/>
      <line x1="150" y1="46" x2="157" y2="48" stroke="#e63946" stroke-width="2"/>
      ${actorLayer}
      <rect x="236" y="8" width="56" height="20" rx="6" fill="rgba(20,18,28,0.82)"/>
      <text x="264" y="22" text-anchor="middle" font-family="monospace" font-size="11" font-weight="700" fill="#f5b942">${clock}</text>
    </svg>`;
  }

  // ===================== LIBRARY =====================
  let libActor = "";
  if (!character) {
    libActor = `<text x="150" y="144" text-anchor="middle" font-size="11" font-weight="700" fill="#f5e6c8">Thư viện yên tĩnh · Thả nhân vật vào!</text>`;
  } else if (state === "drowsy") {
    libActor = `
      <g class="anim-breathe">${renderCharHead(character, 142, 96, "sleep")}</g>
      <text x="166" y="70" class="anim-float-z" font-size="16" font-weight="900" fill="#ffd166">Zzz</text>`;
  } else {
    libActor = `
      <g class="anim-pop">${renderCharHead(character, 142, 86, "focus")}</g>
      <!-- Open Book -->
      <polygon points="108,118 142,110 176,118 172,130 142,124 112,130" fill="#fff" stroke="#1e1b24" stroke-width="2"/>
      <!-- Glowing Lightbulb -->
      <g class="anim-bulb">
        <circle cx="142" cy="44" r="12" fill="#ffe66d" stroke="#1e1b24" stroke-width="2"/>
        <text x="142" y="49" text-anchor="middle" font-size="13">💡</text>
      </g>`;
  }

  return `<svg viewBox="0 0 300 156" class="comic-svg">
    <rect width="300" height="156" fill="#2c2233"/>
    <!-- Bookshelves -->
    <rect x="18" y="18" width="264" height="86" rx="4" fill="#5c3d2e" stroke="#1e1b24" stroke-width="2.5"/>
    <g stroke="#1e1b24" stroke-width="1.5">
      <rect x="28" y="28" width="14" height="30" fill="#e07a5f"/>
      <rect x="44" y="28" width="12" height="30" fill="#3d405b"/>
      <rect x="58" y="28" width="16" height="30" fill="#81b29a"/>
      <rect x="76" y="28" width="13" height="30" fill="#f2cc8f"/>
      <rect x="210" y="28" width="14" height="30" fill="#4da3ff"/>
      <rect x="226" y="28" width="16" height="30" fill="#e63946"/>
      <rect x="244" y="28" width="14" height="30" fill="#2fd67b"/>
    </g>
    <!-- Desk + Banker's Lamp -->
    <rect x="46" y="114" width="208" height="42" rx="4" fill="#8d5b4c" stroke="#1e1b24" stroke-width="2.5"/>
    <polygon points="212,92 238,92 244,104 206,104" fill="#2fd67b" stroke="#1e1b24" stroke-width="2"/>
    <rect x="222" y="104" width="6" height="12" fill="#f5b942"/>
    ${libActor}
    <rect x="236" y="8" width="56" height="20" rx="6" fill="rgba(20,18,28,0.82)"/>
    <text x="264" y="22" text-anchor="middle" font-family="monospace" font-size="11" font-weight="700" fill="#f5b942">${clock}</text>
  </svg>`;
};
