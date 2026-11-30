/**
 * Audio playback synchronisation and the zoomable timeline:
 * seeking, dragging inside the zoom window, wheel zoom, auto-scroll,
 * and the lyric offset control.
 */
import { launch, reporter } from "./harness.mjs";

const { browser, page, errors } = await launch();
const { check, finish } = reporter();

await page.click("#demoBtn");
await new Promise((r) => setTimeout(r, 2000));

const loaded = await page.evaluate(() => {
  const a = document.getElementById("audio");
  return {
    duration: a.duration,
    readyState: a.readyState,
    status: document.getElementById("status").textContent,
    title: document.getElementById("trackTitle").textContent,
    total: document.getElementById("clockTotal").textContent,
    time: a.currentTime,
  };
});
check("demo audio loads", loaded.readyState >= 1 && loaded.duration > 50, JSON.stringify({ d: loaded.duration, rs: loaded.readyState }));
check("metadata title used", loaded.title === "Venimos a perder", loaded.title);
check("demo skips into the first line", loaded.time > 19 && loaded.time < 22, `${loaded.time.toFixed(2)}s`);

await page.click("#playBtn");
await new Promise((r) => setTimeout(r, 1400));
const playing = await page.evaluate(() => {
  const a = document.getElementById("audio");
  return {
    paused: a.paused,
    time: a.currentTime,
    active: document.querySelector(".line.is-active")?.dataset.line ?? null,
    current: document.querySelector(".word.is-current")?.textContent ?? null,
  };
});
check("audio plays", playing.paused === false, `${playing.time.toFixed(2)}s`);
check("highlight follows playback", playing.active === "0", JSON.stringify(playing.current));

await page.keyboard.press("Space");
await new Promise((r) => setTimeout(r, 300));
check("space pauses", await page.evaluate(() => document.getElementById("audio").paused));

/* drag inside the zoomed detail timeline */
const drag = await page.evaluate(async () => {
  const tl = document.getElementById("timeline");
  const a = document.getElementById("audio");
  tl.scrollIntoView({ block: "center" });
  const rect = tl.getBoundingClientRect();
  const y = rect.top + rect.height / 2;
  const x0 = rect.left + rect.width * 0.3;
  const x1 = rect.left + rect.width * 0.72;
  const send = (type, x) =>
    tl.dispatchEvent(
      new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, pointerId: 3, buttons: 1 })
    );
  send("pointerdown", x0);
  for (let i = 1; i <= 6; i++) {
    send("pointermove", x0 + ((x1 - x0) * i) / 6);
    await new Promise((r) => setTimeout(r, 30));
  }
  send("pointerup", x1);
  return { time: a.currentTime };
});
check("dragging the zoom timeline seeks", drag.time > 18 && drag.time < 30, `${drag.time.toFixed(2)}s`);

/* whole-song zoom */
const wide = await page.evaluate(async () => {
  const sel = document.getElementById("zoomSelect");
  sel.value = "0";
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 200));
  const tl = document.getElementById("timeline");
  const rect = tl.getBoundingClientRect();
  const a = document.getElementById("audio");
  const x = rect.left + rect.width * 0.5;
  const opts = { clientX: x, clientY: rect.top + 20, bubbles: true, pointerId: 4 };
  tl.dispatchEvent(new PointerEvent("pointerdown", opts));
  tl.dispatchEvent(new PointerEvent("pointerup", opts));
  return { time: a.currentTime, duration: a.duration };
});
check(
  "whole-song view seeks near the midpoint",
  Math.abs(wide.time - wide.duration / 2) < 3,
  `${wide.time.toFixed(2)}s of ${wide.duration.toFixed(1)}s`
);

/* wheel zoom */
const wheel = await page.evaluate(async () => {
  const tl = document.getElementById("timeline");
  const rect = tl.getBoundingClientRect();
  tl.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: -120,
      clientX: rect.left + 100,
      clientY: rect.top + 20,
      bubbles: true,
      cancelable: true,
    })
  );
  await new Promise((r) => setTimeout(r, 150));
  return document.getElementById("zoomSelect").value;
});
check("wheel zooms the timeline", wheel !== "0", `zoom=${wheel}`);

