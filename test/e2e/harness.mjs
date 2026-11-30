/**
 * Shared harness for the browser checks.
 *
 * These specs drive a real Chromium against the dev server, so they need
 * `puppeteer-core` plus a local Chrome binary. They skip (exit 0) when either
 * is missing, which keeps `npm test` green on machines without a browser.
 *
 *   npm start                # in one terminal
 *   npm run test:e2e         # in another
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BASE_URL = process.env.WORDLIGHT_URL || "http://127.0.0.1:4173/";
export const TMP = mkdtempSync(join(tmpdir(), "wordlight-e2e-"));

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/usr/local/bin/google-chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

export async function launch() {
  let puppeteer;
  try {
    puppeteer = await import("puppeteer-core");
  } catch {
    console.log("SKIP: puppeteer-core is not installed (npm i -D puppeteer-core)");
    process.exit(0);
  }

  const { existsSync } = await import("node:fs");
  const executablePath = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!executablePath) {
    console.log("SKIP: no Chrome binary found; set CHROME_PATH");
    process.exit(0);
  }

  const browser = await puppeteer.default.launch({
    executablePath,
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--autoplay-policy=no-user-gesture-required",
    ],
    defaultViewport: { width: 1400, height: 1000 },
  });

  const page = await browser.newPage();
  const errors = [];
  const warnings = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (text.includes("Failed to load resource")) return;
    /* the app logs handled failures (corrupt .krc, blocked audio) to the console */
    warnings.push(text);
  });

  try {
    await page.goto(BASE_URL, { waitUntil: "networkidle2" });
  } catch (err) {
    console.log(`SKIP: cannot reach ${BASE_URL} (${err.message}); run npm start first`);
    await browser.close();
    process.exit(0);
  }

  return { browser, page, errors, warnings };
}

export function reporter() {
  const results = [];
  return {
    check(name, pass, detail = "") {
      results.push({ name, pass });
      console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${detail}` : ""}`);
    },
    finish(errors = []) {
      for (const err of errors) console.log(`BROWSER ${err}`);
      const failed = results.filter((r) => !r.pass).length;
      console.log(`\n${results.length - failed}/${results.length} checks passed`);
      return failed === 0 && errors.length === 0;
    },
  };
}
