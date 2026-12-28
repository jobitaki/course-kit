import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fc from "fast-check";
import {
  markOpened,
  markRead,
  MAX_ANSWER_LENGTH,
  mergeProgress,
  parseProgress,
  ProgressStore,
  recordAnswer,
  sameProgress,
  sectionProgress,
  serializeProgress,
  type QuestionResult,
  type SectionProgress,
  type UnitProgress,
} from "../src/app/progress.ts";
import type { Db, DocSnap } from "../src/platform/claude.ts";
import { makeFakeDb } from "../testing/support/fakeDb";

const time = fc.integer({ min: 0, max: 4e12 });
const idArb = fc.constantFrom("bake.flour.what", "bake.flour.kinds", "rise.dough.why", "constructor", "a_b");
const resultArb: fc.Arbitrary<QuestionResult> = fc.record({
  answer: fc.string({ maxLength: 40 }),
  rating: fc.constantFrom("had-it" as const, "partly" as const, "missed" as const),
  at: time,
});
const sectionArb: fc.Arbitrary<SectionProgress> = fc
  .record({
    openedAt: fc.option(time, { nil: undefined }),
    readAt: fc.option(time, { nil: undefined }),
    mark: fc.option(fc.record({ read: fc.boolean(), at: fc.oneof(time, fc.constantFrom(1, 2)) }), { nil: undefined }),
    questions: fc.dictionary(fc.constantFrom("q-a", "q-b", "q-c"), resultArb),
  })
  .map((s) => {
    const out: SectionProgress = { questions: s.questions };
    if (s.openedAt !== undefined) out.openedAt = s.openedAt;
    if (s.readAt !== undefined) out.readAt = s.readAt;
    if (s.mark) out.mark = s.mark;
    return out;
  });
const progressArb: fc.Arbitrary<UnitProgress> = fc.dictionary(idArb, sectionArb);

const PATH = "data/users/u_me/bread/progress/unit0";
const result = (answer: string, at: number, rating: QuestionResult["rating"] = "partly"): QuestionResult => ({ answer, rating, at });

