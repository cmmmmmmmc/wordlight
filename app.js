import {
  parseKrc,
  decodeKrcBuffer,
  findLineIndex,
  formatClock,
  formatPrecise,
} from "./krc.js";

const SAMPLE_KRC = `[id:$00000000]
[ar:Wordlight]
[ti:Venimos a perder]
[by:KRC demo]
[offset:0]
[21440,9600]<0,720,0>Venimos <720,240,0>a <960,800,0>perder, <4640,320,0>de <4960,320,0>eso <5280,480,0>estoy <5760,3840,0>seguro
[32000,7600]<0,420,0>Nada <420,380,0>queda <800,520,0>igual <1400,300,0>cuando <1700,520,0>suena <2220,5380,0>esta canción
[40000,7000]<0,380,0>Sigue <380,300,0>el <680,640,0>ritmo, <1420,340,0>deja <1760,5240,0>que te lleve
`;

const DEMO_AUDIO = "./demo/demo-beat.mp3";

const ICON_PLAY = "M8 5v14l11-7z";
const ICON_PAUSE = "M7 5h3.5v14H7zm6.5 0H17v14h-3.5z";

const el = {
  audio: /** @type {HTMLAudioElement} */ (document.getElementById("audio")),
  audioUrl: /** @type {HTMLInputElement} */ (document.getElementById("audioUrl")),
  audioFile: /** @type {HTMLInputElement} */ (document.getElementById("audioFile")),
  loadUrlBtn: /** @type {HTMLButtonElement} */ (document.getElementById("loadUrlBtn")),
  demoBtn: /** @type {HTMLButtonElement} */ (document.getElementById("demoBtn")),
  krcInput: /** @type {HTMLTextAreaElement} */ (document.getElementById("krcInput")),
  krcFile: /** @type {HTMLInputElement} */ (document.getElementById("krcFile")),
  krcNote: /** @type {HTMLElement} */ (document.getElementById("krcNote")),
  sampleBtn: /** @type {HTMLButtonElement} */ (document.getElementById("sampleBtn")),
  clearBtn: /** @type {HTMLButtonElement} */ (document.getElementById("clearBtn")),
  issues: /** @type {HTMLUListElement} */ (document.getElementById("issues")),
  lyrics: /** @type {HTMLElement} */ (document.getElementById("lyrics")),
  lyricsViewport: /** @type {HTMLElement} */ (document.getElementById("lyricsViewport")),
  followBtn: /** @type {HTMLButtonElement} */ (document.getElementById("followBtn")),
  overview: /** @type {HTMLCanvasElement} */ (document.getElementById("overview")),
  timeline: /** @type {HTMLCanvasElement} */ (document.getElementById("timeline")),
  timelineTip: /** @type {HTMLElement} */ (document.getElementById("timelineTip")),
  playBtn: /** @type {HTMLButtonElement} */ (document.getElementById("playBtn")),
  playIcon: /** @type {SVGPathElement} */ (document.getElementById("playIcon")),
  prevBtn: /** @type {HTMLButtonElement} */ (document.getElementById("prevBtn")),
  nextBtn: /** @type {HTMLButtonElement} */ (document.getElementById("nextBtn")),
  zenBtn: /** @type {HTMLButtonElement} */ (document.getElementById("zenBtn")),
  rateSelect: /** @type {HTMLSelectElement} */ (document.getElementById("rateSelect")),
  zoomSelect: /** @type {HTMLSelectElement} */ (document.getElementById("zoomSelect")),
  offsetValue: /** @type {HTMLOutputElement} */ (document.getElementById("offsetValue")),
  offsetMinus: /** @type {HTMLButtonElement} */ (document.getElementById("offsetMinus")),
  offsetPlus: /** @type {HTMLButtonElement} */ (document.getElementById("offsetPlus")),
  clockNow: /** @type {HTMLElement} */ (document.getElementById("clockNow")),
  clockTotal: /** @type {HTMLElement} */ (document.getElementById("clockTotal")),
  status: /** @type {HTMLElement} */ (document.getElementById("status")),
  trackTitle: /** @type {HTMLElement} */ (document.getElementById("trackTitle")),
  trackSub: /** @type {HTMLElement} */ (document.getElementById("trackSub")),
  statLines: /** @type {HTMLElement} */ (document.getElementById("statLines")),
  statWords: /** @type {HTMLElement} */ (document.getElementById("statWords")),
  statLength: /** @type {HTMLElement} */ (document.getElementById("statLength")),
  dropzone: /** @type {HTMLElement} */ (document.getElementById("dropzone")),
};