/* highlight advances and the lyrics pane scrolls with it */
const advance = await page.evaluate(async () => {
  const a = document.getElementById("audio");
  a.currentTime = 31.4;
  await a.play().catch(() => {});
  await new Promise((r) => setTimeout(r, 1500));
  a.pause();
  return {
    active: document.querySelector(".line.is-active")?.dataset.line ?? null,
    current: document.querySelector(".word.is-current")?.textContent ?? null,
    scrollTop: document.getElementById("lyricsViewport").scrollTop,
  };
});
check("highlight moves to line 2 during playback", advance.active === "1", JSON.stringify(advance.current));
check("lyrics pane auto-scrolls", advance.scrollTop > 0, `scrollTop=${advance.scrollTop}`);

/* next / previous line from inside the first line */
await page.evaluate(() => {
  const a = document.getElementById("audio");
  a.currentTime = 24;
  a.dispatchEvent(new Event("seeked"));
});
await new Promise((r) => setTimeout(r, 300));
const startLine = await page.evaluate(
  () => document.querySelector(".line.is-active")?.dataset.line ?? null
);
check("seeking inside a line activates it", startLine === "0", `active=${startLine}`);

await page.click("#nextBtn");
await new Promise((r) => setTimeout(r, 300));
const nextLine = await page.evaluate(() => ({
  active: document.querySelector(".line.is-active")?.dataset.line ?? null,
  clock: document.getElementById("clockNow").textContent,
}));
check("next line jumps forward", nextLine.active === "1", JSON.stringify(nextLine));

await page.click("#prevBtn");
await new Promise((r) => setTimeout(r, 300));
const prevLine = await page.evaluate(
  () => document.querySelector(".line.is-active")?.dataset.line ?? null
);
check("previous line jumps back", prevLine === "0", `active=${prevLine}`);

/* before the first lyric, "next" lands on line 1 rather than skipping it */
await page.evaluate(() => {
  const a = document.getElementById("audio");
  a.currentTime = 5;
  a.dispatchEvent(new Event("seeked"));
});
await new Promise((r) => setTimeout(r, 250));
await page.click("#nextBtn");
await new Promise((r) => setTimeout(r, 300));
const fromIntro = await page.evaluate(() => ({
  active: document.querySelector(".line.is-active")?.dataset.line ?? null,
  clock: document.getElementById("clockNow").textContent,
}));
check("next from the intro lands on the first line", fromIntro.active === "0", JSON.stringify(fromIntro));

/* offset changes the current word at a fixed position, then returns to zero */
const offset = await page.evaluate(async () => {
  const a = document.getElementById("audio");
  a.pause();
  a.currentTime = 21.7;
  a.dispatchEvent(new Event("seeked"));
  await new Promise((r) => setTimeout(r, 250));
  const before = document.querySelector(".word.is-current")?.textContent ?? null;

  const minus = document.getElementById("offsetMinus");
  for (let i = 0; i < 10; i++) minus.click();
  await new Promise((r) => setTimeout(r, 250));
  const after = document.querySelector(".word.is-current")?.textContent ?? null;
  const label = document.getElementById("offsetValue").textContent;

  const plus = document.getElementById("offsetPlus");
  for (let i = 0; i < 10; i++) plus.click();
  await new Promise((r) => setTimeout(r, 200));
  return { before, after, label, reset: document.getElementById("offsetValue").textContent };
});
check("offset shifts the active word", offset.before !== offset.after, `${offset.before} -> ${offset.after} (${offset.label})`);
check("offset returns to zero", offset.reset === "+0.0s", offset.reset);

/* focus mode */
await page.click("#zenBtn");
await new Promise((r) => setTimeout(r, 350));
const zen = await page.evaluate(() => ({
  zen: document.body.classList.contains("zen"),
  panel: getComputedStyle(document.querySelector(".panel")).display,
}));
check("focus mode hides the panel", zen.zen && zen.panel === "none", JSON.stringify(zen));
await page.click("#zenBtn");
await new Promise((r) => setTimeout(r, 250));

const ok = finish(errors);
await browser.close();
process.exit(ok ? 0 : 1);
