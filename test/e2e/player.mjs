/**
 * Core player behaviour: parsing the lyric from the README example,
 * word-level highlighting at a given playback position, the interlude gap,
 * and the lyric-only preview clock.
 */
import { launch, reporter } from "./harness.mjs";

const { browser, page, errors } = await launch();
const { check, finish } = reporter();

const LYRIC =
  "[21440,9600]<0,720,0>Venimos <720,240,0>a <960,800,0>perder, <4640,320,0>de <4960,320,0>eso <5280,480,0>estoy <5760,3840,0>seguro";

/** Jump the lyric clock by clicking the whole-song overview strip. */
async function seekTo(ms, total) {
  await page.evaluate(
    ({ ms, total }) => {
      const ov = document.getElementById("overview");
      const rect = ov.getBoundingClientRect();
      const x = rect.left + (ms / total) * rect.width;
      ov.dispatchEvent(
        new PointerEvent("pointerdown", {
          clientX: x,
          clientY: rect.top + 5,
          bubbles: true,
          pointerId: 1,
        })
      );
    },
    { ms, total }
  );
  await new Promise((r) => setTimeout(r, 260));
}

const initial = await page.evaluate(() => ({
  playDisabled: document.getElementById("playBtn").disabled,
  ink: (() => {
    const c = document.getElementById("timeline");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  })(),
}));
check("play is disabled before lyrics", initial.playDisabled === true);
check("timeline renders before input", initial.ink > 1000, `${initial.ink}px`);

await page.click("#krcInput");
await page.type("#krcInput", LYRIC, { delay: 0 });
await new Promise((r) => setTimeout(r, 600));

const parsed = await page.evaluate(() => ({
  lineCount: document.querySelectorAll(".line").length,
  wordCount: document.querySelectorAll(".word").length,
  text: [...document.querySelectorAll(".word")].map((w) => w.textContent).join(""),
  length: document.getElementById("statLength").textContent,
  playDisabled: document.getElementById("playBtn").disabled,
}));
check("one line parsed", parsed.lineCount === 1, `lines=${parsed.lineCount}`);
check("seven words parsed", parsed.wordCount === 7, `words=${parsed.wordCount}`);
check(
  "lyric text preserved",
  parsed.text === "Venimos a perder, de eso estoy seguro",
  JSON.stringify(parsed.text)
);
check("line length shown as 0:31", parsed.length === "0:31", parsed.length);
check("play enabled once lyrics exist", parsed.playDisabled === false);

/* 21.5s -> first word */
await seekTo(21500, 31040);
const atStart = await page.evaluate(() => ({
  active: document.querySelector(".line.is-active")?.dataset.line ?? null,
  current: document.querySelector(".word.is-current")?.textContent ?? "",
  clock: document.getElementById("clockNow").textContent,
}));
check("line active at 21.5s", atStart.active === "0", atStart.clock);
check("first word highlighted at 21.5s", atStart.current === "Venimos ", JSON.stringify(atStart.current));

/* 22.45s -> third word, two already sung, sweep progress present */
await seekTo(22450, 31040);
const mid = await page.evaluate(() => ({
  current: document.querySelector(".word.is-current")?.textContent ?? "",
  sung: [...document.querySelectorAll(".word.is-sung")].map((w) => w.textContent),
  progress: document.querySelector(".word.is-current")?.style.getPropertyValue("--word-progress") ?? "",
  clock: document.getElementById("clockNow").textContent,
}));
check("third word current at 22.45s", mid.current.trim() === "perder,", `${mid.clock} ${JSON.stringify(mid.current)}`);
check("earlier words marked sung", mid.sung.length === 2, JSON.stringify(mid.sung));
check("karaoke sweep progress is set", /%$/.test(mid.progress), mid.progress);

/* 26.02s falls in the instrumental gap between "perder," and "de" */
await seekTo(26020, 31040);
const gap = await page.evaluate(() => ({
  current: document.querySelector(".word.is-current")?.textContent ?? null,
  clock: document.getElementById("clockNow").textContent,
}));
check("no word highlighted during the gap", gap.current === null, `${gap.clock} -> ${gap.current}`);

/* last word: 27.2s..31.04s */
await seekTo(28000, 31040);
const last = await page.evaluate(
  () => document.querySelector(".word.is-current")?.textContent ?? ""
);
check("last word current at 28s", last === "seguro", JSON.stringify(last));

/* lyric-only preview clock with no audio element source */
await page.evaluate(() => {
  const a = document.getElementById("audio");
  a.removeAttribute("src");
  a.load();
  const ov = document.getElementById("overview");
  const rect = ov.getBoundingClientRect();
  ov.dispatchEvent(
    new PointerEvent("pointerdown", {
      clientX: rect.left + 2,
      clientY: rect.top + 5,
      bubbles: true,
      pointerId: 1,
    })
  );
});
await page.click("#playBtn");
await new Promise((r) => setTimeout(r, 1200));
const virtual = await page.evaluate(() => ({
  clock: document.getElementById("clockNow").textContent,
  status: document.getElementById("status").textContent,
}));
check("lyric clock advances without audio", virtual.clock !== "0:00.0", virtual.clock);
check("status explains audio-less preview", virtual.status.includes("没有音频"), virtual.status);

/* clicking a lyric line seeks to it */
await page.evaluate(() => document.querySelectorAll(".line")[0].click());
await new Promise((r) => setTimeout(r, 300));
const jumped = await page.evaluate(() => ({
  active: document.querySelector(".line.is-active")?.dataset.line ?? null,
  clock: document.getElementById("clockNow").textContent,
}));
check("clicking a line seeks to its start", jumped.active === "0", jumped.clock);

const ok = finish(errors);
await browser.close();
process.exit(ok ? 0 : 1);
