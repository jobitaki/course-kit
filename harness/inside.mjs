// Nothing sticks out of its box. Every lesson of a unit, its practice pages, its exam and a review card of each kind, at several widths:
// text, exercises, questions, formulas and pictures stay inside the lesson card, inside the exercise they belong to and inside every
// framed box on the way. What is too wide scrolls sideways in a box made for that. An open proof takes the notes' column as well, and
// there the card has to reach out behind it, with the same padding. One exercise of each kind in a unit is also put to work: a hint,
// a verdict, a step being filled in. INSIDE_WIDTHS=320,1366 looks at other widths.

const WIDTHS = [375, 744, 820, 1024, 1180];
const HEIGHT = { 375: 667, 744: 1133, 820: 1180, 1024: 1366, 1180: 820 };

/** Everything on the page that leaves the box it belongs to. */
export const outside = (cardSelector) => {
  const SCROLLERS = ".wide-math, .rule-math, .derivation"; // the boxes that may scroll sideways
  const out = [];
  const px = (v) => Math.round(v * 10) / 10;
  const say = (e) => `${e.closest("[data-block], [data-question]")?.dataset.block ?? "-"} ${e.tagName.toLowerCase()}.${String(e.className?.baseVal ?? e.className).slice(0, 40)}`;
  const cards = [...document.querySelectorAll(cardSelector)].filter((c) => c.getClientRects().length);
  let seen = 0;
  for (const card of cards) {
    const room = new Map();
    /** Inside the padding of a box. */
    const inner = (el) => {
      if (!room.has(el)) {
        const [r, s] = [el.getBoundingClientRect(), getComputedStyle(el)];
        room.set(el, { left: r.left + parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft), right: r.right - parseFloat(s.borderRightWidth) - parseFloat(s.paddingRight) });
      }
      return room.get(el);
    };
    const own = inner(card);
    const pad = parseFloat(getComputedStyle(card).paddingRight);
    const edge = card.getBoundingClientRect();
    // The exercises that take the notes' column: the card must reach out behind them, in its own colour, by its own padding.
    const spread = new Set();
    for (const ex of card.querySelectorAll(".exercise")) {
      const r = ex.getBoundingClientRect();
      if (!r.width || r.right <= own.right + 1) continue;
      if (!ex.querySelector(".proof, .compare") || innerWidth < 768 || !card.closest(".sheet")) continue;
      spread.add(ex);
      const [b, me] = [getComputedStyle(ex, "::before"), getComputedStyle(ex)];
      const line = parseFloat(me.borderRightWidth);
      const right = r.right - line - parseFloat(b.right);
      const left = right - parseFloat(b.width);
      const top = r.top + parseFloat(me.borderTopWidth) + parseFloat(b.top);
      const bottom = r.bottom - parseFloat(me.borderBottomWidth) - parseFloat(b.bottom);
      const covers = b.content !== "none" && b.position === "absolute" && b.backgroundColor === getComputedStyle(card).backgroundColor;
      if (!covers) out.push(`${say(ex)} sticks ${px(r.right - edge.right)}px out of the card`);
      else if (Math.abs(right - 1 - r.right - pad) > 1 || left > edge.right || top > r.top - pad || bottom < r.bottom + pad) out.push(`the card does not reach evenly around ${say(ex)}: ${[left, top, right, bottom].map(px)} around ${[r.left, r.top, r.right, r.bottom].map(px)}`);
      if (right > innerWidth - 11) out.push(`the card around ${say(ex)} ends ${px(innerWidth - right)}px from the edge of the screen`);
    }
    const look = (el, r, what) => {
      if (r.width < 0.5 || r.height < 0.5) return;
      seen += 1;
      const mark = el.closest(".block-ask");
      const wide = el.closest(".exercise");
      for (let box = el.parentElement, first = true; box; first = false, box = box.parentElement) {
        if (box.matches(SCROLLERS)) return; // clipped there, and the scroller itself is looked at on its own
        const s = getComputedStyle(box);
        const framed = parseFloat(s.borderRightWidth) > 0 || !/^rgba\(.*, 0\)$/.test(s.backgroundColor);
        const strict = box === card || (box.matches(".exercise, .question") && !el.closest(".move-submit"));
        if (box !== card && !strict && !framed) continue;
        // An exercise in the notes' column has been held against the card above; what is in it is held against the exercise.
        if (box === card && wide && spread.has(wide)) break;
        const b = strict && !mark ? inner(box) : box.getBoundingClientRect();
        // A "?" has its gutter in the padding. Its place may reach past the frame on a phone; its mark never does.
        if (mark && !el.matches(".ask-mark")) break;
        const over = Math.max(r.right - b.right, b.left - r.left);
        if (over > 1) return void out.push(`${say(el)}${what} is ${px(over)}px outside ${box === card ? "the card" : say(box)}`);
        if (box === card) break;
      }
    };
    for (const el of card.querySelectorAll("*")) {
      // The rest of a tag is for a screen reader alone while its rule clips it to a dot, which it does on a phone only.
      const rest = el.closest(".works-rest");
      if (rest && getComputedStyle(rest).clipPath === "inset(50%)") continue;
      if (el.closest(".sr-only, .katex-mathml, .bubble, .ask-chip, option") || (el.closest("svg") && el.tagName !== "svg")) continue;
      const css = getComputedStyle(el);
      if (css.visibility === "hidden") continue;
      // The tint of a piece of code hangs over the end of a line by its 4px when the code goes on in the next line; its letters do not.
      // An empty strut or a box of KaTeX's own is not ink; its letters are looked at below, as text.
      if (!el.closest(".katex") && el.tagName !== "CODE" && !(el.closest(".block") && el.matches(".block"))) look(el, el.getBoundingClientRect(), "");
      // Too much for its box: only where it is made to scroll, and never cut off.
      if (el.scrollWidth > el.clientWidth + 1 && css.overflowX !== "visible" && !el.matches(SCROLLERS)) out.push(`${say(el)} hides or scrolls ${el.scrollWidth - el.clientWidth}px sideways`);
      for (const n of el.childNodes) {
        if (n.nodeType !== 3 || !n.data.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) look(el, r, ` "${n.data.trim().slice(0, 25)}"`);
      }
    }
    for (const list of card.querySelectorAll(".exercise-list, .question-list")) {
      const l = list.getBoundingClientRect();
      for (const item of list.children) {
        const r = item.getBoundingClientRect();
        if (!spread.has(item) && (r.right > l.right + 1 || r.left < l.left - 1)) out.push(`${say(item)} is ${px(Math.max(r.right - l.right, l.left - r.left))}px outside its list`);
      }
    }
  }
  if (document.documentElement.scrollWidth > innerWidth) out.push(`the page scrolls sideways: ${document.documentElement.scrollWidth}px`);
  return { seen, cards: cards.length, out: [...new Set(out)] };
};