let doc = emptyDoc();
/** @type {HTMLElement[]} */
let lineEls = [];
/** @type {HTMLElement[][]} */
let wordEls = [];

let objectUrl = "";
let audioReady = false;
let rafId = 0;
let activeLine = -1;
let followScroll = true;

/** positive delays the lyrics, negative advances them */
let offsetMs = 0;

let virtualPlaying = false;
let virtualMs = 0;
let virtualLastTs = 0;

let dragging = false;
let hoverMs = null;
let frozenRange = null;

/** visible span of the detail timeline; 0 means the whole song */
let zoomSec = 14;

function emptyDoc() {
  return {
    meta: {},
    lines: [],
    issues: [],
    offsetMs: 0,
    startMs: 0,
    endMs: 0,
    wordCount: 0,
    format: "empty",
  };
}

/* ------------------------------------------------------------------ */
/* clock helpers                                                       */
/* ------------------------------------------------------------------ */

function setStatus(text, warn = false) {
  el.status.textContent = text;
  el.status.classList.toggle("is-warn", warn);
}

function hasAudio() {
  return audioReady && Boolean(el.audio.src);
}

function audioDurationMs() {
  const d = el.audio.duration;
  return Number.isFinite(d) && d > 0 ? d * 1000 : 0;
}

function lyricSpanMs() {
  if (!doc.lines.length) return 0;
  return Math.max(0, doc.endMs + offsetMs);
}

function totalMs() {
  return Math.max(audioDurationMs(), lyricSpanMs(), 1000);
}

function displayTotalMs() {
  if (!doc.lines.length && !hasAudio()) return 0;
  return totalMs();
}

function isPlaying() {
  return hasAudio() ? !el.audio.paused && !el.audio.ended : virtualPlaying;
}

function audioClockMs() {
  return hasAudio() ? (el.audio.currentTime || 0) * 1000 : virtualMs;
}

function lyricClockMs() {
  return audioClockMs() - offsetMs;
}

function seekToAudioMs(ms) {
  const target = Math.min(totalMs(), Math.max(0, ms));
  if (hasAudio()) el.audio.currentTime = target / 1000;
  else virtualMs = target;
  renderAt();
}

function seekToLyricMs(ms) {
  seekToAudioMs(ms + offsetMs);
}

/* ------------------------------------------------------------------ */
/* lyric pane                                                          */
/* ------------------------------------------------------------------ */

function renderLyrics() {
  el.lyrics.replaceChildren();
  lineEls = [];
  wordEls = [];
  activeLine = -1;

  if (!doc.lines.length) {
    const p = document.createElement("p");
    p.className = "lyrics-empty";
    p.innerHTML =
      '粘贴 KRC 歌词，或把 <code>.krc</code> 文件拖进来。<br />播放时每个字会按时间轴点亮。';
    el.lyrics.appendChild(p);
    return;
  }

  let prevEnd = null;
  doc.lines.forEach((line, index) => {
    if (prevEnd !== null && line.start - prevEnd >= 3000) {
      const gap = document.createElement("p");
      gap.className = "line-gap";
      gap.textContent = `${((line.start - prevEnd) / 1000).toFixed(1)}s 间奏`;
      el.lyrics.appendChild(gap);
    }
    prevEnd = line.end;

    const p = document.createElement("p");
    p.className = "line";
    p.dataset.line = String(index);

    const spans = [];
    for (const word of line.words) {
      const span = document.createElement("span");
      span.className = "word";
      span.textContent = word.text;
      p.appendChild(span);
      spans.push(span);
    }
    el.lyrics.appendChild(p);
    lineEls.push(p);
    wordEls.push(spans);
  });
}

