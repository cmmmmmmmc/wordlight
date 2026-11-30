/**
 * Loading lyrics by file: encrypted .krc, plaintext .krc, drag and drop,
 * LRC fallback, and a corrupt file surfacing a readable error.
 */
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { join } from "node:path";
import { launch, reporter, TMP } from "./harness.mjs";

const KEY = [0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69];

const { browser, page, errors } = await launch();
const { check, finish } = reporter();

const plaintext = `[id:$00000000]
[ar:Test]
[ti:Encrypted KRC]
[offset:200]
[1000,2000]<0,900,0>alpha <900,1100,0>beta
[4000,2500]<0,1200,0>gamma <1200,1300,0>delta`;

const payload = deflateSync(Buffer.from(plaintext, "utf8"));
for (let i = 0; i < payload.length; i++) payload[i] ^= KEY[i % KEY.length];
const encryptedPath = join(TMP, "enc.krc");
writeFileSync(encryptedPath, Buffer.concat([Buffer.from("krc1", "latin1"), payload]));

await (await page.$("#krcFile")).uploadFile(encryptedPath);
await new Promise((r) => setTimeout(r, 700));

const enc = await page.evaluate(() => ({
  note: document.getElementById("krcNote").textContent,
  lines: document.getElementById("statLines").textContent,
  words: document.getElementById("statWords").textContent,
  title: document.getElementById("trackTitle").textContent,
  sub: document.getElementById("trackSub").textContent,
  text: [...document.querySelectorAll(".word")].map((w) => w.textContent).join("|"),
  textarea: document.getElementById("krcInput").value.slice(0, 4),
}));
check("encrypted .krc decoded", enc.note === "已解密 .krc", enc.note);
check("metadata read from the encrypted file", enc.title === "Encrypted KRC", enc.sub);
check("timed lines and words parsed", enc.lines === "2" && enc.words === "4", `${enc.lines}/${enc.words}`);
check("word text preserved", enc.text === "alpha |beta|gamma |delta", enc.text);
check("decrypted text lands in the textarea", enc.textarea === "[id:", JSON.stringify(enc.textarea));

/* drag a plain .krc onto the window */
const dropped = await page.evaluate(async (text) => {
  const file = new File([text], "dropped.krc", { type: "text/plain" });
  const dt = new DataTransfer();
  dt.items.add(file);
  window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true }));
  const zoneShown = !document.getElementById("dropzone").hidden;
  window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 700));
  return {
    zoneShown,
    zoneHidden: document.getElementById("dropzone").hidden,
    title: document.getElementById("trackTitle").textContent,
    lines: document.getElementById("statLines").textContent,
  };
}, "[ti:Dropped]\n[100,500]<0,250,0>drop <250,250,0>works");
check("dropzone appears on dragenter", dropped.zoneShown);
check("dropzone hides after drop", dropped.zoneHidden);
check("dropped .krc loads", dropped.title === "Dropped" && dropped.lines === "1", JSON.stringify(dropped));

/* LRC fallback */
await page.evaluate(() => {
  const ta = document.getElementById("krcInput");
  ta.value = "[00:02.00]line one\n[00:06.50]line two";
  ta.dispatchEvent(new Event("input", { bubbles: true }));
});
await new Promise((r) => setTimeout(r, 500));
const lrc = await page.evaluate(() => ({
  lines: document.querySelectorAll(".line").length,
  words: document.querySelectorAll(".word").length,
  sub: document.getElementById("trackSub").textContent,
}));
check("LRC parsed as line-level text", lrc.lines === 2 && lrc.words === 2, JSON.stringify(lrc));
check("format is labelled LRC", lrc.sub.includes("LRC"), lrc.sub);

/* text with no timing tags should report issues, not throw */
const bad = await page.evaluate(async () => {
  const ta = document.getElementById("krcInput");
  ta.value = "not a lyric\n[oops]";
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 500));
  return {
    issues: document.querySelectorAll("#issues li").length,
    shown: !document.getElementById("issues").hidden,
    lines: document.getElementById("statLines").textContent,
  };
});
check("bad text lists issues", bad.issues > 0 && bad.shown && bad.lines === "0", JSON.stringify(bad));

/* corrupt encrypted file surfaces an error */
const brokenPath = join(TMP, "broken.krc");
writeFileSync(brokenPath, Buffer.from("krc1garbagegarbage", "latin1"));
await (await page.$("#krcFile")).uploadFile(brokenPath);
await new Promise((r) => setTimeout(r, 700));
const broken = await page.evaluate(() => ({
  status: document.getElementById("status").textContent,
  warn: document.getElementById("status").classList.contains("is-warn"),
}));
check("corrupt .krc shows a clear error", broken.warn && broken.status.includes("无法读取"), broken.status);

const ok = finish(errors);
await browser.close();
process.exit(ok ? 0 : 1);