/**
 * Looks at one unit. `unit`: from the course, as data. `examName`: the address of its exam, or nothing when it has none; `practiceName(chapter)`:
 * the address of a practice page. `fill[kind]`: what goes into the text fields of a kind. `work[kind]({ at, ex, press, check })`: how a kind is put
 * to work, when it takes more than filling the fields and pressing Check.
 */
export async function insideUnit({ open, check, unit, examName, practiceName, storageKey, fill = {}, work: own = {}, widths = process.env.INSIDE_WIDTHS?.split(",").map(Number) ?? WIDTHS }) {
  const all = unit.chapters.flatMap((c) => c.sections.flatMap((s) => s.exercises.map((ex) => ({ c, s, ex }))));
  const kinds = [...new Set(all.map((x) => x.ex.kind))];
  /** One exercise of each kind, by the lesson it is in. */
  const chosen = kinds.map((k) => all.find((x) => x.ex.kind === k));
  const faults = [];
  const boxOf = (page, ex) => page.locator(`.exercise[data-block="${ex.id}"]`);
  const go = async (page, hash) => {
    await page.evaluate((h) => (location.hash = h), hash);
    await page.waitForFunction(() => !document.querySelector(".exercise-later"));
  };
  const everyWidth = async (page, where, card) => {
    for (const width of widths) {
      await page.setViewportSize({ width, height: HEIGHT[width] ?? 1000 });
      // Formulas are measured again after a change of size, and then drawn once more.
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30)))));
      const found = await page.evaluate(outside, card);
      check(found.cards > 0 && found.seen > 10, `there was nothing to look at: ${where} at ${width}`);
      for (const f of found.out) faults.push(`${where} at ${width}: ${f}`);
    }
  };
  /** Puts an exercise to work, as far as it goes without solving it: what is needed for a check is filled with anything. */
  const work = async (at, ex) => {
    const press = async (selector) => {
      const b = at.locator(selector).first();
      if ((await b.count()) && (await b.isEnabled())) return await b.click(), true;
      return false;
    };
    // The first stage of a family may be one to read.
    while (await press("button:has-text('Next step (')"));
    await press("[data-after-read]");
    await press(".hint-more");
    if (own[ex.kind]) return own[ex.kind]({ at, ex, press, check });
    for (const field of await at.locator("textarea:enabled").all()) await field.fill(fill[ex.kind] ?? "something");
    if (ex.kind === "explain") return void (await press("button:has-text('Show answer')"));
    await press(".choices button, .choice");
    await press("button:has-text('Check')");
    check((await at.locator(".hint").count()) > 0 && (await at.locator(".verdict, .dnode-msg").count()) > 0, `${ex.id} should show a hint and a verdict`);
  };

  const page = await open("ok", { viewport: { width: 820, height: 1180 }, hash: "#" + unit.chapters[0].sections[0].slug, touch: true });
  page.setDefaultTimeout(15_000);
  // 1. Every lesson, all of whose exercises are open.
  for (const s of unit.chapters.flatMap((c) => c.sections)) {
    await go(page, s.slug);
    await page.locator(`.passage[data-passage-id="${s.id}"]`).waitFor();
    if (s.exercises.length) await page.locator(".exercise-body").nth(s.exercises.length - 1).waitFor();
    await everyWidth(page, s.slug, ".passage");
    const here = chosen.filter((x) => x.s.id === s.id);
    for (const { ex } of here) await work(boxOf(page, ex), ex);
    if (here.length) await everyWidth(page, `${s.slug} at work on ${here.map((x) => x.ex.kind)}`, ".passage");
  }
  // 2. The practice page of each chapter that has one of them, with those open.
  for (const c of unit.chapters.filter((c) => chosen.some((x) => x.c.id === c.id))) {
    await go(page, practiceName(c));
    await page.locator(".practice-page").waitFor();
    for (const { ex } of chosen.filter((x) => x.c.id === c.id)) {
      await boxOf(page, ex).locator(".exercise-toggle").click();
      await boxOf(page, ex).locator(".exercise-body").waitFor();
    }
    await everyWidth(page, practiceName(c), ".passage");
  }
  await page.context().close();
  // 3. The exam, every question of it.
  if (examName) {
    const ep = await open("ok", { viewport: { width: 820, height: 1180 }, hash: "#" + examName, touch: true });
    ep.setDefaultTimeout(15_000);
    await ep.locator("[data-start-exam]").click();
    await ep.locator(".exam-item[data-question='10']").waitFor();
    await everyWidth(ep, examName, ".exam-item");
    await ep.context().close();
  }
  // 4. Review, with a card of each kind open.
  for (const { s, ex } of chosen) {
    const id = `x-${s.id.replaceAll(".", "_")}--${ex.id}`;
    const card = { v: 1, id, source: { kind: "exercise", unit: unit.id, section: s.id, exerciseId: ex.id }, box: 1, due: "2020-01-01", createdAt: 1000, updatedAt: 1000, history: [] };
    const rp = await open("ok", { viewport: { width: 820, height: 1180 }, hash: "#review", touch: true, seed: { [`data/users/u_test/${storageKey}/cards/` + id]: card } });
    rp.setDefaultTimeout(15_000);
    await rp.locator("button:has-text('Start review')").click();
    await rp.locator(".review-exercise .exercise-body").waitFor();
    await everyWidth(rp, `review of ${ex.kind}`, ".review-card, .review-panel");
    await rp.context().close();
  }
  check(faults.length === 0, `${faults.length} things stick out of their box:\n  ` + faults.slice(0, 40).join("\n  "));
  console.log(`  inside ${unit.id}: ok (${kinds.join(", ")})`);
}
