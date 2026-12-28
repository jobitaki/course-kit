// The kit in a browser with no course but its own two: a small one with only the kit's kind of exercise and one of its own, and the same
// with both plug-ins. By itself: npm run e2e
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditTargets, buildPage, calls, check, insideUnit, launch, loadCourse, servePage, stored } from "../harness/index.mjs";
import { courseConfig } from "../vite.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const IPAD = { width: 820, height: 1180 };

/** The second answer of the first question in each unit is the wrong one: the hint stays, and there is a verdict. */
const pick = async ({ at, press }) => {
  await press(".choices button >> nth=1");
  await press("button:has-text('Check')");
  await at.locator(".hint").first().waitFor();
  await at.locator(".verdict-bad").waitFor();
};

/** Runs `look` on a built page, and fails on anything the page throws or logs as an error. */
async function onPage(root, look) {
  const { dist, remove } = await buildPage(root);
  const { url, close } = await servePage(dist);
  const { browser, errors, open } = await launch({ url, answers: { usual: "Yeast gives off a gas.", long: "Yeast. ".repeat(300) } });
  try {
    await look({ open, html: readFileSync(join(dist, "index.html"), "utf8") });
    check(errors.length === 0, "page errors: " + errors.join("; "));
  } finally {
    await browser.close();
    close();
    remove();
  }
}

async function bread({ open, html }) {
  // A course without the plug-ins ships nothing of them.
  for (const theirs of ["E-IfTrue", "Build a derivation", "Build a proof", "One refused step is"]) check(!html.includes(theirs), `the page of a course without plug-ins has "${theirs}" in it`);
  const page = await open("ok", { viewport: IPAD, touch: true });
  page.setDefaultTimeout(15_000);
  check((await page.textContent(".brand")).trim() === "Bread, step by step", "the title is not the course's");
  check((await page.locator(".track-head, .map-continue-track").count()) === 0, "a course without tracks has none on its map");
  await auditTargets(page, "the map of the fixture course");
  // A lesson: read, answered wrong and then right, and asked about.
  await page.click(".map-continue");
  const x = page.locator('.exercise[data-block="x-which-flour"]');
  await x.locator("button:has-text('Cake flour')").click();
  await x.locator("button:has-text('Check')").click();
  await x.locator(".verdict-bad:has-text('It has little gluten.')").waitFor();
  await x.locator("button:has-text('Strong flour')").click();
  await x.locator("button:has-text('Check')").click();
  await x.locator(".verdict-ok").waitFor();
  await x.locator(".block-ask").first().click();
  await page.fill(".bubble textarea", "Why does this one hold more?");
  await page.click(".bubble .ask-row button");
  await page.locator(".bubble:has-text('Yeast gives off a gas.')").waitFor();
  const [{ input }] = await calls(page);
  check(input[0].content.startsWith("You are a baker") && input[0].content.includes("Name the page of the handbook") && input[0].content.includes("Exercise status: FINISHED"), "the professor is not told of this course: " + input[0].content.slice(0, 300));
  // Everything is kept under the course's own key.
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem("fake-db") || "{}")).some((k) => k.includes("/progress/")));
  const paths = Object.keys(await stored(page));
  check(paths.length > 1 && paths.every((k) => k.startsWith("data/users/u_test/bread/")), "saved in the wrong place: " + paths);
  check(paths.includes("data/users/u_test/bread/progress/bake"), "the progress of the unit is not saved: " + paths);
  // The Toolkit has the course's words.
  await page.evaluate(() => (location.hash = "toolkit"));
  await page.locator(".toolkit:has-text('Every trick of the course')").waitFor();
  check((await page.locator(".tool-table").count()) === 0, "a course without shapes has no table of them");
  await page.context().close();
}

async function everyPage(name, entry, open, work) {
  const { units, load, close } = await loadCourse({ ...courseConfig(), configFile: false, root: resolve(here, ".."), entry, name });
  try {
    const { examPoolOf, examSlug } = await load("/src/course/pool.ts");
    const { examReady } = await load("/src/app/exams.ts");
    const { practiceSlug } = await load("/src/course/lookup.ts");
    for (const [i, unit] of units.entries()) await insideUnit({ open, check, unit, examName: examReady(examPoolOf(unit), i) ? examSlug(unit) : null, practiceName: practiceSlug, storageKey: "bread", fill: { short: "0", type: "Nat", step: "0" }, work, widths: [375, 1180] });
  } finally {
    await close();
  }
}

export async function fixtureCheck() {
  await onPage(here, async ({ open, html }) => {
    await bread({ open, html });
    await everyPage("bread", "/fixture/course.tsx", open, { pick });
  });
  await onPage(join(here, "full"), async ({ open }) => {
    await everyPage("full", "/fixture/full.tsx", open, {
      pick,
      proof: async ({ at, press }) => {
        await at.locator(".proof").first().waitFor();
        await press("[data-move]");
        await at.locator(".move-form").waitFor();
      },
      written: async ({ at, ex, press }) => {
        await at.locator("textarea:enabled").first().fill("Assume both. Then each of them holds, so the two hold the other way round.");
        check(await press("button:has-text('Compare')"), `${ex.id} cannot be compared`);
        await at.locator(".compare").waitFor();
      },
    });
  });
  console.log("  the fixture courses: ok");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await fixtureCheck();
