// The kit in a browser with no course but its own two: a small one with only the kit's kind of exercise and one of its own, and the same
// with both plug-ins. By itself: npm run e2e
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditTargets, buildPage, calls, check, insideUnit, launch, outside, loadCourse, servePage, stored } from "../harness/index.mjs";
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
const CARDS = "data/users/u_test/bread/cards/";
/** A card as it is stored, due on `due`. */
const cardDoc = (id, source, { box = 1, due = "2020-01-01", history = [] } = {}) => [CARDS + id, { v: 1, id, source: { unit: "bake", section: "bake.flour.what", ...source }, box, due, createdAt: 1000, updatedAt: 1000, history }];
const Q = "q-bake_flour_what--q-strands";
const X = "x-bake_flour_what--x-own-words";
/** Two cards that are due: a recall question and a self-explanation of the first lesson. */
const dueCards = () => Object.fromEntries([cardDoc(Q, { kind: "question", questionId: "q-strands" }), cardDoc(X, { kind: "exercise", exerciseId: "x-own-words" })]);
const idOf = (section, item, kind = "exercise") => `${kind[0] === "e" ? "x" : "q"}-${section.replaceAll(".", "_")}--${item}`;
/** Every item of the course that can be a card, `n` of them, the first due for longest. */
const manyCards = (n, more = {}) =>
  Object.fromEntries(
    [...["x-gas", "x-food", "x-warm", "x-cold", "x-salt", "x-knead", "x-rest", "x-heat", "x-steam", "x-done"].map((x) => ["rise", "rise.dough.why", x]), ["bake", "bake.flour.what", "x-which-flour"], ["bake", "bake.flour.what", "x-own-words"], ["rise", "rise.dough.why", "q-dent"], ["bake", "bake.flour.what", "q-strands"]]
      .slice(0, n)
      .map(([unit, section, item], k) => {
        const kind = item.startsWith("q-") ? "question" : "exercise";
        return cardDoc(idOf(section, item, kind), { kind, unit, section, [kind === "question" ? "questionId" : "exerciseId"]: item }, { due: `2020-01-${String(1 + k).padStart(2, "0")}`, ...more });
      }),
  );
/** A visit `days` ago: the first lesson was opened then. */
const visited = (days) => ({ "data/users/u_test/bread/progress/bake": { v: 1, updatedAt: 1, sections: [{ id: "bake.flour.what", openedAt: Date.now() - days * 86_400_000 }], questions: [] } });
const cardsOf = async (page) => Object.values(await stored(page)).filter((d) => d.source && d.history);
/** Waits for a card to have been saved with this history: a change is written a moment after it is made. */
const savedAs = (page, results) => page.waitForFunction((r) => Object.values(JSON.parse(localStorage.getItem("fake-db") || "{}")).some((d) => d.source && d.history?.map((h) => h.result).join("+") === r), results);
const outcome = (cards) => cards.map((c) => `${c.box}:${c.history.map((h) => h.result).join("+") || "-"}`).sort().join();
/** The page fits its cards at the width of a tablet and of a phone, in light and dark. */
const fits = async (page, where, card) => {
  await auditTargets(page, where);
  for (const [width, height] of [[375, 667], [820, 1180]]) {
    await page.setViewportSize({ width, height });
    const found = await page.evaluate(outside, card);
    check(found.cards > 0 && found.out.length === 0, `${where} at ${width}: ` + (found.out.join("; ") || "nothing to look at"));
  }
};