describe("progress data", () => {
  it("round-trips any progress through the stored document", async () => {
    await fc.assert(
      fc.property(progressArb, time, (p, now) => {
        const doc = JSON.parse(JSON.stringify(serializeProgress(p, now)));
        expect(parseProgress(doc)).toEqual(p);
        expect(doc.v).toBe(1);
      }),
    );
  });

  it("stores ids as values in lists, never as keys", () => {
    const doc = serializeProgress(recordAnswer(markRead({}, "bake.flour.what", 5), "bake.flour.what", "q-a", result("mine", 9)), 10);
    expect(doc).toEqual({
      v: 1,
      updatedAt: 10,
      sections: [{ id: "bake.flour.what", openedAt: 5, readAt: 5, mark: { read: true, at: 5 } }],
      questions: [{ section: "bake.flour.what", id: "q-a", answer: "mine", rating: "partly", at: 9 }],
    });
  });

  it("merges without losing anything, in any order, any number of times", async () => {
    await fc.assert(
      fc.property(progressArb, progressArb, progressArb, (a, b, c) => {
        expect(mergeProgress(a, b)).toEqual(mergeProgress(b, a));
        expect(mergeProgress(a, a)).toEqual(a);
        expect(mergeProgress(mergeProgress(a, b), c)).toEqual(mergeProgress(a, mergeProgress(b, c)));
        const m = mergeProgress(a, b);
        for (const side of [a, b])
          for (const [id, s] of Object.entries(side)) {
            const got = sectionProgress(m, id);
            if (s.openedAt !== undefined) expect(got.openedAt).toBeLessThanOrEqual(s.openedAt);
            if (s.readAt !== undefined) expect(got.readAt).toBeLessThanOrEqual(s.readAt);
            if (s.mark) expect(got.mark!.at).toBeGreaterThanOrEqual(s.mark.at);
            for (const [q, r] of Object.entries(s.questions)) expect(got.questions[q]!.at).toBeGreaterThanOrEqual(r.at);
          }
      }),
    );
  });

  it("keeps the later answer to a question when two views disagree", () => {
    const a = recordAnswer({}, "s", "q-a", result("old", 1, "missed"));
    const b = recordAnswer({}, "s", "q-a", result("new", 2, "had-it"));
    expect(mergeProgress(a, b).s!.questions["q-a"]).toEqual(result("new", 2, "had-it"));
    expect(mergeProgress(b, a).s!.questions["q-a"]).toEqual(result("new", 2, "had-it"));
  });

  it("returns the same object when a change changes nothing, so nothing is written", () => {
    const opened = markOpened({}, "s", 1);
    expect(markOpened(opened, "s", 2)).toBe(opened);
    const read = markRead(opened, "s", 3);
    expect(read.s).toEqual({ openedAt: 1, readAt: 3, mark: { read: true, at: 3 }, questions: {} });
    expect(markRead(read, "s", 4)).toBe(read);
    const answered = recordAnswer(read, "s", "q-a", result("x", 5));
    expect(recordAnswer(answered, "s", "q-a", result("x", 5))).toBe(answered);
    expect(recordAnswer(answered, "s", "q-a", result("y", 6))).not.toBe(answered);
    expect(recordAnswer({}, "s", "q-a", result("z".repeat(MAX_ANSWER_LENGTH + 50), 1)).s!.questions["q-a"]!.answer).toHaveLength(MAX_ANSWER_LENGTH);
    expect(sameProgress(answered, JSON.parse(JSON.stringify(answered)))).toBe(true);
    expect(sameProgress(answered, read)).toBe(false);
  });

  it("drops stored data that is not well-formed, entry by entry", async () => {
    for (const junk of [null, 3, "x", [], {}, { v: 2, sections: [{ id: "s", openedAt: 1 }] }, { v: 1, sections: "no", questions: 7 }]) expect(parseProgress(junk)).toEqual({});
    const doc = {
      v: 1,
      sections: [null, 4, { id: "ok", openedAt: 3, readAt: "soon" }, { id: "__proto__", openedAt: 1 }, { id: "bad id!", openedAt: 1 }, { id: "neg", openedAt: -1, mark: { read: "yes", at: 3 } }, { openedAt: 1 }],
      questions: [
        { section: "ok", id: "q-a", answer: "fine", rating: "partly", at: 4 },
        { section: "ok", id: "q-b", answer: "x", rating: "perfect", at: 4 },
        { section: "ok", id: "q-c", answer: 12, rating: "partly", at: 4 },
        { section: "ok", id: "q-d", answer: "x", rating: "partly", at: Infinity },
        { section: "__proto__", id: "q-a", answer: "x", rating: "partly", at: 4 },
        { section: "other", id: "q-a", answer: "y".repeat(MAX_ANSWER_LENGTH + 1), rating: "missed", at: 1 },
        "junk",
      ],
    };
    const p = parseProgress(doc);
    expect(Object.keys(p).sort()).toEqual(["neg", "ok", "other"]);
    expect(p.ok).toEqual({ openedAt: 3, questions: { "q-a": result("fine", 4) } });
    expect(p.neg).toEqual({ questions: {} });
    expect(p.other!.questions["q-a"]!.answer).toHaveLength(MAX_ANSWER_LENGTH);
    expect(({} as Record<string, unknown>).openedAt).toBeUndefined();
    await fc.assert(fc.property(fc.anything(), (x) => void expect(() => parseProgress(x)).not.toThrow()));
    await fc.assert(fc.property(fc.anything(), (x) => void expect(parseProgress(serializeProgress(parseProgress({ v: 1, sections: x, questions: x }), 0))).toEqual(parseProgress({ v: 1, sections: x, questions: x }))));
  });
});

