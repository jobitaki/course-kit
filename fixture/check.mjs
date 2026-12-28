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

/** What the stand-in for Claude sends back when a review quiz is asked for: one question to choose an answer to, and one to write. */
const QUIZ = JSON.stringify({
  questions: [
    { item: "c1", type: "choice", question: "What does `gluten` catch in a dough?", options: ["The gas", "The salt", "The water", "The heat"], answer: 0, why: "Its strands hold the gas." },
    { item: "c2", type: "write", question: "What happens to a loaf of cake flour?", answer: "It stays flat." },
  ],
});
/** Two cards that are due: a recall question and a self-explanation of the first lesson. */
const dueCards = () => {
  const card = (id, source) => [`data/users/u_test/bread/cards/${id}`, { v: 1, id, source: { unit: "bake", section: "bake.flour.what", ...source }, box: 1, due: "2020-01-01", createdAt: 1000, updatedAt: 1000, history: [] }];
  return Object.fromEntries([card("q-bake_flour_what--q-strands", { kind: "question", questionId: "q-strands" }), card("x-bake_flour_what--x-own-words", { kind: "exercise", exerciseId: "x-own-words" })]);
};

/** Review as a short quiz: written by Claude from the cards that are due, and counted for those cards. */
async function quiz(open) {
  const page = await open("ok", { viewport: IPAD, touch: true, hash: "#review", seed: dueCards() });
  page.setDefaultTimeout(15_000);
  await page.click("[data-start-quiz]");
  await page.locator(".review-quiz[data-kind=choice]").waitFor();
  const asked = (await calls(page)).at(-1);
  check(typeof asked.input === "string" && asked.input.includes("Right answer: The gas that makes it rise.") && asked.input.includes("[c2] "), "the quiz is not asked for with the cards' content: " + String(asked.input).slice(0, 300));
  await auditTargets(page, "a quiz question with answers to choose from");
  check((await page.locator(".quiz-prompt code").textContent()) === "gluten", "a term between backticks is not shown as code");
  check(await page.locator(".review-quiz button:has-text('Check')").isDisabled(), "an answer can be checked before one is chosen");
  await page.click(".quiz-choices button:has-text('The gas')");
  await page.click(".review-quiz button:has-text('Check')");
  await page.locator(".review-quiz .verdict-ok:has-text('Its strands hold the gas.')").waitFor();
  await page.locator("[data-outcome=right]:has-text('box 2 of 4')").waitFor();
  await page.click("[data-next]");
  // The written one: an answer first, then the model answer and a rating.
  await page.locator(".review-quiz[data-kind=write]").waitFor();
  await page.fill(".review-quiz textarea", "It rises well.");
  await page.click("button:has-text('Show a model answer')");
  await page.locator(".answer-model:has-text('It stays flat.')").waitFor();
  await auditTargets(page, "a written quiz question with its model answer");
  await page.click(".rate button:has-text('I missed it')");
  await page.locator("[data-outcome=wrong]").waitFor();
  await page.click("[data-next]");
  await page.locator("[data-quiz=done]:has-text('Quiz finished: 1 of 2 right.')").waitFor();
  // Each answer counted for its card: one moved up a box, the other is due tomorrow in box 1.
  await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem("fake-db") || "{}")).filter((d) => d.history?.length === 1).length === 2);
  const cards = Object.values(await stored(page)).filter((d) => d.history);
  check(cards.map((c) => `${c.box}:${c.history[0].result}`).sort().join() === "1:wrong,2:right", "the quiz did not count for the cards: " + JSON.stringify(cards));
  await page.context().close();

  // Claude cannot be reached: the page says so, and the cards themselves can still be gone through.
  const failing = await open("fail", { viewport: IPAD, touch: true, hash: "#review", seed: dueCards() });
  failing.setDefaultTimeout(15_000);
  await failing.click("[data-start-quiz]");
  await failing.locator("[data-quiz=failed]").waitFor();
  await failing.click("button:has-text('Start review, card by card')");
  await failing.locator(".review-card:not(.review-quiz) .review-exercise").waitFor();
  await failing.context().close();

  // No Claude at all: review is the cards, as it was.
  const bare = await open("null", { viewport: IPAD, hash: "#review" });
  await bare.locator(".review-panel:has-text('No cards yet')").waitFor();
  check((await bare.locator("[data-start-quiz]").count()) === 0, "a quiz is offered where Claude cannot be asked");
  await bare.context().close();
}

/** Runs `look` on a built page, and fails on anything the page throws or logs as an error. */
async function onPage(root, look) {
  const { dist, remove } = await buildPage(root);
  const { url, close } = await servePage(dist);
  const { browser, errors, open } = await launch({ url, answers: { usual: "Yeast gives off a gas.", long: "Yeast. ".repeat(300), quiz: QUIZ } });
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
  // The list of themes: each on one line in the page's face, also with the tick beside it.
  await page.click(".look-button");
  for (const id of await page.locator(".look-item").evaluateAll((els) => els.map((e) => e.dataset.choose))) {
    await page.click(`[data-choose=${id}]`);
    const tall = await page.locator(".look-item").evaluateAll((els) => els.map((e) => [e.textContent, e.getBoundingClientRect().height]).filter(([, height]) => height > 46));
    check(tall.length === 0, `with ${id} chosen, a theme in the list takes more than one line: ` + JSON.stringify(tall));
  }
  await page.click("[data-choose=auto]");
  await page.keyboard.press("Escape");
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
    await quiz(open);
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
