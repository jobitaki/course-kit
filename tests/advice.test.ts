// What the page recommends to a student who comes back: every case of the rule.
import { describe, expect, it } from "vitest";
import { advise, longOverdue, type AdviceInput } from "../src/app/advice";
import { addDays } from "../src/app/clock";
import { newCard, type Card } from "../src/app/review";
import { lastStudied, nextLesson, studyMoments } from "../src/app/studied";
import type { UnitProgress } from "../src/app/progress";

const TODAY = "2026-03-10";
const card = (late = 0, box = 1): Card => ({ ...newCard(`c${late}-${box}`, { kind: "question", unit: "u", section: "s", questionId: "q" }, 1), box, due: addDays(TODAY, -late) });
const cards = (n: number, late = 0) => Array.from({ length: n }, () => card(late));
const base: AdviceInput = { today: TODAY, share: [], done: 0, limit: 10, lastActive: addDays(TODAY, -1), lastLesson: "Old", nextLesson: "New", rules: { awayDays: 7, welcomeDays: 14 } };
const ago = (n: number) => addDays(TODAY, -n);

describe("what to do now", () => {
  const table: [name: string, input: Partial<AdviceInput>, kind: string, first: string | null, second: string | null][] = [
    ["nothing saved at all", { lastActive: null, lastLesson: null }, "study", "lesson", null],
    ["nothing due", {}, "study", "lesson", null],
    ["nothing due after a week", { lastActive: ago(8) }, "study", "lesson", null],
    ["the share is done", { done: 10 }, "study", "lesson", null],
    ["one card due", { share: cards(1) }, "study", "lesson", "review"],
    ["a quarter of the limit", { share: cards(2) }, "study", "lesson", "review"],
    ["between a quarter and half", { share: cards(3) }, "either", "review", "lesson"],
    ["just under half", { share: cards(4) }, "either", "review", "lesson"],
    ["half the limit", { share: cards(5) }, "review", "review", "lesson"],
    ["half of a small limit", { share: cards(3), limit: 5 }, "review", "review", "lesson"],
    ["half of a large limit is more", { share: cards(8), limit: 20 }, "either", "review", "lesson"],
    ["no limit counts as ten", { share: cards(5), limit: null }, "review", "review", "lesson"],
    ["overdue by twice its interval", { share: cards(1, 2) }, "study", "lesson", "review"],
    ["overdue by more than that", { share: cards(1, 3) }, "review", "review", "lesson"],
    ["six days away", { share: cards(1), lastActive: ago(6) }, "study", "lesson", "review"],
    ["seven days away", { share: cards(1), lastActive: ago(7) }, "review", "review", "lesson"],
    ["fourteen days away", { share: cards(5), lastActive: ago(14) }, "welcome", "review", "lesson"],
    ["a year away, nothing due", { lastActive: ago(365) }, "welcome", "lesson", null],
    ["a year away, no lesson left and nothing due", { lastActive: ago(365), nextLesson: null }, "rest", null, null],
    ["every lesson finished, one card", { share: cards(1), nextLesson: null }, "review", "review", null],
    ["every lesson finished, nothing due", { nextLesson: null }, "rest", null, null],
  ];
  it.each(table)("%s", (_, input, kind, first, second) => {
    const a = advise({ ...base, ...input });
    expect([a.kind, a.first, a.second]).toEqual([kind, first, second]);
    expect(a.title).not.toBe("");
    expect(a.reason).toMatch(/\.$/);
  });

  it("names the lesson studied last to who has been away, and counts nothing against anyone", () => {
    const a = advise({ ...base, share: cards(5, 400), lastActive: ago(400) });
    expect(a.title).toBe("Welcome back");
    expect(a.reason).toContain("“Old”");
    for (const [, input] of table) expect(advise({ ...base, ...input }).reason).not.toMatch(/overdue|\blate\b|behind|streak|missed/i);
  });

  it("measures how long a card is overdue by its box", () => {
    expect([longOverdue(card(2, 1), TODAY), longOverdue(card(3, 1), TODAY), longOverdue(card(32, 4), TODAY), longOverdue(card(33, 4), TODAY)]).toEqual([false, true, false, true]);
  });
});

describe("where the student is in the lessons", () => {
  const read = (id: string, at: number): UnitProgress => ({ [id]: { questions: {}, readAt: at, openedAt: at } });
  it("goes on from the lesson studied last, then to what was passed over, then to nothing", () => {
    expect(nextLesson({})?.section.id).toBe("bake.flour.what");
    expect(lastStudied({})).toBeNull();
    const second = { rise: { "rise.dough.why": { questions: {}, openedAt: 5 } } } as Record<string, UnitProgress>;
    expect(lastStudied(second)?.section.id).toBe("rise.dough.why");
    expect(nextLesson(second)?.section.id).toBe("rise.dough.why");
    expect([...studyMoments({ bake: read("bake.flour.what", 7) })]).toEqual([7, 7]);
    // Progress of a lesson that the course no longer has is not where the student is.
    expect(lastStudied({ gone: read("gone.lesson", 9) })).toBeNull();
  });
});