/** Review as a short quiz: written by Claude, and counted for a card only when the answer is right. */
async function quiz(open) {
  const page = await open("ok", { viewport: IPAD, touch: true, hash: "#review", seed: dueCards() });
  page.setDefaultTimeout(15_000);
  await page.locator("[data-in-quiz='2'][data-not-in-quiz='0']").waitFor();
  await page.click("[data-start-quiz]");
  await page.locator(".review-quiz[data-kind=choice]").waitFor();
  const asked = (await calls(page)).at(-1);
  check(typeof asked.input === "string" && asked.input.includes("Right answer: The gas that makes it rise.") && asked.input.includes("[c2] "), "the quiz is not asked for with the cards' content: " + String(asked.input).slice(0, 300));
  await fits(page, "a quiz question with answers to choose from", ".review-quiz");
  check((await page.locator(".quiz-prompt code").textContent()) === "gluten", "a term between backticks is not shown as code");
  check(await page.locator(".review-quiz button:has-text('Check')").isDisabled(), "an answer can be checked before one is chosen");
  await page.click(".quiz-choices button:has-text('The gas')");
  await page.click(".review-quiz button:has-text('Check')");
  await page.locator(".review-quiz .verdict-ok:has-text('Its strands hold the gas.')").waitFor();
  await page.locator("[data-outcome=right]:has-text('box 2 of 4')").waitFor();
  check((await page.locator("[data-source]").getAttribute("href")) === "#flour", "an answered question has no way to its lesson");
  await page.click("[data-next]");
  // The written one: an answer first, then the model answer and a rating.
  const missed = await page.locator(".review-quiz[data-kind=write]").getAttribute("data-card");
  await page.fill(".review-quiz textarea", "It rises well.");
  // A reload in the middle: the same question, what was typed, and no second call.
  await page.reload();
  await page.locator(".review-quiz[data-kind=write]:has-text('Question 2 of 2')").waitFor();
  check((await page.inputValue(".review-quiz textarea")) === "It rises well.", "what was typed in the quiz is gone after a reload");
  check((await calls(page)).length === 0, "a reload asks Claude for the quiz again");
  await page.click("button:has-text('Show a model answer')");
  await page.locator(".answer-model:has-text('It stays flat.')").waitFor();
  await fits(page, "a written quiz question with its model answer", ".review-quiz");
  await page.click(".rate button:has-text('I missed it')");
  await page.locator("[data-outcome=wrong]:has-text('the card stays in its box')").waitFor();
  await page.click("[data-next]");
  const done = page.locator("[data-quiz=done]");
  await done.locator("text=Quiz finished: 1 of 2 right.").waitFor();
  check((await done.locator("[data-moved='1']").count()) === 1 && (await done.locator("[data-reread] a[href='#flour']").count()) === 1, "the end of the quiz does not say what moved up and what to read again");
  await fits(page, "the end of a quiz", ".review-panel");
  // The right answer moved its card up. The wrong one cost nothing: its card is as it was, and is met again as itself.
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("fake-db"))["data/users/u_test/bread/settings/review-log"]?.again?.length === 1);
  await savedAs(page, "right");
  check(outcome(await cardsOf(page)) === "1:-,2:right", "the quiz counted wrongly for the cards: " + JSON.stringify(await cardsOf(page)));
  check((await page.locator(".due-badge").innerText()) === "1", "the card that went wrong is not in today's share any more");
  check((await page.locator("button:has-text('Another short quiz')").count()) === 0, "a quiz is offered on a card that a quiz question went wrong on today");
  await page.click("[data-follow='1']");
  await page.locator(`.review-card[data-card="${missed}"]:not(.review-quiz)`).waitFor();
  await page.fill(".review-exercise textarea", "Little gluten.");
  await page.click("button:has-text('Show answer')");
  await page.click(".rate button:has-text('I missed it')");
  await page.locator("[data-outcome=wrong]:has-text('back to box 1')").waitFor();
  await page.click("[data-next]");
  await page.locator("[data-done='2']").waitFor();
  await savedAs(page, "wrong");
  check(outcome(await cardsOf(page)) === "1:wrong,2:right", "a card reviewed as itself does not count as before");
  await page.context().close();

  // Skipped, or said to be wrong: the cards stay exactly as they were.
  const aside = await open("ok", { viewport: IPAD, touch: true, hash: "#review", seed: dueCards() });
  aside.setDefaultTimeout(15_000);
  await aside.click("[data-start-quiz]");
  await aside.locator(".review-quiz[data-kind=choice]").waitFor();
  await aside.click("[data-doubt]");
  await aside.locator("[data-outcome=skipped]:has-text('Noted.')").waitFor();
  await aside.locator(".review-quiz:has-text('The quiz takes this as right')").waitFor();
  await fits(aside, "a question said to be wrong", ".review-quiz");
  await aside.click("[data-next]");
  await aside.click("[data-skip]");
  await aside.locator("[data-quiz=done] [data-doubted='1']:has-text('catch in a dough')").waitFor();
  check((await aside.locator("[data-moved]").count()) === 0 && (await aside.locator("[data-skipped]").count()) === 1, "questions passed over are counted for something");
  // The note is still there after a reload.
  await aside.reload();
  await aside.locator("[data-quiz=done] [data-doubted='1']").waitFor();
  check(JSON.stringify(Object.fromEntries(Object.entries(await stored(aside)).filter(([k]) => k.startsWith(CARDS)))) === JSON.stringify(dueCards()), "a question passed over changed a card");
  check((await aside.locator(".due-badge").innerText()) === "2", "a card passed over is not due any more");
  await aside.click("[data-ask-doubted]");
  await aside.locator(".office textarea").first().waitFor();
  check((await aside.locator(".office textarea").first().inputValue()).includes("What does `gluten` catch in a dough?"), "the question said to be wrong is not in the professor's box");
  await aside.context().close();

  // Claude cannot be reached: the page says so, and the cards themselves can still be gone through.
  const failing = await open("fail", { viewport: IPAD, touch: true, hash: "#review", seed: dueCards() });
  failing.setDefaultTimeout(15_000);
  await failing.click("[data-start-quiz]");
  await failing.locator("[data-quiz=failed]").waitFor();
  await failing.click("button:has-text('Start review, card by card')");
  await failing.locator(".review-card:not(.review-quiz) .review-exercise").waitFor();
  await failing.context().close();

  // No Claude and no storage at all: the page says where to go on, review is the cards, and a limit chosen lasts in this browser.
  const bare = await open("null", { viewport: IPAD });
  bare.setDefaultTimeout(15_000);
  await bare.locator("[data-advice=study] .map-continue:has-text('Start: What flour is')").waitFor();
  await bare.evaluate(() => (location.hash = "review"));
  await bare.locator(".review-panel:has-text('No cards yet')").waitFor();
  check((await bare.locator("[data-start-quiz]").count()) === 0, "a quiz is offered where Claude cannot be asked");
  await bare.context().close();
}

