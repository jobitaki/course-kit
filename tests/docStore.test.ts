// The storage rules of `DocStore`, which keeps review cards and exams: no
// write on load, read and merge before every write, one write at a time,
// timeouts, and no trust in a failed or offline read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocStore, isDocId, type DocSpec } from "../src/app/docStore.ts";
import type { Db, DocRef } from "../src/platform/claude.ts";
import { makeFakeDb } from "../testing/support/fakeDb";

/** A toy document: a set of words. Merging is the union. */
type Words = string[];
const SPEC: DocSpec<Words> = {
  collection: (db, uid) => db.doc(`data/users/${uid}/bread`).collection("words"),
  parse: (_id, data) => {
    const d = data as { v?: unknown; words?: unknown } | null;
    return d && d.v === 1 && Array.isArray(d.words) && d.words.every((w) => typeof w === "string") ? ([...d.words].sort() as Words) : null;
  },
  serialize: (w) => ({ v: 1, words: [...w] }),
  merge: (a, b) => [...new Set([...a, ...b])].sort(),
  same: (a, b) => a.join("|") === b.join("|"),
};
const PATH = (id: string) => `data/users/u_me/bread/words/${id}`;
const add = (word: string) => (cur: Words | undefined) => (cur?.includes(word) ? cur : [...(cur ?? []), word].sort());