/** A fake db whose reads and writes can be counted, delayed or made to fail. */
function instrument(store = new Map<string, Record<string, unknown>>()) {
  const inner = makeFakeDb(store);
  const state = { gets: 0, sets: 0, active: 0, maxActive: 0, failGets: 0, failSets: 0, setDelay: 0, cachedEmpty: false, hangSets: false };
  const db: Db = {
    collection: inner.collection,
    doc: (path) => {
      const ref = inner.doc(path);
      const wrap = (r: typeof ref): typeof ref => ({
        ...r,
        get: async (): Promise<DocSnap> => {
          state.gets += 1;
          if (state.failGets > 0) {
            state.failGets -= 1;
            throw new Error("offline");
          }
          const snap = await r.get();
          return { ...snap, metadata: { fromCache: state.cachedEmpty, hasPendingWrites: false }, exists: state.cachedEmpty ? false : snap.exists };
        },
        set: async (data) => {
          state.sets += 1;
          state.active += 1;
          state.maxActive = Math.max(state.maxActive, state.active);
          try {
            if (state.hangSets) await new Promise(() => {});
            if (state.setDelay) await new Promise((r2) => setTimeout(r2, state.setDelay));
            if (state.failSets > 0) {
              state.failSets -= 1;
              throw new Error("write failed");
            }
            await r.set(data);
          } finally {
            state.active -= 1;
          }
        },
        collection: (name) => {
          const c = r.collection(name);
          return { ...c, doc: (id) => wrap(c.doc(id)) };
        },
      });
      return wrap(ref);
    },
  };
  return { db, store, state };
}