/** How much a day asks for, and what the page recommends. */
async function share(open) {
  const page = await open("ok", { viewport: IPAD, touch: true, seed: { ...manyCards(14), ...visited(1) } });
  page.setDefaultTimeout(15_000);
  await page.locator("[data-advice=review]:has-text('10 cards, about')").waitFor();
  check((await page.locator(".due-badge").innerText()) === "10", "the badge is not today's share");
  await page.locator(".today-link[data-due='10']:has-text('10 cards for today')").waitFor();
  check((await page.locator(".advice .btn-primary").count()) === 1 && (await page.locator(".map-continue").count()) === 1, "the map has more than one thing to do first, or the way on twice");
  await fits(page, "the recommendation on the map", ".advice");
  check((await page.evaluate(() => (window.__writes ?? []).length)) === 0, "opening the map wrote something");
  await page.click("[data-go=review]");
  await page.locator("[data-share='10']").waitFor();
  check((await page.locator("[data-waiting]").allInnerTexts()).join() === "4 more are waiting; they come up on later days.", "what waits is not said once");
  await page.locator("[data-in-quiz='5']:has-text(\"covers 5 of today's 10 cards\")").waitFor();
  await fits(page, "the start of review", ".review-panel");
  // The limit: chosen here, in force at once, kept, and no card changes with it.
  const before = JSON.stringify(await cardsOf(page));
  await page.click("[data-limit='5']");
  await page.locator("[data-share='5']").waitFor();
  check((await page.locator(".due-badge").innerText()) === "5", "the badge does not follow the limit");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("fake-db"))["data/users/u_test/bread/settings/review"]?.limit === 5);
  await page.reload();
  await page.locator("[data-share='5']").waitFor();
  await page.click("[data-limit=none]");
  await page.locator("[data-share='14']").waitFor();
  check((await page.locator("[data-waiting]").count()) === 0, "something waits where there is no limit");
  await page.click("[data-limit='5']");
  check(JSON.stringify(await cardsOf(page)) === before, "a limit changed a card");
  // Card by card to the end of the day.
  await page.click("[data-start-cards]");
  for (let i = 1; i <= 5; i++) {
    await page.locator(`.review-card .section-tag:has-text('Card ${i} of 5')`).waitFor();
    if (i === 3) {
      // A reload in between: the session goes on where it was.
      await page.reload();
      await page.locator(".review-card .section-tag:has-text('Card 3 of 5')").waitFor();
    }
    await page.locator(".review-exercise .choices button").first().click();
    await page.click(".review-exercise button:has-text('Check')");
    await page.locator("[data-outcome]").waitFor();
    await page.click("[data-next]");
  }
  await page.locator("[data-done='5']").waitFor();
  check((await page.locator(".due-badge").count()) === 0, "the badge still asks for something when the day is done");
  check((await page.locator("[data-waiting='9']").count()) === 1, "what waits is not said when the day is done");
  await fits(page, "done for today", ".review-panel");
  await page.click("[data-more]");
  await page.locator("[data-share='3']").waitFor();
  check((await page.locator(".due-badge").innerText()) === "3", "a few more are not three");
  // The next day has a share of its own.
  await page.evaluate(() => {
    const d = new Date(Date.now() + 86_400_000);
    localStorage.setItem("fake-today", [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"));
  });
  await page.reload();
  await page.locator("[data-share='5']").waitFor();
  await page.context().close();

  // Back after a month: a small share, the card known best first, and nothing about what has piled up.
  const known = Object.fromEntries([cardDoc(idOf("rise.dough.why", "x-done"), { kind: "exercise", unit: "rise", section: "rise.dough.why", exerciseId: "x-done" }, { box: 4, due: "2021-01-01" })]);
  const back = await open("ok", { viewport: IPAD, touch: true, seed: { ...manyCards(14), ...known, ...visited(30) } });
  back.setDefaultTimeout(15_000);
  await back.locator("[data-advice=welcome]:has-text('Welcome back')").waitFor();
  check((await back.locator(".advice").innerText()).includes("You were last at “What flour is”"), "the lesson studied last is not named");
  await fits(back, "the welcome on the map", ".advice");
  await back.click("[data-go=review]");
  await back.locator("[data-share='5']").waitFor();
  check((await back.locator("[data-waiting]").count()) === 0, "who comes back is told of what has piled up");
  check((await back.locator("[data-limit='10'][aria-pressed=true]").count()) === 1, "the usual limit is not shown as chosen");
  await back.click("[data-start-cards]");
  await back.locator(`.review-card[data-card="${idOf("rise.dough.why", "x-done")}"]`).waitFor();
  await back.locator(".review-exercise button:has-text('Hollow')").click();
  await back.click(".review-exercise button:has-text('Check')");
  await back.locator("[data-outcome=right]:has-text('box 4 of 4')").waitFor();
  await back.context().close();

  // Little is due: the lesson comes first, by its name, and review is the second thing.
  const little = await open("ok", { viewport: IPAD, touch: true, seed: { ...manyCards(1, { due: new Date().toISOString().slice(0, 10) }), ...visited(1) } });
  little.setDefaultTimeout(15_000);
  await little.locator("[data-advice=study] .btn-primary:has-text('Continue: What flour is')").waitFor();
  check((await little.locator("[data-advice] [data-go=review]:not(.btn-primary)").count()) === 1, "the one card that is due is not offered");
  await little.context().close();
}

/** With both plug-ins: what is built and checked is no quiz question, and a card shows the one stage that was missed. */
async function stages(open) {
  const at = { kind: "exercise", unit: "more" };
  const proof = cardDoc(idOf("more.kinds.proofs", "x-swap-more"), { ...at, section: "more.kinds.proofs", exerciseId: "x-swap-more", stage: 0 });
  // A card from before cards said which stage: the student had finished the first two.
  const derivation = cardDoc(idOf("more.kinds.terms", "x-build-more"), { ...at, section: "more.kinds.terms", exerciseId: "x-build-more" });
  const progress = ["data/users/u_test/bread/progress/more", { v: 1, updatedAt: 1, sections: [{ id: "more.kinds.terms", openedAt: Date.now() - 86_400_000 }], questions: [], stages: [{ section: "more.kinds.terms", exerciseId: "x-build-more", stage: 2 }] }];
  const reviewOf = async (docs) => {
    const page = await open("ok", { viewport: IPAD, touch: true, hash: "#review", seed: Object.fromEntries(docs) });
    page.setDefaultTimeout(15_000);
    return page;
  };
  const all = await reviewOf([proof, derivation, cardDoc(Q, { kind: "question", questionId: "q-strands" }), progress]);
  await all.locator("[data-share='3'] ~ [data-in-quiz='1'][data-not-in-quiz='2']:has-text('Two are done with the checker instead.')").waitFor();
  await all.click("[data-start-cards]");
  await all.locator(`.review-card[data-card="${Q}"]`).waitFor(); // the light one first
  await all.context().close();

  // The missed stage of the proof had one gap; the derivation is at its last stage, with nothing given but the bottom line.
  for (const [doc, title, shows] of [
    [proof, "Build a proof", /missing/i],
    [derivation, "Build a derivation", /only the bottom line is given[^]*iszero \(succ 0\)/i],
  ]) {
    const page = await reviewOf([doc, progress]);
    await page.locator("[data-share='1']").waitFor();
    check((await page.locator("[data-start-quiz]").count()) === 0, `a quiz is offered for "${title}"`);
    await page.click("[data-start-cards]");
    const card = page.locator(".review-card");
    await card.locator(".exercise-body").waitFor();
    check((await card.locator(".stages, .stage").count()) === 0, `the card "${title}" shows the stages of its exercise`);
    const text = await card.innerText();
    check(!/\bstages?\b/i.test(text), `the card "${title}" speaks of stages: ${text}`);
    check((await card.locator("h2").innerText()) === title, "the title of a card does not say what to do");
    check(shows.test(text), `the card "${title}" is not at the stage that is due: ${text}`);
    await fits(page, `the card "${title}"`, ".review-card");
    await page.context().close();
  }

  // The lesson still has every stage.
  const lesson = await open("ok", { viewport: IPAD, touch: true, hash: "#terms" });
  lesson.setDefaultTimeout(15_000);
  await lesson.locator('.exercise[data-block="x-build-more"] .stages').waitFor();
  check((await lesson.locator('.exercise[data-block="x-build-more"] .stages button').count()) === 3, "the lesson has lost a stage");
  await lesson.context().close();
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
    await share(open);
    await everyPage("bread", "/fixture/course.tsx", open, { pick });
  });
  await onPage(join(here, "full"), async ({ open }) => {
    await stages(open);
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