function paintWordProgress(index, tMs) {
  const line = doc.lines[index];
  const spans = wordEls[index] || [];
  for (let i = 0; i < spans.length; i++) {
    const word = line.words[i];
    const span = spans[i];
    const live = tMs >= word.start && tMs < word.end;
    const sung = tMs >= word.end;
    span.classList.toggle("is-current", live);
    span.classList.toggle("is-sung", sung);
    if (live) {
      const width = Math.max(1, word.end - word.start);
      const pct = Math.min(100, Math.max(0, ((tMs - word.start) / width) * 100));
      span.style.setProperty("--word-progress", `${pct.toFixed(1)}%`);
    } else {
      span.style.removeProperty("--word-progress");
    }
  }
}

function setLineState(index, state) {
  const lineEl = lineEls[index];
  if (!lineEl) return;
  const spans = wordEls[index] || [];

  if (state === "active") {
    lineEl.classList.add("is-active");
    lineEl.classList.remove("is-past");
    for (const span of spans) {
      span.classList.remove("is-sung");
      span.classList.remove("is-current");
      span.style.removeProperty("--word-progress");
    }
    return;
  }

  lineEl.classList.remove("is-active");
  lineEl.classList.toggle("is-past", state === "past");
  for (const span of spans) {
    span.classList.remove("is-current");
    span.style.removeProperty("--word-progress");
    span.classList.toggle("is-sung", state === "past");
  }
}

function centerOnLine(index, smooth = true) {
  const lineEl = lineEls[index];
  if (!lineEl) return;
  const viewport = el.lyricsViewport;
  const top = lineEl.offsetTop - viewport.clientHeight / 2 + lineEl.offsetHeight / 2;
  viewport.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
}

function highlightAt(tMs) {
  if (!doc.lines.length) return;

  const index = findLineIndex(doc.lines, tMs);

  if (index !== activeLine) {
    activeLine = index;
    for (let i = 0; i < lineEls.length; i++) {
      if (i === index) setLineState(i, "active");
      else if (i < index) setLineState(i, "past");
      else setLineState(i, "idle");
    }

    if (index >= 0) {
      if (followScroll) centerOnLine(index);
      else el.followBtn.hidden = false;
    }
    updateControls();
  }

  if (index >= 0) paintWordProgress(index, tMs);
}

/* ------------------------------------------------------------------ */
/* canvas helpers                                                      */
/* ------------------------------------------------------------------ */

const dpr = () => Math.min(window.devicePixelRatio || 1, 2);

function fitCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const scale = dpr();
  const w = Math.max(1, Math.round(rect.width * scale));
  const h = Math.max(1, Math.round(rect.height * scale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { scale, w, h, cssW: rect.width };
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, h / 2, w / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/** Visible time window of the detail timeline. */
function viewRange() {
  const total = totalMs();
  if (zoomSec === 0 || total <= zoomSec * 1000) return { start: 0, end: total };
  /* Freeze the window while scrubbing, otherwise the seek target slides away. */
  if (frozenRange) return frozenRange;
  const span = zoomSec * 1000;
  const center = audioClockMs();
  const start = Math.max(0, Math.min(total - span, center - span / 2));
  return { start, end: start + span };
}

function tickStep(spanMs, widthPx) {
  const target = Math.max(3, Math.floor(widthPx / 90));
  const raw = spanMs / target;
  const steps = [
    250, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000,
  ];
  return steps.find((s) => s >= raw) || 600000;
}

function drawTimeline() {
  const canvas = el.timeline;
  const { scale, w, h } = fitCanvas(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const padX = 1 * scale;
  const innerW = w - padX * 2;
  const laneTop = 26 * scale;
  const laneH = 40 * scale;
  const rulerY = 15 * scale;
  const { start: vStart, end: vEnd } = viewRange();
  const span = Math.max(1, vEnd - vStart);
  const xOf = (ms) => padX + ((ms - vStart) / span) * innerW;

  ctx.clearRect(0, 0, w, h);

  /* ruler */
  ctx.font = `${10.5 * scale}px ui-monospace, Menlo, monospace`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const step = tickStep(span, innerW / scale);
  for (let t = Math.ceil(vStart / step) * step; t <= vEnd; t += step) {
    const x = xOf(t);
    ctx.fillStyle = "rgba(226, 237, 230, 0.18)";
    ctx.fillRect(x, rulerY + 6 * scale, Math.max(1, scale), 4 * scale);
    ctx.fillStyle = "rgba(226, 237, 230, 0.32)";
    ctx.fillText(formatClock(t), x + 4 * scale, rulerY);
  }

  /* empty track */
  ctx.fillStyle = "rgba(226, 237, 230, 0.05)";
  roundRect(ctx, padX, laneTop, innerW, laneH, 6 * scale);
  ctx.fill();

  const now = audioClockMs();
  const textFont = `600 ${12 * scale}px "Instrument Sans", system-ui, sans-serif`;
  const nowFont = `600 ${12.5 * scale}px "Instrument Sans", system-ui, sans-serif`;

  for (let i = 0; i < doc.lines.length; i++) {
    const line = doc.lines[i];
    const lineStart = line.start + offsetMs;
    const lineEnd = line.end + offsetMs;
    if (lineEnd < vStart - 500 || lineStart > vEnd + 500) continue;

    const x0 = xOf(lineStart);
    const x1 = xOf(lineEnd);
    const barW = Math.max(3 * scale, x1 - x0);
    const isActive = i === activeLine;
    const isPast = lineEnd <= now;

    ctx.save();
    roundRect(ctx, x0, laneTop + 4 * scale, barW, laneH - 8 * scale, 5 * scale);
    ctx.fillStyle = isActive
      ? "rgba(184, 243, 77, 0.92)"
      : isPast
        ? "rgba(184, 243, 77, 0.14)"
        : "rgba(226, 237, 230, 0.07)";
    ctx.fill();
    ctx.restore();

    if (barW < 8 * scale) continue;

    ctx.save();
    roundRect(ctx, x0, laneTop + 4 * scale, barW, laneH - 8 * scale, 5 * scale);
    ctx.clip();

    /* word boundaries */
    for (const word of line.words) {
      const wx = xOf(word.start + offsetMs);
      if (wx <= x0 + scale || wx >= x1 - scale) continue;
      ctx.fillStyle = isActive ? "rgba(11, 15, 13, 0.25)" : "rgba(11, 15, 13, 0.35)";
      ctx.fillRect(wx, laneTop + 10 * scale, Math.max(1, scale), laneH - 20 * scale);
    }

    ctx.font = isActive ? nowFont : textFont;
    ctx.fillStyle = isActive
      ? "rgba(9, 14, 10, 0.94)"
      : isPast
        ? "rgba(226, 237, 230, 0.34)"
        : "rgba(226, 237, 230, 0.66)";
    ctx.textBaseline = "middle";
    ctx.fillText(line.text.trim(), x0 + 7 * scale, laneTop + laneH / 2);
    ctx.restore();
  }

  /* hover guide */
  if (hoverMs !== null && !dragging && hoverMs >= vStart && hoverMs <= vEnd) {
    const hx = xOf(hoverMs);
    ctx.fillStyle = "rgba(226, 237, 230, 0.22)";
    ctx.fillRect(hx, laneTop - 3 * scale, Math.max(1, scale), laneH + 6 * scale);
  }

  /* playhead */
  const px = Math.min(w - scale, Math.max(scale, xOf(now)));
  ctx.fillStyle = "#eaffc7";
  ctx.fillRect(px - scale, laneTop - 6 * scale, Math.max(1.5 * scale, 2 * scale), laneH + 12 * scale);
  ctx.beginPath();
  ctx.moveTo(px - 4.5 * scale, 2 * scale);
  ctx.lineTo(px + 4.5 * scale, 2 * scale);
  ctx.lineTo(px, 8 * scale);
  ctx.closePath();
  ctx.fill();
}

function drawOverview() {
  const canvas = el.overview;
  const { scale, w, h } = fitCanvas(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const padX = 1 * scale;
  const innerW = w - padX * 2;
  const total = totalMs();
  const xOf = (ms) => padX + (Math.min(total, Math.max(0, ms)) / total) * innerW;
  const barY = 9 * scale;
  const barH = h - 18 * scale;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "rgba(226, 237, 230, 0.06)";
  roundRect(ctx, padX, barY, innerW, barH, 3 * scale);
  ctx.fill();

  ctx.fillStyle = "rgba(226, 237, 230, 0.16)";
  for (const line of doc.lines) {
    const x0 = xOf(line.start + offsetMs);
    const x1 = xOf(line.end + offsetMs);
    ctx.fillRect(x0, barY, Math.max(scale, x1 - x0), barH);
  }

  const { start: vStart, end: vEnd } = viewRange();
  if (zoomSec !== 0 && total > zoomSec * 1000) {
    const wx0 = xOf(vStart);
    const wx1 = xOf(vEnd);
    ctx.strokeStyle = "rgba(184, 243, 77, 0.55)";
    ctx.lineWidth = 1.5 * scale;
    roundRect(ctx, wx0, barY - 2 * scale, Math.max(4 * scale, wx1 - wx0), barH + 4 * scale, 3 * scale);
    ctx.stroke();
  }

  const px = xOf(audioClockMs());
  ctx.fillStyle = "#b8f34d";
  ctx.fillRect(px - scale, 1 * scale, Math.max(1.5 * scale, 2 * scale), h - 2 * scale);
}

/* ------------------------------------------------------------------ */
/* animation                                                           */
/* ------------------------------------------------------------------ */

function renderAt() {
  const clock = audioClockMs();
  el.clockNow.textContent = formatPrecise(clock);
  el.clockTotal.textContent = formatPrecise(displayTotalMs());
  highlightAt(lyricClockMs());
  drawTimeline();
  drawOverview();
}

function frame(ts) {
  if (virtualPlaying && !hasAudio()) {
    if (virtualLastTs) virtualMs += ts - virtualLastTs;
    virtualLastTs = ts;
    if (virtualMs >= totalMs()) {
      virtualMs = totalMs();
      virtualPlaying = false;
      virtualLastTs = 0;
      setPlayingUI(false);
      setStatus("播放结束");
    }
  }

  renderAt();

  if (isPlaying()) rafId = requestAnimationFrame(frame);
  else rafId = 0;
}

function ensureLoop() {
  if (!rafId) rafId = requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------ */
/* transport                                                           */
/* ------------------------------------------------------------------ */

function setPlayingUI(playing) {
  el.playIcon.setAttribute("d", playing ? ICON_PAUSE : ICON_PLAY);
  el.playBtn.setAttribute("aria-label", playing ? "暂停" : "播放");
}

function updateControls() {
  const ready = doc.lines.length > 0;
  el.playBtn.disabled = !ready;
  el.prevBtn.disabled = !ready || activeLine <= 0;
  el.nextBtn.disabled = !ready || activeLine >= doc.lines.length - 1;
  el.offsetValue.textContent = `${offsetMs >= 0 ? "+" : "−"}${(
    Math.abs(offsetMs) / 1000
  ).toFixed(1)}s`;
}

async function togglePlay() {
  if (!doc.lines.length) return;

  if (!hasAudio()) {
    if (virtualPlaying) {
      virtualPlaying = false;
      virtualLastTs = 0;
      setPlayingUI(false);
      setStatus("已暂停（仅歌词时钟预览）");
      renderAt();
      return;
    }
    if (virtualMs >= totalMs() - 40) virtualMs = 0;
    virtualPlaying = true;
    setPlayingUI(true);
    setStatus("没有音频：按歌词时钟预览高亮");
    ensureLoop();
    return;
  }

  try {
    if (el.audio.paused) await el.audio.play();
    else el.audio.pause();
  } catch (err) {
    console.error(err);
    setStatus("播放失败：链接可能不允许跨域（CORS），或音频格式不受支持", true);
  }
}

function stepLine(delta) {
  if (!doc.lines.length) return;
  const t = lyricClockMs();
  let idx = findLineIndex(doc.lines, t);
  if (delta > 0) {
    idx = Math.min(doc.lines.length - 1, idx + 1);
  } else {
    if (idx >= 0 && t - doc.lines[idx].start < 600) idx -= 1;
    idx = Math.max(0, idx);
  }
  followScroll = true;
  el.followBtn.hidden = true;
  seekToLyricMs(doc.lines[idx].start);
}

/* ------------------------------------------------------------------ */
/* inputs                                                              */
/* ------------------------------------------------------------------ */

function loadDocument(text, sourceLabel) {
  doc = parseKrc(text);
  renderLyrics();
  renderIssues();
  updateStats();
  updateControls();
  highlightAt(lyricClockMs());
  renderAt();

  if (doc.lines.length) {
    el.trackTitle.textContent = doc.meta.ti || "未命名音轨";
    const kind = doc.format === "krc" ? "KRC 逐字" : "LRC 逐句";
    el.trackSub.textContent = `${doc.meta.ar || "未知歌手"} · ${kind}${
      sourceLabel ? ` · ${sourceLabel}` : ""
    }`;
    setStatus(
      `已载入 ${doc.lines.length} 句 / ${doc.wordCount} 段歌词` +
        (doc.offsetMs ? `（已按 offset ${doc.offsetMs > 0 ? "+" : ""}${doc.offsetMs}ms 校正）` : "")
    );
  } else {
    el.trackTitle.textContent = "未命名音轨";
    el.trackSub.textContent = "等待音频与歌词";
    setStatus(text.trim() ? "没有识别到时间标签，检查是否粘贴了 KRC 正文" : "等待输入", Boolean(text.trim()));
  }
}

function updateStats() {
  el.statLines.textContent = String(doc.lines.length);
  el.statWords.textContent = String(doc.wordCount);
  el.statLength.textContent = doc.lines.length ? formatClock(doc.endMs) : "—";
}

function renderIssues() {
  el.issues.replaceChildren();
  if (!doc.issues.length) {
    el.issues.hidden = true;
    return;
  }
  for (const issue of doc.issues.slice(0, 8)) {
    const li = document.createElement("li");
    li.textContent = `第 ${issue.row} 行：${issue.message}`;
    el.issues.appendChild(li);
  }
  el.issues.hidden = false;
}

function resetClock() {
  virtualPlaying = false;
  virtualMs = 0;
  virtualLastTs = 0;
  setPlayingUI(false);
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function loadAudioUrl(url) {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = "";
  }
  resetClock();
  audioReady = false;

  if (!url) {
    el.audio.removeAttribute("src");
    el.audio.load();
    setStatus("已移除音频，改用歌词时钟预览");
    renderAt();
    updateControls();
    return;
  }

  el.audio.crossOrigin = "anonymous";
  el.audio.src = url;
  el.audio.load();
  setStatus("正在加载音频…");
  renderAt();
}

function loadAudioFile(file) {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  resetClock();
  audioReady = false;
  objectUrl = URL.createObjectURL(file);
  el.audioUrl.value = "";
  el.audio.removeAttribute("crossorigin");
  el.audio.src = objectUrl;
  el.audio.load();
  setStatus(`已载入音频：${file.name}`);
  renderAt();
}

async function loadKrcFile(file) {
  const previous = el.krcNote.textContent;
  el.krcNote.textContent = "读取中…";
  try {
    const { text, encrypted } = await decodeKrcBuffer(await file.arrayBuffer());
    el.krcInput.value = text;
    el.krcNote.textContent = encrypted ? "已解密 .krc" : "已载入";
    loadDocument(text, file.name);
  } catch (err) {
    console.error(err);
    el.krcNote.textContent = previous;
    setStatus(`无法读取 ${file.name}：${err.message}`, true);
  }
}

/* ------------------------------------------------------------------ */
/* wiring                                                              */
/* ------------------------------------------------------------------ */

el.playBtn.addEventListener("click", togglePlay);
el.prevBtn.addEventListener("click", () => stepLine(-1));
el.nextBtn.addEventListener("click", () => stepLine(1));

el.rateSelect.addEventListener("change", () => {
  el.audio.playbackRate = Number(el.rateSelect.value) || 1;
});

el.zoomSelect.addEventListener("change", () => {
  zoomSec = Number(el.zoomSelect.value);
  renderAt();
});

function nudgeOffset(deltaMs) {
  offsetMs = Math.max(-30000, Math.min(30000, offsetMs + deltaMs));
  updateControls();
  renderAt();
  setStatus(`歌词偏移 ${offsetMs >= 0 ? "+" : "−"}${(Math.abs(offsetMs) / 1000).toFixed(1)} 秒`);
}

el.offsetMinus.addEventListener("click", () => nudgeOffset(-100));
el.offsetPlus.addEventListener("click", () => nudgeOffset(100));

el.zenBtn.addEventListener("click", () => {
  document.body.classList.toggle("zen");
  requestAnimationFrame(() => {
    renderAt();
    if (activeLine >= 0) centerOnLine(activeLine, false);
  });
});

el.audioUrl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadAudioUrl(el.audioUrl.value.trim());
});
el.loadUrlBtn.addEventListener("click", () => loadAudioUrl(el.audioUrl.value.trim()));

el.audioFile.addEventListener("change", () => {
  const file = el.audioFile.files?.[0];
  if (file) loadAudioFile(file);
  el.audioFile.value = "";
});

el.krcFile.addEventListener("change", () => {
  const file = el.krcFile.files?.[0];
  if (file) loadKrcFile(file);
  el.krcFile.value = "";
});

let krcDebounce = 0;
el.krcInput.addEventListener("input", () => {
  clearTimeout(krcDebounce);
  krcDebounce = setTimeout(() => loadDocument(el.krcInput.value), 200);
});

el.sampleBtn.addEventListener("click", () => {
  el.krcInput.value = SAMPLE_KRC;
  el.krcNote.textContent = "示例歌词";
  loadDocument(SAMPLE_KRC);
});

el.clearBtn.addEventListener("click", () => {
  el.krcInput.value = "";
  el.krcNote.textContent = "支持 .krc / .lrc / 粘贴";
  loadDocument("");
});

el.demoBtn.addEventListener("click", () => {
  el.krcInput.value = SAMPLE_KRC;
  el.krcNote.textContent = "示例歌词";
  loadDocument(SAMPLE_KRC, "示例音轨");
  loadAudioUrl(DEMO_AUDIO);
  el.demoBtn.textContent = "已载入示例，按播放";

  // The sample lyric starts at 21.4s; skip the intro so the highlight shows at once.
  const jumpToFirstLine = () => {
    const first = doc.lines[0];
    if (first && hasAudio()) seekToAudioMs(Math.max(0, first.start + offsetMs - 1200));
  };
  el.audio.addEventListener("loadedmetadata", jumpToFirstLine, { once: true });
});

el.lyricsViewport.addEventListener(
  "wheel",
  () => {
    if (activeLine < 0) return;
    followScroll = false;
    el.followBtn.hidden = false;
  },
  { passive: true }
);

el.followBtn.addEventListener("click", () => {
  followScroll = true;
  el.followBtn.hidden = true;
  if (activeLine >= 0) centerOnLine(activeLine);
});

el.lyrics.addEventListener("click", (e) => {
  const lineEl = /** @type {HTMLElement} */ (e.target).closest(".line");
  if (!lineEl) return;
  followScroll = true;
  el.followBtn.hidden = true;
  seekToLyricMs(doc.lines[Number(lineEl.dataset.line)].start);
});

/* detail timeline: drag to scrub, hover to inspect, wheel to zoom */
function capturePointer(node, pointerId) {
  try {
    node.setPointerCapture(pointerId);
  } catch {
    /* synthetic or already-released pointer */
  }
}

function msFromEvent(event, canvas) {
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  const { start, end } = viewRange();
  return start + ratio * (end - start);
}

el.timeline.addEventListener("pointerdown", (e) => {
  if (!doc.lines.length && !hasAudio()) return;
  dragging = true;
  frozenRange = viewRange();
  capturePointer(el.timeline, e.pointerId);
  followScroll = true;
  el.followBtn.hidden = true;
  seekToAudioMs(msFromEvent(e, el.timeline));
});

el.timeline.addEventListener("pointermove", (e) => {
  hoverMs = msFromEvent(e, el.timeline);
  const wrapRect = el.timelineTip.parentElement.getBoundingClientRect();
  el.timelineTip.hidden = false;
  el.timelineTip.textContent = formatPrecise(hoverMs);
  el.timelineTip.style.left = `${e.clientX - wrapRect.left}px`;
  if (dragging) {
    followScroll = true;
    el.followBtn.hidden = true;
    seekToAudioMs(hoverMs);
  } else {
    drawTimeline();
  }
});

el.timeline.addEventListener("pointerup", (e) => {
  if (!dragging) return;
  dragging = false;
  seekToAudioMs(msFromEvent(e, el.timeline));
  frozenRange = null;
  renderAt();
});

el.timeline.addEventListener("pointerleave", () => {
  hoverMs = null;
  el.timelineTip.hidden = true;
  if (!dragging) {
    frozenRange = null;
    drawTimeline();
  }
});

el.timeline.addEventListener(
  "wheel",
  (e) => {
    if (!doc.lines.length && !hasAudio()) return;
    e.preventDefault();
    const options = [8, 14, 24, 40, 0];
    const current = options.indexOf(zoomSec);
    const index = Math.min(
      options.length - 1,
      Math.max(0, (current >= 0 ? current : 1) + (e.deltaY > 0 ? 1 : -1))
    );
    zoomSec = options[index];
    el.zoomSelect.value = String(zoomSec);
    renderAt();
  },
  { passive: false }
);

el.overview.addEventListener("pointerdown", (e) => {
  if (!doc.lines.length && !hasAudio()) return;
  capturePointer(el.overview, e.pointerId);
  followScroll = true;
  el.followBtn.hidden = true;
  const rect = el.overview.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  seekToAudioMs(ratio * totalMs());
});

el.overview.addEventListener("pointermove", (e) => {
  if (e.buttons !== 1) return;
  const rect = el.overview.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  seekToAudioMs(ratio * totalMs());
});

/* keyboard */
window.addEventListener("keydown", (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  const typing =
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable);
  if (typing) return;

  if (e.key === " " || e.code === "Space") {
    e.preventDefault();
    togglePlay();
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    if (e.shiftKey) nudgeOffset(100);
    else seekToAudioMs(audioClockMs() + 5000);
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    if (e.shiftKey) nudgeOffset(-100);
    else seekToAudioMs(audioClockMs() - 5000);
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    stepLine(1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    stepLine(-1);
  } else if (e.key === "f" || e.key === "F") {
    el.zenBtn.click();
  }
});

/* audio element */
el.audio.addEventListener("loadedmetadata", () => {
  audioReady = true;
  updateControls();
  renderAt();
  setStatus("音频就绪，按播放");
});

el.audio.addEventListener("play", () => {
  setPlayingUI(true);
  setStatus("播放中");
  ensureLoop();
});

el.audio.addEventListener("pause", () => {
  setPlayingUI(false);
  if (!el.audio.ended) setStatus("已暂停");
  ensureLoop();
});

el.audio.addEventListener("ended", () => {
  setPlayingUI(false);
  virtualPlaying = false;
  setStatus("播放结束");
  renderAt();
});

el.audio.addEventListener("error", () => {
  audioReady = false;
  setStatus("音频加载失败：检查链接能否直接访问、是否允许跨域（CORS）", true);
  updateControls();
  renderAt();
});

el.audio.addEventListener("seeking", renderAt);
el.audio.addEventListener("timeupdate", () => {
  if (!rafId) renderAt();
});

window.addEventListener("resize", () => {
  renderAt();
  if (activeLine >= 0) centerOnLine(activeLine, false);
});

/* drag & drop anywhere */
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types?.includes("Files")) return;
  dragDepth += 1;
  el.dropzone.hidden = false;
});
window.addEventListener("dragover", (e) => {
  if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) el.dropzone.hidden = true;
});
window.addEventListener("drop", (e) => {
  const files = Array.from(e.dataTransfer?.files || []);
  if (!files.length) return;
  e.preventDefault();
  dragDepth = 0;
  el.dropzone.hidden = true;

  for (const file of files) {
    const name = file.name.toLowerCase();
    if (name.endsWith(".krc") || name.endsWith(".lrc") || name.endsWith(".txt")) {
      loadKrcFile(file);
    } else if (file.type.startsWith("audio/") || file.type.startsWith("video/")) {
      loadAudioFile(file);
    }
  }
});

/* boot */
loadDocument("");
updateControls();
zoomSec = Number(el.zoomSelect.value);
renderAt();

if (document.fonts?.ready) {
  document.fonts.ready.then(() => renderAt());
}
