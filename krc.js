/**
 * KRC (KuGou lyric) parsing and file decoding.
 *
 * A KRC line looks like:
 *   [21440,9600]<0,720,0>Venimos <720,240,0>a <960,800,0>perder
 * where the line header is [startMs, durationMs] and every word carries
 * <offsetMsFromLineStart, durationMs, reservedFlag>.
 *
 * Plain LRC lines ([mm:ss.xx]text) are accepted too, as line-level timing.
 */

const KRC_LINE_RE = /^\[\s*(\d+)\s*,\s*(\d+)\s*\]([\s\S]*)$/;
const LRC_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const META_RE = /^\[([^[\]:][^[\]]*?)\s*:\s*([\s\S]*)\]$/;
const DEFAULT_LINE_MS = 4000;

/** Fresh regex per call: a shared /g/ regex leaks lastIndex between uses. */
const wordTagRe = () => /<(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)>/g;

/** KuGou's 16-byte XOR key for encrypted .krc files. */
export const KRC_XOR_KEY = new Uint8Array([
  0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47,
  0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69,
]);

/**
 * @typedef {Object} KrcWord
 * @property {string} text
 * @property {number} offset   ms from line start
 * @property {number} duration ms
 * @property {number} start    absolute ms
 * @property {number} end      absolute ms
 *
 * @typedef {Object} KrcLine
 * @property {number} start
 * @property {number} end
 * @property {number} duration
 * @property {string} text
 * @property {KrcWord[]} words
 */

/**
 * Parse KRC (or LRC) lyric text.
 * @param {string} raw
 * @returns {{
 *   meta: Record<string, string>,
 *   lines: KrcLine[],
 *   issues: {row: number, text: string, message: string}[],
 *   offsetMs: number,
 *   startMs: number,
 *   endMs: number,
 *   wordCount: number,
 *   format: "krc" | "lrc" | "empty",
 * }}
 */