describe("progress store", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const settle = (ms = 5000) => vi.advanceTimersByTimeAsync(ms);
  const make = () => new ProgressStore(["unit0"], { now: () => 100, debounceMs: 500, retryMs: 1000, reloadMs: [2000] });
  const open = (store: ProgressStore, section = "s1") => store.change("unit0", (p, now) => markOpened(p, section, now));

  it("writes nothing when the page only loads", async () => {
    const { db, state } = instrument();
    const store = make();
    expect(store.snapshot().load).toBe("waiting");
    store.connect(db, "u_me");
    store.connect(db, "u_me");
    await settle();
    expect(store.snapshot().load).toBe("loaded");
    expect(state).toMatchObject({ gets: 1, sets: 0 });
    store.change("unit0", (p) => p); // a change that changes nothing
    await settle();
    expect(state.sets).toBe(0);
  });

  it("saves a change under the viewer's private subtree and reads it back in a new session", async () => {
    const { db, store: docs, state } = instrument();
    const store = make();
    store.connect(db, "u_me");
    await settle();
    open(store);
    store.change("unit0", (p) => recordAnswer(p, "s1", "q-a", result("my words", 50, "had-it")));
    expect(store.snapshot().unsaved).toBe(true);
    await settle();
    expect([...docs.keys()]).toEqual([PATH]);
    expect(state.sets).toBe(1);
    expect(store.snapshot()).toMatchObject({ unsaved: false, saveFailed: false });

    const again = make();
    again.connect(instrument(docs).db, "u_me");
    await settle();
    expect(again.snapshot().units.unit0).toEqual({ s1: { openedAt: 100, questions: { "q-a": result("my words", 50, "had-it") } } });
    const other = make();
    other.connect(instrument(docs).db, "u_other");
    await settle();
    expect(other.snapshot().units.unit0).toEqual({});
  });

  it("gathers a burst of changes into one write, one write at a time", async () => {
    const { db, store: docs, state } = instrument();
    state.setDelay = 800; // longer than the debounce, so a second flush comes due while the first write is in flight
    const store = make();
    store.connect(db, "u_me");
    await settle();
    for (let i = 0; i < 20; i++) {
      open(store, `s${i}`);
      await vi.advanceTimersByTimeAsync(20);
    }
    await vi.advanceTimersByTimeAsync(600); // the write is now in flight
    open(store, "during-write-1");
    open(store, "during-write-2");
    await settle();
    expect(state.sets).toBe(2);
    expect(state.maxActive).toBe(1);
    expect(Object.keys(parseProgress(docs.get(PATH)))).toHaveLength(22);
  });

  it("merges what was stored with what changed before storage connected", async () => {
    const earlier = recordAnswer(markRead({}, "old", 7), "old", "q-a", result("from last week", 8));
    const { db, store: docs, state } = instrument(new Map([[PATH, serializeProgress(earlier, 9)]]));
    const store = make();
    open(store, "new"); // storage is not here yet
    await settle();
    expect(state).toMatchObject({ gets: 0, sets: 0 });
    expect(store.snapshot()).toMatchObject({ load: "waiting", unsaved: true });

    store.connect(db, "u_me");
    await settle();
    const stored = parseProgress(docs.get(PATH));
    expect(stored.old).toEqual(earlier.old);
    expect(stored.new).toEqual({ openedAt: 100, questions: {} });
    expect(store.snapshot().units.unit0).toEqual(stored);
    expect(state.sets).toBe(1);
  });

  it("does not write while the stored document cannot be read, and does not lose it afterwards", async () => {
    const earlier = markRead({}, "old", 7);
    const { db, store: docs, state } = instrument(new Map([[PATH, serializeProgress(earlier, 9)]]));
    state.failGets = 2; // the first read and the one automatic retry
    const store = make();
    store.connect(db, "u_me");
    open(store, "new");
    await settle(1500);
    expect(store.snapshot().load).toBe("failed");
    await settle(10_000);
    expect(state.sets).toBe(0);
    expect(parseProgress(docs.get(PATH))).toEqual(earlier);

    store.retry();
    await settle();
    expect(store.snapshot()).toMatchObject({ load: "loaded", unsaved: false });
    expect(Object.keys(parseProgress(docs.get(PATH))).sort()).toEqual(["new", "old"]);
  });

  it("does not take an empty offline copy to mean nothing is stored", async () => {
    const earlier = markRead({}, "old", 7);
    const { db, store: docs, state } = instrument(new Map([[PATH, serializeProgress(earlier, 9)]]));
    state.cachedEmpty = true;
    const store = make();
    store.connect(db, "u_me");
    open(store, "new");
    await settle(10_000);
    expect(state.sets).toBe(0);
    expect(store.snapshot().load).toBe("failed");
    state.cachedEmpty = false;
    open(store, "newer"); // a new change is a reason to try reading again
    await settle();
    expect(Object.keys(parseProgress(docs.get(PATH))).sort()).toEqual(["new", "newer", "old"]);
  });

  it("retries a failed write once, then reports it and keeps the change for later", async () => {
    const { db, store: docs, state } = instrument();
    const store = make();
    store.connect(db, "u_me");
    await settle();
    state.failSets = 1;
    open(store, "a");
    await settle();
    expect(state.sets).toBe(2);
    expect(store.snapshot().saveFailed).toBe(false);
    expect(Object.keys(parseProgress(docs.get(PATH)))).toEqual(["a"]);

    state.failSets = 2;
    open(store, "b");
    await settle();
    expect(store.snapshot()).toMatchObject({ saveFailed: true, unsaved: true });
    expect(Object.keys(parseProgress(docs.get(PATH)))).toEqual(["a"]);
    store.retry();
    await settle();
    expect(store.snapshot()).toMatchObject({ saveFailed: false, unsaved: false });
    expect(Object.keys(parseProgress(docs.get(PATH))).sort()).toEqual(["a", "b"]);
  });

  it("keeps progress in memory when there is no storage", async () => {
    const store = make();
    store.unavailable();
    open(store);
    await settle();
    expect(store.snapshot()).toMatchObject({ load: "off", units: { unit0: { s1: { openedAt: 100, questions: {} } } } });
  });

  it("tells its listeners about changes and ignores units it does not know", async () => {
    const store = make();
    let calls = 0;
    const stop = store.subscribe(() => (calls += 1));
    const before = store.snapshot();
    expect(store.snapshot()).toBe(before);
    open(store);
    expect(calls).toBe(1);
    expect(store.snapshot()).not.toBe(before);
    store.change("unit9", (p, now) => markOpened(p, "x", now));
    expect(calls).toBe(1);
    stop();
    open(store, "s2");
    expect(calls).toBe(1);
    store.dispose();
    await settle();
  });

  it("keeps what another tab wrote: the document is read again before every write", async () => {
    const { db, store: docs } = instrument();
    const [a, b] = [make(), make()];
    a.connect(db, "u_me");
    b.connect(db, "u_me");
    await settle(); // both have read the (empty) document
    a.change("unit0", (p) => recordAnswer(p, "s1", "q-1", result("from tab A", 10)));
    await settle();
    b.change("unit0", (p) => recordAnswer(p, "s1", "q-2", result("from tab B", 20)));
    await settle();
    expect(Object.keys(parseProgress(docs.get(PATH)).s1!.questions).sort()).toEqual(["q-1", "q-2"]);
    // Tab B also shows what tab A did, once it has looked.
    expect(Object.keys(b.snapshot().units.unit0!.s1!.questions).sort()).toEqual(["q-1", "q-2"]);
    a.change("unit0", (p) => recordAnswer(p, "s1", "q-3", result("A again", 30)));
    await settle();
    expect(Object.keys(parseProgress(docs.get(PATH)).s1!.questions).sort()).toEqual(["q-1", "q-2", "q-3"]);
  });

  it("does not write when the read before a write fails, and reports it", async () => {
    const earlier = markRead({}, "old", 7);
    const { db, store: docs, state } = instrument(new Map([[PATH, serializeProgress(earlier, 9)]]));
    const store = make();
    store.connect(db, "u_me");
    await settle();
    state.failGets = 2;
    open(store, "new");
    await settle();
    expect(state.sets).toBe(0);
    expect(store.snapshot()).toMatchObject({ saveFailed: true, unsaved: true });
    store.retry();
    await settle();
    expect(Object.keys(parseProgress(docs.get(PATH))).sort()).toEqual(["new", "old"]);
    expect(store.snapshot()).toMatchObject({ saveFailed: false, unsaved: false });
  });

  it("gives up on a write that never settles, says so, and can write later changes", async () => {
    const { db, store: docs, state } = instrument();
    const store = new ProgressStore(["unit0"], { now: () => 100, debounceMs: 500, retryMs: 1000, reloadMs: [2000] }); // the default 15 s limit
    store.connect(db, "u_me");
    await settle();
    state.hangSets = true;
    open(store, "a");
    await settle(10_000);
    expect(store.snapshot()).toMatchObject({ saveFailed: false, unsaved: true });
    await settle(30_000); // the write and its one retry have both timed out
    expect(store.snapshot()).toMatchObject({ saveFailed: true, unsaved: true });
    state.hangSets = false;
    open(store, "b");
    await settle();
    expect(store.snapshot()).toMatchObject({ saveFailed: false, unsaved: false });
    expect(Object.keys(parseProgress(docs.get(PATH))).sort()).toEqual(["a", "b"]);
  });

  it("writes at once when asked to, without waiting out the pause", async () => {
    const { db, store: docs, state } = instrument();
    const store = make();
    store.connect(db, "u_me");
    await settle();
    open(store, "a");
    await vi.advanceTimersByTimeAsync(10);
    expect(state.sets).toBe(0);
    store.flushNow();
    await vi.advanceTimersByTimeAsync(10);
    expect(Object.keys(parseProgress(docs.get(PATH)))).toEqual(["a"]);
    await settle();
    expect(state.sets).toBe(1);
    store.flushNow(); // nothing pending: nothing written
    await settle();
    expect(state.sets).toBe(1);
  });

  it("survives a stored document full of junk", async () => {
    const { db, store: docs } = instrument(new Map<string, Record<string, unknown>>([[PATH, { v: 1, sections: [{ id: "<script>" }, 7], questions: "x" }]]));
    const store = make();
    store.connect(db, "u_me");
    await settle();
    expect(store.snapshot()).toMatchObject({ load: "loaded", units: { unit0: {} } });
    open(store);
    await settle();
    expect(Object.keys(parseProgress(docs.get(PATH)))).toEqual(["s1"]);
  });
});
