// A course's built page in a real browser, with the stand-in for the artifact runtime behind it.
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fakeRuntime } from "./runtime.mjs";

/**
 * Serves the one file of a build. The page is served, not opened as a file: on file:// Chromium now and then drops what a page has just put in
 * localStorage when it is reloaded or left (for good, however long one waits), and nearly every part puts saved work there. The test then waits
 * in vain for that work, which looks like slowness.
 */
export async function servePage(dist) {
  const files = readdirSync(dist);
  if (files.length !== 1 || files[0] !== "index.html") throw new Error("build is not one HTML file: " + files);
  const html = readFileSync(join(dist, "index.html"));
  const server = createServer((req, res) => (req.url === "/index.html" ? res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html) : res.writeHead(404).end()));
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  return { url: `http://127.0.0.1:${server.address().port}/index.html`, close: () => server.close() };
}

/** The machine's Playwright, or the project's when it has one: whichever is found from the project's own folder. */
const chromiumOf = () => createRequire(join(process.cwd(), "package.json"))("playwright").chromium;

/**
 * Starts the browser. `open(mode, options)` gives a page of its own (or, with `share`, a second tab), and `errors` collects whatever any page
 * throws or logs as an error. `answers`: what the professor says, `usual` and `long`, and with `quiz` what is sent back when a review quiz
 * is asked for (JSON text). `drafts`: what the mode "hot" brings from the version before.
 */
export async function launch({ url, answers = { usual: "That is a good question.", long: "A long answer. ".repeat(120) }, drafts = {} }) {
  const browser = await chromiumOf().launch();
  const errors = [];
  // A failure on a page that also threw an error is no mere slowness: say so, and `runParts` will not try the part again.
  process.on("uncaughtExceptionMonitor", () => errors.length && console.error("page errors before the failure: " + errors.join("; ")));
  const open = async (mode, { viewport = { width: 1200, height: 900 }, hash = "", dark = false, seed = null, store = null, touch = false, cfg = null, share = null, hot = null, init = null } = {}) => {
    if (share) {
      // A second tab of the same browser: the same storage, its own page.
      const tab = await share.context().newPage();
      tab.on("pageerror", (e) => errors.push(String(e)));
      tab.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
      await tab.goto(url + hash);
      return tab;
    }
    const ctx = await browser.newContext({ viewport, colorScheme: dark ? "dark" : "light", hasTouch: touch });
    // Only for the visit with a hash: the visit that puts stored work in place (below) must not take the snapshot up.
    if (hot) await ctx.addInitScript((h) => location.hash && (window.__hotData = h), hot);
    if (init) await ctx.addInitScript(init.fn, init.arg);
    await ctx.addInitScript(fakeRuntime, { mode, answers, drafts });
    // The clock: a test moves "today" by putting a day string under "fake-today". It is read only when the page asks what day it is
    // (reading storage while the document is still being set up loses what a reload should keep).
    await ctx.addInitScript(() => Object.defineProperty(window, "__courseToday", { get: () => localStorage.getItem("fake-today") ?? undefined }));
    // Work saved in an earlier session.
    if (seed) await ctx.addInitScript((docs) => localStorage.getItem("fake-db") ?? localStorage.setItem("fake-db", JSON.stringify(docs)), seed);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("crash", () => {
      throw new Error("the browser page crashed (out of memory?)");
    });
    page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
    if (store || cfg) {
      // Work saved in an earlier session, put there once, so that later reloads keep what the page writes.
      await page.goto(url);
      await page.evaluate(([docs, c]) => (docs && localStorage.setItem("fake-db", JSON.stringify(docs)), c && localStorage.setItem("fake-cfg", JSON.stringify(c))), [store, cfg]);
      await page.goto("about:blank");
    }
    await page.goto(url + hash);
    return page;
  };
  return { browser, errors, open };
}

/** The whole store of the page. */
export const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("fake-db") || "{}"));
/** What the page has asked `sample()` so far. */
export const calls = (page) => page.evaluate(() => window.__sampleCalls || []);
export const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
/** Small targets are easy to miss with a finger. */
export const auditTargets = async (page, where) => {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("button, a, textarea")]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.height < 43.5 || r.width < 43.5))
      .map(({ el, r }) => `${Math.round(r.width)}x${Math.round(r.height)} ${el.outerHTML.slice(0, 80)}`),
  );
  check(small.length === 0, `touch targets under 44px (${where}): ` + small.join(" | "));
};
