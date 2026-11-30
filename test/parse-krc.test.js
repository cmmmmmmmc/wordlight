import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";

import { parseKrc, findLineIndex, formatClock, KRC_XOR_KEY } from "../krc.js";

test("parses line and word timings from the prompt example", () => {
  const raw =
    "[21440,9600]<0,720,0>Venimos <720,240,0>a <960,800,0>perder, <4640,320,0>de <4960,320,0>eso <5280,480,0>estoy <5760,3840,0>seguro";
  const { lines, format } = parseKrc(raw);

  assert.equal(format, "krc");
  assert.equal(lines.length, 1);
  assert.equal(lines[0].start, 21440);
  assert.equal(lines[0].duration, 9600);
  assert.equal(lines[0].end, 31040);
  assert.equal(lines[0].words.length, 7);
  assert.equal(lines[0].words[0].text, "Venimos ");
  assert.equal(lines[0].words[0].start, 21440);
  assert.equal(lines[0].words[0].end, 22160);
  assert.equal(lines[0].words[6].text, "seguro");
  assert.equal(lines[0].words[6].start, 21440 + 5760);
  assert.equal(lines[0].words[6].end, 21440 + 5760 + 3840);
});

test("keeps metadata tags and skips them from lines", () => {
  const raw = `[ar:Demo]
[ti:Song]
[1000,2000]<0,1000,0>Hello <1000,1000,0>world`;
  const { meta, lines } = parseKrc(raw);

  assert.equal(meta.ar, "Demo");
  assert.equal(meta.ti, "Song");
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, "Hello world");
});

test("applies the offset tag to every timestamp", () => {
  const { lines } = parseKrc(`[offset:500]\n[1000,1000]<0,1000,0>hi`);
  assert.equal(lines[0].start, 1500);
  assert.equal(lines[0].words[0].start, 1500);
});

test("negative offset shifts toward zero without going below", () => {
  const { lines } = parseKrc(`[offset:-3000]\n[1000,500]<0,500,0>hi`);
  assert.ok(lines[0].start >= 0);
  assert.equal(lines[0].start, 0);
});

test("falls back to LRC line timing", () => {
  const raw = `[00:01.50]first line
[00:05.00]second line`;
  const { lines, format, wordCount } = parseKrc(raw);

  assert.equal(format, "lrc");
  assert.equal(lines.length, 2);
  assert.equal(lines[0].start, 1500);
  assert.ok(lines[0].duration > 0);
  assert.equal(lines[1].start, 5000);
  assert.equal(wordCount, 2);
});

test("handles repeated LRC timestamps on one row", () => {
  const { lines } = parseKrc(`[00:10.00][00:20.00]same words`);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, "same words");
  assert.equal(lines[1].start, 20000);
});

test("reports issue lines instead of crashing", () => {
  const { lines, issues } = parseKrc("this is not krc\n[1000,500]");
  assert.equal(lines.length, 0);
  assert.equal(issues.length, 2);
});

test("sorts out-of-order lines", () => {
  const { lines } = parseKrc(`[5000,1000]<0,1000,0>later
[1000,1000]<0,1000,0>earlier`);
  assert.deepEqual(
    lines.map((line) => line.text),
    ["earlier", "later"]
  );
});

test("derives a duration when the line header says zero", () => {
  const { lines } = parseKrc(`[1000,0]<0,400,0>a <400,600,0>b`);
  assert.equal(lines[0].end, 2000);
});

test("empty input is reported as empty", () => {
  const doc = parseKrc("");
  assert.equal(doc.format, "empty");
  assert.equal(doc.lines.length, 0);
  assert.equal(doc.endMs, 0);
});

test("findLineIndex picks the containing line", () => {
  const { lines } = parseKrc(
    `[1000,1000]<0,1000,0>a\n[3000,1000]<0,1000,0>b\n[5000,1000]<0,1000,0>c`
  );
  assert.equal(findLineIndex(lines, 0), -1);
  assert.equal(findLineIndex(lines, 1000), 0);
  assert.equal(findLineIndex(lines, 2500), 0);
  assert.equal(findLineIndex(lines, 3400), 1);
  assert.equal(findLineIndex(lines, 9000), 2);
});

test("formatClock renders m:ss", () => {
  assert.equal(formatClock(0), "0:00");
  assert.equal(formatClock(61_400), "1:01");
  assert.equal(formatClock(Number.NaN), "0:00");
});

test("decodes the encrypted krc container", async () => {
  const { decodeKrcBuffer } = await import("../krc.js");
  const plaintext = "[1000,2000]<0,1000,0>hi <1000,1000,0>there";
  const payload = deflateSync(Buffer.from(plaintext, "utf8"));
  for (let i = 0; i < payload.length; i++) {
    payload[i] ^= KRC_XOR_KEY[i % KRC_XOR_KEY.length];
  }

  const file = new Uint8Array(
    Buffer.concat([Buffer.from("krc1", "latin1"), payload])
  );
  const { text, encrypted } = await decodeKrcBuffer(file);

  assert.equal(encrypted, true);
  assert.equal(text, plaintext);
});

test("decodes a krc container with the 4-byte gap after the magic", async () => {
  const { decodeKrcBuffer } = await import("../krc.js");
  const plaintext = "[500,900]<0,900,0>gap variant";
  const payload = deflateSync(Buffer.from(plaintext, "utf8"));
  for (let i = 0; i < payload.length; i++) {
    payload[i] ^= KRC_XOR_KEY[i % KRC_XOR_KEY.length];
  }

  const file = new Uint8Array(
    Buffer.concat([Buffer.from("krc1", "latin1"), Buffer.alloc(4), payload])
  );
  const { text, encrypted } = await decodeKrcBuffer(file);

  assert.equal(encrypted, true);
  assert.equal(text, plaintext);
});

test("passes plaintext files through untouched", async () => {
  const { decodeKrcBuffer } = await import("../krc.js");
  const plaintext = "[1000,500]<0,500,0>plain";
  const { text, encrypted } = await decodeKrcBuffer(
    new TextEncoder().encode(plaintext)
  );
  assert.equal(encrypted, false);
  assert.equal(text, plaintext);
});
