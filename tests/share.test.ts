// Today's share of the review cards: what is in it, what it costs, and how a sitting is made of it.
import { describe, expect, it } from "vitest";
import { addDays } from "../src/app/clock";
import { answerCard, buildSession, dueNow, intervalOf, newCard, type Card } from "../src/app/review";
import { aFewMore, heavyADay, lastDayBefore, limitChoices, minutesFor, reviewedOn, rulesOf, todaysShare, type Limit } from "../src/app/share";
import { cardKind, dueExercise, fixedMinutes, isHeavy } from "../src/app/useReview";
import { findExercise } from "../src/course/pool";
import { isFamily } from "../src/course/kinds";

const TODAY = "2026-03-10";
const noon = (day: string): number => new Date(`${day}T12:00:00`).getTime();
const NOW = noon(TODAY);
/** A card that has been due for `late` days. `big` ones are heavy. */
const card = (id: string, late: number, box = 1, section = "a"): Card => ({ ...newCard(id, { kind: "exercise", unit: "u", section, exerciseId: id }, noon("2026-01-01")), box, due: addDays(TODAY, -late) });
const heavy = (c: Card) => c.id.startsWith("big");
const light = (n: number, late = 1) => Array.from({ length: n }, (_, i) => card(`small-${String(i).padStart(2, "0")}`, late + i, 1, `s${i % 4}`));
const big = (n: number, late = 100) => Array.from({ length: n }, (_, i) => card(`big-${i}`, late + i, 1, `b${i}`));
const share = (cards: Card[], limit: Limit, more: Partial<Parameters<typeof todaysShare>[0]> = {}) => todaysShare({ cards, today: TODAY, limit, heavy, ...more });
const ids = (cards: readonly Card[]) => cards.map((c) => c.id);