function instrument(initial?: Map<string, Record<string, unknown>>) {
  const fake = makeFakeDb(initial);
  const state = { gets: 0, lists: 0, sets: 0, active: 0, maxActive: 0, failGets: 0, failLists: 0, failSets: 0, hangSets: false, cachedEmpty: false, cachedList: false, setDelay: 0 };
  const wrap = (r: DocRef): DocRef => ({
    ...r,
    get: async () => {
      state.gets += 1;
      if (state.failGets > 0) {
        state.failGets -= 1;
        throw new Error("read failed");
      }
      if (state.cachedEmpty) return { id: r.id, exists: false, data: () => undefined, metadata: { fromCache: true, hasPendingWrites: false } };
      return r.get();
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
  });
  const db: Db = {
    collection: fake.collection,
    doc: (path) => {
      const root = fake.doc(path);
      return {
        ...root,
        collection: (name) => {
          const c = root.collection(name);
          return {
            doc: (id) => wrap(c.doc(id)),
            get: async () => {
              state.lists += 1;
              if (state.failLists > 0) {
                state.failLists -= 1;
                throw new Error("list failed");
              }
              if (state.cachedList) return { docs: [], metadata: { fromCache: true, hasPendingWrites: false } };
              return c.get();
            },
          };
        },
      };
    },
  };
  return { db, docs: fake.store, state };
}

describe("document store", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const settle = (ms = 5000) => vi.advanceTimersByTimeAsync(ms);
  const make = (opts = {}) => new DocStore(SPEC, { now: () => 100, debounceMs: 300, retryMs: 1000, reloadMs: [2000], ...opts });
  const words = (docs: Map<string, Record<string, unknown>>, id: string) => SPEC.parse(id, docs.get(PATH(id)));

  it("writes nothing when the page only loads, and shows what is stored", async () => {
    const { db, docs, state } = instrument(new Map([[PATH("a"), { v: 1, words: ["old"] }], [PATH("junk"), { v: 7 }]]));
    const store = make();
    expect(store.snapshot().load).toBe("waiting");
    store.connect(db, "u_me");
    store.connect(db, "u_me");
    await settle();
    expect(store.snapshot()).toMatchObject({ load: "loaded", cachedOnly: false, unsaved: false, items: { a: ["old"] } });
    expect(Object.keys(store.snapshot().items)).toEqual(["a"]); // the junk document is not a document
    expect(state).toMatchObject({ lists: 1, sets: 0 });
    store.change("a", (cur) => cur); // a change that changes nothing
    store.change("b", () => undefined);
    await settle();
    expect(state.sets).toBe(0);
    expect(docs.size).toBe(2);
  });

  it("writes a change to its own document, after reading that document again", async () => {
    const { db, docs, state } = instrument(new Map([[PATH("a"), { v: 1, words: ["old"] }]]));
    const store = make();
    store.connect(db, "u_me");
    await settle();
    store.change("a", add("new"));
    store.change("b", add("first"));
    expect(store.snapshot().unsaved).toBe(true);
    await settle();
    expect(words(docs, "a")).toEqual(["new", "old"]);
    expect(words(docs, "b")).toEqual(["first"]);
    expect(state).toMatchObject({ gets: 2, sets: 2 });
    expect(store.snapshot()).toMatchObject({ unsaved: false, saveFailed: false });
  });

  it("gathers a burst of changes into one write, one write at a time per document", async () => {
    const { db, docs, state } = instrument();
    const store = make();
    store.connect(db, "u_me");
    await settle();
    state.setDelay = 400;
    for (const w of ["a", "b", "c"]) store.change("doc", add(w));
    await settle(500); // the first write is under way
    store.change("doc", add("d"));
    await settle();
    expect(words(docs, "doc")).toEqual(["a", "b", "c", "d"]);
    expect(state.sets).toBe(2);
    expect(state.maxActive).toBe(1);
  });

  it("keeps what another tab wrote: the document is read again before every write", async () => {
    const { db, docs } = instrument();
    const [a, b] = [make(), make()];
    a.connect(db, "u_me");
    b.connect(db, "u_me");
    await settle();
    a.change("doc", add("from-a"));
    await settle();
    b.change("doc", add("from-b"));
    await settle();
    expect(words(docs, "doc")).toEqual(["from-a", "from-b"]);
    expect(b.snapshot().items.doc).toEqual(["from-a", "from-b"]);
  });

  it("writes what changed before storage connected, merged with what was stored", async () => {
    const { db, docs } = instrument(new Map([[PATH("doc"), { v: 1, words: ["stored"] }]]));
    const store = make();
    store.change("doc", add("early"));
    await settle();
    expect(docs.size).toBe(1);
    store.connect(db, "u_me");
    await settle();
    expect(words(docs, "doc")).toEqual(["early", "stored"]);
  });

  it("does not write when the read before the write fails, says so, and loses nothing", async () => {
    const { db, docs, state } = instrument(new Map([[PATH("doc"), { v: 1, words: ["stored"] }]]));
    const store = make();
    store.connect(db, "u_me");
    await settle();
    state.failGets = 2;
    store.change("doc", add("new"));
    await settle();
    expect(state.sets).toBe(0);
    expect(store.snapshot()).toMatchObject({ saveFailed: true, unsaved: true });
    store.retry();
    await settle();
    expect(words(docs, "doc")).toEqual(["new", "stored"]);
    expect(store.snapshot()).toMatchObject({ saveFailed: false, unsaved: false });
  });

  it("does not take an empty offline copy to mean nothing is stored", async () => {
    const { db, docs, state } = instrument(new Map([[PATH("doc"), { v: 1, words: ["stored"] }]]));
    state.cachedEmpty = true;
    state.cachedList = true;
    const store = make();
    store.connect(db, "u_me");
    await settle(1000);
    // The offline copy answered the first look: shown as such, and asked again.
    expect(store.snapshot()).toMatchObject({ load: "loaded", cachedOnly: true });
    store.change("doc", add("new"));
    await settle(10_000);
    expect(state.sets).toBe(0);
    expect(docs.get(PATH("doc"))).toEqual({ v: 1, words: ["stored"] });
    expect(store.snapshot()).toMatchObject({ saveFailed: true });
    state.cachedEmpty = false;
    state.cachedList = false;
    store.retry();
    await settle();
    expect(words(docs, "doc")).toEqual(["new", "stored"]);
  });

  it("says so when the collection cannot be read, tries again, and still never overwrites", async () => {
    const { db, docs, state } = instrument(new Map([[PATH("doc"), { v: 1, words: ["stored"] }]]));
    state.failLists = 1;
    const store = make();
    store.connect(db, "u_me");
    await settle(500);
    expect(store.snapshot().load).toBe("failed");
    await settle(3000); // the retry
    expect(store.snapshot()).toMatchObject({ load: "loaded", items: { doc: ["stored"] } });
    expect(state.sets).toBe(0);
    expect(docs.size).toBe(1);
  });

  it("gives up on a read or write that never settles after 15 seconds, and can write later", async () => {
    const { db, docs, state } = instrument();
    const store = make();
    store.connect(db, "u_me");
    await settle();
    state.hangSets = true;
    store.change("doc", add("a"));
    await settle(10_000);
    expect(store.snapshot()).toMatchObject({ saveFailed: false, unsaved: true });
    await settle(30_000);
    expect(store.snapshot()).toMatchObject({ saveFailed: true, unsaved: true });
    state.hangSets = false;
    store.change("doc", add("b"));
    await settle();
    expect(words(docs, "doc")).toEqual(["a", "b"]);
    expect(store.snapshot()).toMatchObject({ saveFailed: false, unsaved: false });
  });

  it("retries a failed write once before reporting it", async () => {
    const { db, docs, state } = instrument();
    const store = make();
    store.connect(db, "u_me");
    await settle();
    state.failSets = 1;
    store.change("doc", add("a"));
    await settle();
    expect(words(docs, "doc")).toEqual(["a"]);
    expect(store.snapshot().saveFailed).toBe(false);
  });

  it("writes at once when asked to", async () => {
    const { db, docs } = instrument();
    const store = make({ debounceMs: 60_000 });
    store.connect(db, "u_me");
    await settle();
    store.change("doc", add("a"));
    await settle(1000);
    expect(docs.size).toBe(0);
    store.flushNow();
    await settle(100);
    expect(words(docs, "doc")).toEqual(["a"]);
  });

  it("keeps everything in memory when there is no storage, and tells its listeners", async () => {
    const store = make();
    let calls = 0;
    const off = store.subscribe(() => (calls += 1));
    store.unavailable();
    expect(store.snapshot().load).toBe("off");
    store.change("doc", add("a"));
    await settle();
    expect(store.snapshot()).toMatchObject({ items: { doc: ["a"] }, load: "off" });
    expect(calls).toBeGreaterThanOrEqual(2);
    off();
    store.dispose();
  });

  it("never has two writes of one document under way, however often it is asked to write", async () => {
    const { db, docs, state } = instrument();
    const store = make();
    store.connect(db, "u_me");
    await settle();
    state.setDelay = 400;
    store.change("doc", add("a"));
    store.flushNow();
    await settle(100); // the first write has been sent and has not come back
    expect(state.active).toBe(1);
    // Hiding the page, handing in an exam and a retry all ask for a write at once.
    store.change("doc", add("b"));
    store.flushNow();
    store.retry();
    store.change("doc", add("c"));
    store.flushNow();
    await settle(100);
    expect(state.active).toBe(1);
    await settle();
    expect(state.maxActive).toBe(1);
    expect(words(docs, "doc")).toEqual(["a", "b", "c"]);
    expect(state.sets).toBe(2);
  });

  it("asks the store again after a load that only the offline copy answered", async () => {
    const { db, state } = instrument(new Map([[PATH("doc"), { v: 1, words: ["stored"] }]]));
    state.cachedList = true;
    const store = make({ reloadMs: [2000] });
    store.connect(db, "u_me");
    await settle(500);
    expect(store.snapshot()).toMatchObject({ load: "loaded", cachedOnly: true, items: {} });
    expect(state.lists).toBe(1);
    // The store is back before the second look, which comes by itself.
    state.cachedList = false;
    await settle(2500);
    expect(state.lists).toBe(2);
    expect(store.snapshot()).toMatchObject({ load: "loaded", cachedOnly: false, items: { doc: ["stored"] } });
    expect(state.sets).toBe(0);
  });

  it("reads again on request, says whether the store itself answered, and never writes for it", async () => {
    const { db, docs, state } = instrument(new Map([[PATH("a"), { v: 1, words: ["old"] }]]));
    const store = make({ reloadMs: [] });
    // Before storage is known nothing can be said; with no storage at all, memory is everything there is.
    expect(await store.refresh()).toBe(false);
    store.connect(db, "u_me");
    await settle();
    // Another tab writes; this one hears of it only when it looks again.
    docs.set(PATH("a"), { v: 1, words: ["old", "other-tab"] });
    docs.set(PATH("b"), { v: 1, words: ["new-doc"] });
    expect(store.snapshot().items).toEqual({ a: ["old"] });
    let seen = false;
    const off = store.subscribe(() => (seen = true));
    const sure = store.refresh();
    await settle();
    expect(await sure).toBe(true);
    expect(store.snapshot().items).toEqual({ a: ["old", "other-tab"], b: ["new-doc"] });
    expect(seen).toBe(true);
    expect(store.snapshot().load).toBe("loaded");
    off();
    // A read that fails, or that only the offline copy answers, is not the store's word. What is in memory stays.
    state.failLists = 1;
    const failed = store.refresh();
    await settle();
    expect(await failed).toBe(false);
    expect(store.snapshot()).toMatchObject({ load: "loaded", items: { a: ["old", "other-tab"], b: ["new-doc"] } });
    state.cachedList = true;
    const cached = store.refresh();
    await settle();
    expect(await cached).toBe(false);
    expect(store.snapshot().cachedOnly).toBe(true);
    // "Try again" asks again after an answer from the offline copy, not only after a failure.
    state.cachedList = false;
    const lists = state.lists;
    store.retry();
    await settle();
    expect(state.lists).toBe(lists + 1);
    expect(store.snapshot().cachedOnly).toBe(false);
    expect(state.sets).toBe(0);
    const none = new DocStore(SPEC);
    none.unavailable();
    expect(await none.refresh()).toBe(true);
  });

  it("only uses document names that are safe", () => {
    for (const ok of ["bake", "x-bake_flour_what--x-a", "t-tm1abc"]) expect(isDocId(ok)).toBe(true);
    for (const bad of ["", "a/b", "a.b", "..", "__x__/", " a", 5, null]) expect(isDocId(bad), String(bad)).toBe(false);
    const store = make();
    store.change("a/b", add("x"));
    expect(store.snapshot().items).toEqual({});
  });
});
