// The two small documents about review: the daily limit, and what holds for a day.
import { describe, expect, it } from "vitest";
import { addDays, today } from "../src/app/clock";
import { addTime, askFor, chooseLimit, emptyLog, keepLimitCopy, laterLimit, LIMIT_DOC_ID, LIMIT_SPEC, LOG_DOC_ID, LOG_SPEC, logOn, MAX_TIMES, meetAgain, mergeLog, NO_LIMIT_CHOICE, readLimitCopy } from "../src/app/reviewLog";

const box = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe("the daily limit", () => {
  it("is the later choice, wherever it was made, and round-trips", () => {
    const [five, none] = [chooseLimit(5, 100, NO_LIMIT_CHOICE), chooseLimit(null, 50, { limit: 5, at: 100 })];
    expect(none).toEqual({ limit: null, at: 101 });
    expect(laterLimit(five, none)).toBe(none);
    expect(laterLimit(none, five)).toBe(none);
    expect(laterLimit({ limit: null, at: 7 }, { limit: 5, at: 7 })).toEqual(laterLimit({ limit: 5, at: 7 }, { limit: null, at: 7 }));
    for (const c of [five, none]) expect(LIMIT_SPEC.parse(LIMIT_DOC_ID, LIMIT_SPEC.serialize(c, 1))).toEqual(c);
    for (const bad of [null, {}, { v: 1, limit: 0, at: 1 }, { v: 1, limit: 2.5, at: 1 }, { v: 1, limit: 5 }, { v: 1, at: 5 }]) expect(LIMIT_SPEC.parse(LIMIT_DOC_ID, bad)).toBeNull();
    expect(LIMIT_SPEC.parse("look", { v: 1, limit: 5, at: 1 })).toBeNull();
  });
  it("is kept in the browser, and an earlier one does not replace it", () => {
    const b = box();
    expect(readLimitCopy(b)).toEqual(NO_LIMIT_CHOICE);
    keepLimitCopy(NO_LIMIT_CHOICE, b);
    expect(b.m.size).toBe(0);
    keepLimitCopy({ limit: null, at: 9 }, b);
    keepLimitCopy({ limit: 5, at: 3 }, b);
    expect(readLimitCopy(b)).toEqual({ limit: null, at: 9 });
    expect(readLimitCopy(null)).toEqual(NO_LIMIT_CHOICE);
  });
});

describe("the log of a day", () => {
  const D = today();
  it("forgets yesterday's cards and keeps the times", () => {
    const l = addTime(meetAgain(askFor(emptyLog(D), ["a", "b", "a"]), "c"), "proof", 90.4, 5);
    expect(l).toEqual({ day: D, asked: ["a", "b"], again: ["c"], times: { proof: [{ at: 5, seconds: 90 }] } });
    expect(logOn(l, D)).toBe(l);
    expect(logOn(l, addDays(D, 1))).toEqual({ ...emptyLog(addDays(D, 1)), times: l.times });
    expect(logOn(undefined, D)).toEqual(emptyLog(D));
    expect(LOG_SPEC.parse(LOG_DOC_ID, LOG_SPEC.serialize(l, 1))).toEqual(l);
  });
  it("keeps the latest times, and none that says nothing", () => {
    let l = emptyLog(D);
    for (let i = 0; i < 20; i++) l = addTime(l, "quiz", 10 + i, i);
    expect(l.times.quiz).toHaveLength(MAX_TIMES);
    expect(l.times.quiz!.at(-1)).toEqual({ at: 19, seconds: 29 });
    expect(addTime(l, "quiz", 1, 50)).toBe(l);
    expect(addTime(l, "quiz", 7200, 50)).toBe(l);
    expect(addTime(emptyLog(D), "constructor", 9, 1).times).toEqual({ constructor: [{ at: 1, seconds: 9 }] });
  });
  it("merges two devices the same way round either way", () => {
    const a = addTime(askFor(emptyLog(D), ["a"]), "quiz", 20, 1);
    const b = addTime(meetAgain(emptyLog(D), "b"), "quiz", 30, 2);
    expect(mergeLog(a, b)).toEqual(mergeLog(b, a));
    expect(mergeLog(a, b)).toMatchObject({ asked: ["a"], again: ["b"], times: { quiz: [{ seconds: 20 }, { seconds: 30 }] } });
    const old = askFor(emptyLog(addDays(D, -1)), ["old"]);
    expect(mergeLog(old, b).asked).toEqual([]);
    expect(LOG_SPEC.same(mergeLog(old, b), mergeLog(b, old))).toBe(true);
  });
  it("trusts nothing that is stored", () => {
    for (const bad of [null, 5, {}, { v: 1 }, { v: 2, day: D }, { v: 1, day: "soon" }]) expect(LOG_SPEC.parse(LOG_DOC_ID, bad)).toBeNull();
    expect(LOG_SPEC.parse(LOG_DOC_ID, { v: 1, day: D, asked: ["ok", 5, "../x"], again: "no", times: [null, { kind: "quiz", at: 1, seconds: 1e9 }, { kind: "quiz", at: 1, seconds: 30 }] })).toEqual({ day: D, asked: ["ok"], again: [], times: { quiz: [{ at: 1, seconds: 30 }] } });
    // A day far ahead would outlast every change until then.
    expect(LOG_SPEC.parse(LOG_DOC_ID, { v: 1, day: "2999-01-01", asked: ["a"] })!.day < D).toBe(true);
  });
});