describe("today's share", () => {
  it("is the longest overdue cards up to the limit, and says what waits", () => {
    const s = share(light(48), 10);
    expect(s.cards).toHaveLength(10);
    expect(ids(s.cards)[0]).toBe("small-47");
    expect(new Set(ids(s.cards))).toEqual(new Set(ids(light(48).slice(38))));
    expect(s.waiting).toHaveLength(38);
    expect(share(light(4), 10)).toMatchObject({ waiting: [], done: 0 });
    expect(share([], 10)).toEqual({ cards: [], waiting: [], done: 0, easy: [] });
  });

  it("has everything that is due where there is no limit, and nothing that is not due", () => {
    expect(share([...light(30), ...big(9), card("later", -1)], null).cards).toHaveLength(39);
  });

  it("counts a heavy card twice and has one for every five points at most", () => {
    expect([5, 10, 20, 3, null].map((l) => heavyADay(l as Limit))).toEqual([1, 2, 4, 1, Infinity]);
    for (const [limit, bigs, smalls] of [[5, 1, 3], [10, 2, 6], [20, 4, 12]] as const) {
      const s = share([...big(12), ...light(40)], limit);
      expect([s.cards.filter(heavy).length, s.cards.filter((c) => !heavy(c)).length]).toEqual([bigs, smalls]);
    }
    // Only heavy cards are due: still not a day of nothing but them.
    expect(share(big(12), 10).cards).toHaveLength(2);
    // A limit smaller than what one costs does not shut it out for good.
    expect(share(big(2), 1).cards).toHaveLength(1);
  });

  it("shrinks by what is done, never swaps the rest, and starts anew the next day", () => {
    let cards = [...big(3), ...light(20)];
    const first = share(cards, 10).cards;
    let left = first;
    for (const [i, c] of first.entries()) {
      cards = cards.map((x) => (x.id === c.id ? answerCard(x, i % 2 ? "wrong" : "right", TODAY, NOW) : x));
      const now = share(cards, 10);
      left = left.filter((x) => x.id !== c.id);
      expect(ids(now.cards)).toEqual(ids(left));
      expect(now.done).toBe(i + 1);
    }
    expect(left).toEqual([]);
    const tomorrow = share(cards, 10, { today: addDays(TODAY, 1) });
    expect(tomorrow.done).toBe(0);
    expect(tomorrow.cards.length).toBeGreaterThan(5);
  });

  it("tells a review of today from the card alone", () => {
    const c = card("small", 3, 2);
    expect(reviewedOn(c, TODAY)).toBe(false);
    const right = answerCard(c, "right", TODAY, NOW);
    const wrong = answerCard(c, "wrong", TODAY, NOW);
    expect([reviewedOn(right, TODAY), reviewedOn(wrong, TODAY)]).toEqual([true, true]);
    expect([reviewedOn(right, addDays(TODAY, 1)), reviewedOn(wrong, addDays(TODAY, 1))]).toEqual([false, false]);
    expect(reviewedOn(dueNow(right, TODAY, NOW + 1), TODAY)).toBe(false);
    // A card started afresh keeps its old reviews: they are not of today.
    expect(reviewedOn({ ...wrong, addedAt: NOW + 5 }, TODAY)).toBe(false);
  });

  it("follows a changed limit at once, down to nothing left", () => {
    const cards = light(30).map((c, i) => (i < 6 ? answerCard(c, "right", TODAY, NOW) : c));
    expect(share(cards, 5).cards).toEqual([]);
    expect(share(cards, 10).cards).toHaveLength(4);
    expect(share(cards, 20).cards).toHaveLength(14);
  });

  it("has what the student asked for, whatever the limit", () => {
    const cards = light(30).map((c) => (Number(c.id.slice(6)) >= 20 ? answerCard(c, "right", TODAY, NOW) : c));
    const done = share(cards, 10);
    expect(done.cards).toEqual([]);
    const more = aFewMore(done.waiting, heavy);
    expect(more).toHaveLength(3);
    expect(ids(share(cards, 10, { asked: new Set(ids(more)) }).cards)).toEqual(ids(more));
    // One heavy card among a few more as long as there are light ones.
    expect(aFewMore([...big(4), ...light(5)], heavy).filter(heavy)).toHaveLength(1);
    expect(aFewMore(big(4), heavy)).toHaveLength(3);
    expect(aFewMore([], heavy)).toEqual([]);
  });

  it("begins with one or two known well after a long absence, and does so once", () => {
    const cards = [...light(20, 30), card("known", 1, 4, "k"), card("known-too", 1, 3, "k"), card("known-as-well", 1, 2, "k"), card("big-known", 1, 4, "k")];
    const s = share(cards, 5, { easyFirst: true });
    expect(s.easy).toEqual(["known", "known-too"]);
    expect(s.cards).toHaveLength(5);
    const session = buildSession(s.cards, TODAY, 0, undefined, { heavy, first: s.easy });
    expect(ids(session.cards).slice(0, 2)).toEqual(["known", "known-too"]);
    const later = share(cards.map((c) => (s.easy.includes(c.id) ? answerCard(c, "right", TODAY, NOW) : c)), 5, { easyFirst: true });
    expect(later.easy).toEqual([]);
    expect(later.cards).toHaveLength(3);
    expect(share(cards, 5).easy).toEqual([]);
  });

  it("changes nothing about a card", () => {
    const cards = [...big(3), ...light(20)];
    const before = JSON.stringify(cards);
    const s = share(cards, 5);
    expect(JSON.stringify(cards)).toBe(before);
    for (const c of [...s.cards, ...s.waiting]) expect(cards).toContain(c);
  });
});

describe("a sitting", () => {
  it("is the same for a day and a round, ends in sight, and keeps heavy cards apart", () => {
    const cards = [...big(4), ...light(16)];
    const at = (round: number) => ids(buildSession(cards, TODAY, round, undefined, { heavy }).cards);
    expect(at(0)).toEqual(at(0));
    expect(at(0)).not.toEqual(at(1));
    for (let round = 0; round < 30; round++) {
      const list = at(round);
      expect(list).toHaveLength(10);
      const where = list.flatMap((id, i) => (id.startsWith("big") ? [i] : []));
      expect(where.length).toBeLessThanOrEqual(2);
      expect(where[0]).not.toBe(0);
      if (where.length === 2) expect(where[1]! - where[0]!).toBeGreaterThan(1);
    }
    expect(buildSession(cards, TODAY, 0, undefined, { heavy }).more).toBe(10);
  });
});