export function parseKrc(raw) {
  const source = String(raw ?? "").replace(/^\uFEFF/, "");
  const meta = {};
  const lines = [];
  const issues = [];

  const rows = source.split(/\r?\n/);
  for (let row = 0; row < rows.length; row++) {
    const trimmed = rows[row].trim();
    if (!trimmed) continue;

    const krc = trimmed.match(KRC_LINE_RE);
    if (krc) {
      const line = buildKrcLine(Number(krc[1]), Number(krc[2]), krc[3]);
      if (!line) {
        issues.push({ row: row + 1, text: trimmed, message: "这一行没有歌词文本" });
      } else {
        lines.push(line);
      }
      continue;
    }

    const lrc = readLrcRow(trimmed);
    if (lrc) {
      for (const start of lrc.starts) {
        lines.push(makeLineFromText(start, DEFAULT_LINE_MS, lrc.text));
      }
      continue;
    }

    const info = trimmed.match(META_RE);
    if (info && info[1].trim()) {
      meta[info[1].trim().toLowerCase()] = info[2].trim();
    } else if (/^\[\d/.test(trimmed)) {
      issues.push({ row: row + 1, text: trimmed, message: "时间标签格式不对，应为 [开始毫秒,时长毫秒]" });
    } else {
      issues.push({ row: row + 1, text: trimmed, message: "这一行没有时间标签，无法同步" });
    }
  }

  const format = lines.length ? (hasWordTags(source) ? "krc" : "lrc") : "empty";

  /* LRC lines are spaced out by their neighbours. */
  if (format === "lrc") {
    lines.sort((a, b) => a.start - b.start);
    for (let i = 0; i < lines.length; i++) {
      const next = lines[i + 1];
      const span = next ? Math.max(300, next.start - lines[i].start) : DEFAULT_LINE_MS;
      lines[i] = makeLineFromText(lines[i].start, span, lines[i].text);
    }
  }

  const offsetMs = toInt(meta.offset, 0);
  if (offsetMs !== 0 && lines.length) {
    const minStart = Math.min(...lines.map((line) => line.start));
    const shift = offsetMs + Math.max(0, -minStart - offsetMs);
    for (const line of lines) {
      line.start += shift;
      line.end += shift;
      for (const word of line.words) {
        word.start += shift;
        word.end += shift;
      }
    }
  }

  lines.sort((a, b) => a.start - b.start);

  const wordCount = lines.reduce((sum, line) => sum + line.words.length, 0);
  const startMs = lines.length ? lines[0].start : 0;
  const endMs = lines.reduce((max, line) => Math.max(max, line.end), 0);

  return { meta, lines, issues, offsetMs, startMs, endMs, wordCount, format };
}

function hasWordTags(source) {
  return wordTagRe().test(source);
}

function buildKrcLine(lineStart, lineDuration, body) {
  const words = splitWords(body);
  if (!words.length) return null;

  const built = words.map((word) => ({
    text: word.text,
    offset: word.offset,
    duration: word.duration,
    start: lineStart + word.offset,
    end: lineStart + word.offset + word.duration,
  }));

  const last = built[built.length - 1];
  const naturalEnd = Math.max(lineStart + Math.max(0, lineDuration), last.end);
  if (lineDuration <= 0) lineDuration = naturalEnd - lineStart;

  return {
    start: lineStart,
    end: Math.max(naturalEnd, lineStart + lineDuration),
    duration: Math.max(naturalEnd, lineStart + lineDuration) - lineStart,
    text: built.map((word) => word.text).join(""),
    words: built,
  };
}

function makeLineFromText(start, duration, text) {
  const clean = cleanText(text);
  const safeDuration = Math.max(0, duration);
  return {
    start,
    end: start + safeDuration,
    duration: safeDuration,
    text: clean,
    words: [{ text: clean, offset: 0, duration: safeDuration, start, end: start + safeDuration }],
  };
}

function readLrcRow(row) {
  LRC_TAG_RE.lastIndex = 0;
  const starts = [];
  let match;
  let textStart = 0;
  while ((match = LRC_TAG_RE.exec(row)) !== null) {
    if (match.index > textStart && row.slice(textStart, match.index).trim()) break;
    const minutes = Number(match[1]);
    const seconds = Number(match[2]);
    const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
    starts.push(Math.round((minutes * 60 + seconds + fraction) * 1000));
    textStart = match.index + match[0].length;
  }
  if (!starts.length) return null;
  return { starts, text: row.slice(textStart) };
}

function splitWords(body) {
  const tags = [...body.matchAll(wordTagRe())];
  const out = [];

  if (!tags.length) {
    const text = cleanText(body);
    return text.trim() ? [{ offset: 0, duration: 0, text }] : [];
  }

  tags.forEach((tag, index) => {
    const textStart = tag.index + tag[0].length;
    const textEnd = index + 1 < tags.length ? tags[index + 1].index : body.length;
    const text = cleanText(body.slice(textStart, textEnd));
    if (!text.trim()) return;
    out.push({
      offset: Math.max(0, toInt(tag[1], 0)),
      duration: Math.max(0, toInt(tag[2], 0)),
      text,
    });
  });
  return out;
}

function cleanText(text) {
  return text.replace(/[\r\n\t]+/g, " ");
}

function toInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? "").trim(), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Index of the last line whose start is <= tMs, or -1. */
export function findLineIndex(lines, tMs) {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= tMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** m:ss */
export function formatClock(ms) {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSec = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** m:ss.d */
export function formatPrecise(ms) {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const minutes = Math.floor(safe / 60000);
  const seconds = (safe % 60000) / 1000;
  return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}

/**
 * Read a .krc file. Handles plaintext lyrics and KuGou's encrypted container
 * (magic "krc1", XOR with KRC_XOR_KEY, zlib payload).
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {Promise<{ text: string, encrypted: boolean }>}
 */
export async function decodeKrcBuffer(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 4));

  if (!head.startsWith("krc")) {
    return { text: new TextDecoder("utf-8").decode(bytes), encrypted: false };
  }

  const bodies = [bytes.subarray(4)];
  if (bytes.length > 12) bodies.push(bytes.subarray(8));

  for (const body of bodies) {
    const plain = xorKey(body);
    for (const format of ["deflate", "deflate-raw"]) {
      try {
        const text = await inflate(plain, format);
        if (looksLikeLyrics(text)) return { text, encrypted: true };
      } catch {
        /* try the next candidate */
      }
    }
  }

  throw new Error("无法解密这个 .krc 文件，请改用明文歌词");
}

function xorKey(bytes) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = bytes[i] ^ KRC_XOR_KEY[i % KRC_XOR_KEY.length];
  }
  return out;
}

async function inflate(bytes, format) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  const buffer = await new Response(stream).arrayBuffer();
  return new TextDecoder("utf-8").decode(buffer);
}

function looksLikeLyrics(text) {
  return /\[\d+\s*,\s*\d+\]/.test(text) || /\[(id|ti|ar|by|offset|language)\s*:/i.test(text);
}