describe("how long it takes", () => {
  const fixed = (kind: string) => (kind === "proof" ? 6 : 2);
  it("goes by the fixed minutes until the student's own times are known", () => {
    expect(minutesFor(["proof", "pick", "pick"], {}, fixed)).toBe(10);
    expect(minutesFor(["proof"], { proof: [60, 60] }, fixed)).toBe(6);
    expect(minutesFor(["proof", "pick"], { proof: [600, 120, 180] }, fixed)).toBe(5);
    expect(minutesFor([], {}, fixed)).toBe(1);
    expect(minutesFor(["constructor"], {}, fixed)).toBe(2);
  });
  it("takes the minutes and the weight of a card from its kind", () => {
    const of = (section: string, exerciseId: string) => newCard("x", { kind: "exercise", unit: "more", section, exerciseId }, 1);
    const swap = of("more.kinds.proofs", "x-swap");
    expect([cardKind(swap), isHeavy(swap), fixedMinutes("proof")]).toEqual(["proof", true, 6]);
    const pick = of("bake.flour.what", "x-which-flour");
    expect([cardKind(pick), isHeavy(pick), fixedMinutes("pick"), fixedMinutes("question")]).toEqual(["pick", false, 2, 1]);
    expect(isHeavy(of("more.kinds.proofs", "gone"))).toBe(false);
  });
});

describe("what is asked of a course", () => {
  it("is nothing, and what it says counts", () => {
    expect(rulesOf({})).toEqual({ dailyLimit: 10, minutes: {}, awayDays: 7, welcomeDays: 14, welcomeLimit: 5 });
    expect(rulesOf({ review: { dailyLimit: null, awayDays: 3 } })).toMatchObject({ dailyLimit: null, awayDays: 3, welcomeDays: 14 });
    expect(limitChoices(10)).toEqual([5, 10, 20, null]);
    expect(limitChoices(8)).toEqual([5, 8, 10, 20, null]);
  });
  it("finds the last day before today", () => {
    expect(lastDayBefore([noon("2026-03-01"), noon("2026-03-08"), NOW, noon("2027-01-01")], TODAY)).toBe("2026-03-08");
    expect(lastDayBefore([NOW], TODAY)).toBeNull();
    expect(lastDayBefore([], TODAY)).toBeNull();
  });
});

describe("the one stage that is due", () => {
  const SECTION = "more.kinds.terms";
  const ex = findExercise(SECTION, "x-build-more")!.exercise;
  const of = (stage?: number) => newCard("x", { kind: "exercise", unit: "more", section: SECTION, exerciseId: ex.id, ...(stage === undefined ? {} : { stage }) }, 1);
  const terms = (stage: number | undefined, finished = 0) => {
    const due = dueExercise(of(stage), ex, finished ? { more: { [SECTION]: { questions: {}, stages: { [ex.id]: finished } } } } : {});
    if (!isFamily(due)) throw new Error("not a family");
    expect(due.stages).toHaveLength(1);
    return (ex as typeof due).stages.indexOf(due.stages[0]!);
  };
  it("is the one that was missed", () => {
    expect([terms(1), terms(2), terms(1, 3)]).toEqual([1, 2, 1]);
    // The first is only there to be read, so there is nothing to miss in it.
    expect(terms(0)).toBe(1);
  });
  it("is the one the student is at for an old card that does not say, or the last one when all are finished", () => {
    expect([terms(undefined), terms(undefined, 1), terms(undefined, 2), terms(undefined, 3)]).toEqual([1, 1, 2, 2]);
    expect([terms(9), terms(9, 2)]).toEqual([1, 1]);
  });
  it("is the same object each time, and leaves the lesson's own exercise as it is", () => {
    expect(dueExercise(of(2), ex, {})).toBe(dueExercise(of(2), ex, {}));
    expect((ex as { stages?: unknown[] }).stages).toHaveLength(3);
    const pick = findExercise("bake.flour.what", "x-which-flour")!.exercise;
    expect(dueExercise(of(), pick, {})).toBe(pick);
  });
  it("comes back on the right day whatever the share", () => expect(intervalOf(1)).toBe(1));
});
