// A set of small documents in one collection of the viewer's private subtree
// (review cards, one per card; exams, one per unit), kept in memory and looked
// after the same way `ProgressStore` looks after progress:
//   - nothing is written when the page loads, only when the student does something;
//   - a document is read again immediately before every write and merged with
//     what this page holds, so another tab or device never loses work;
//   - a read or write that does not settle in 15 seconds counts as failed;
//   - a read that fails, or that finds nothing but only in the browser's
//     offline copy, is not taken to mean "nothing stored": no write follows it;
//   - one write at a time per document, and a burst of changes is one write;
//   - with no storage, everything lives in memory until the page is closed.
// No React.
import type { CollectionRef, Db } from "../platform/claude";
import type { LoadStatus } from "./progress";

export interface DocSpec<T> {
  collection(db: Db, uid: string): CollectionRef;
  /** Stored data is untrusted: null for anything that is not well-formed. */
  parse(id: string, data: unknown): T | null;
  serialize(value: T, now: number): Record<string, unknown>;
  /** Two views of one document as one. The order must not matter, and merging twice must change nothing. */
  merge(a: T, b: T): T;
  same(a: T, b: T): boolean;
}

export interface DocsSnapshot<T> {
  items: Readonly<Record<string, T>>;
  load: LoadStatus;
  /** True when what was loaded is the browser's own copy, not confirmed by the store. */
  cachedOnly: boolean;
  saveFailed: boolean;
  unsaved: boolean;
}

export interface DocStoreOptions<T = unknown> {
  now?: () => number;
  debounceMs?: number;
  retryMs?: number;
  reloadMs?: number[];
  timeoutMs?: number;
  /**
   * Called with every document as it was found in the store, before it is
   * folded into what this page holds, and gives back what this page should
   * hold. For documents where "the later one wins" would lose something.
   */
  reconcile?: (id: string, stored: T, mine: T | undefined) => T | undefined;
  /** Called with what has just been written. */
  wrote?: (id: string, value: T) => void;
}

interface DocState<T> {
  data: T;
  dirty: boolean;
  writing: boolean;
  saveFailed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/;
export const isDocId = (x: unknown): x is string => typeof x === "string" && ID.test(x);

export class DocStore<T> {
  private docs = new Map<string, DocState<T>>();
  private store: { db: Db; uid: string } | null = null;
  private load: LoadStatus = "waiting";
  private cachedOnly = false;
  private reloads = 0;
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;
  /** The read of the whole collection that is under way, if one is. */
  private reading: Promise<boolean> | null = null;
  private listeners = new Set<() => void>();
  private cached: DocsSnapshot<T> | null = null;
  private readonly now: () => number;
  private readonly debounceMs: number;
  private readonly retryMs: number;
  private readonly reloadMs: number[];
  private readonly timeoutMs: number;

  constructor(
    private readonly spec: DocSpec<T>,
    private readonly opts: DocStoreOptions<T> = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.debounceMs = opts.debounceMs ?? 400;
    this.retryMs = opts.retryMs ?? 1500;
    this.reloadMs = opts.reloadMs ?? [2000, 6000, 15000];
    this.timeoutMs = opts.timeoutMs ?? 15000;
  }

  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };

  snapshot = (): DocsSnapshot<T> => {
    if (this.cached) return this.cached;
    const states = [...this.docs.values()];
    this.cached = {
      items: Object.fromEntries([...this.docs].map(([id, d]) => [id, d.data])),
      load: this.load,
      cachedOnly: this.cachedOnly,
      saveFailed: states.some((d) => d.saveFailed),
      unsaved: states.some((d) => d.dirty || d.writing),
    };
    return this.cached;
  };

  private changed(): void {
    this.cached = null;
    this.listeners.forEach((f) => f());
  }

  /** Storage is here: read the collection, then write whatever changed while it was away. */
  connect(db: Db, uid: string): void {
    if (this.store && this.store.db === db && this.store.uid === uid) return;
    this.store = { db, uid };
    void this.loadAll();
  }

  /** There is no storage in this view. */
  unavailable(): void {
    if (this.store) return;
    this.load = "off";
    this.changed();
  }

  /**
   * Applies a pure change to one document (`undefined` when it does not exist
   * yet). Nothing happens, and nothing is written, when the function returns
   * what it was given or `undefined`.
   */
  change(id: string, f: (cur: T | undefined, now: number) => T | undefined): void {
    if (!isDocId(id)) return;
    const d = this.docs.get(id);
    const next = f(d?.data, this.now());
    if (next === undefined || next === d?.data) return;
    if (d) {
      d.data = next;
      d.dirty = true;
    } else this.docs.set(id, { data: next, dirty: true, writing: false, saveFailed: false, timer: null });
    this.changed();
    this.schedule(id);
  }

  /** Tries again after a failed read or write. */
  retry(): void {
    if (this.load === "failed" || (this.load === "loaded" && this.cachedOnly)) {
      this.reloads = 0;
      void this.loadAll();
    }
    for (const [id, d] of this.docs) if (d.saveFailed || d.dirty) void this.flush(id);
  }

  /**
   * Reads the whole collection again and folds what it finds into memory:
   * what another tab or device wrote since. Resolves true when the answer is
   * the store's own word, false when the read failed or was answered only by
   * the browser's offline copy. With no storage there is nothing else to
   * know, and the answer is true. Never writes.
   */
  refresh(): Promise<boolean> {
    if (!this.store) return Promise.resolve(this.load === "off");
    return this.loadAll();
  }

  /** Writes pending changes now instead of after the usual pause. */
  flushNow(): void {
    for (const [id, d] of this.docs) {
      if (!d.dirty) continue;
      if (d.timer) clearTimeout(d.timer);
      d.timer = null;
      void this.flush(id);
    }
  }

  dispose(): void {
    for (const d of this.docs.values()) {
      if (d.timer) clearTimeout(d.timer);
      d.timer = null;
    }
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = null;
    this.listeners.clear();
  }

  private schedule(id: string): void {
    const d = this.docs.get(id)!;
    if (d.timer) clearTimeout(d.timer);
    d.timer = setTimeout(() => {
      d.timer = null;
      void this.flush(id);
    }, this.debounceMs);
  }

  private fold(id: string, stored: T): void {
    const d = this.docs.get(id);
    const mine = this.opts.reconcile?.(id, stored, d?.data) ?? d?.data;
    if (!d) {
      this.docs.set(id, { data: stored, dirty: false, writing: false, saveFailed: false, timer: null });
      this.changed();
      return;
    }
    const merged = this.spec.merge(stored, mine!);
    if (!this.spec.same(merged, d.data)) {
      d.data = merged;
      this.changed();
    }
  }

  /** Reads every document of the collection. Loading never writes. Resolves true when the store itself answered. */
  private loadAll(): Promise<boolean> {
    if (this.reading) return this.reading;
    const run = this.readAll().finally(() => {
      if (this.reading === run) this.reading = null;
    });
    this.reading = run;
    return run;
  }

  private async readAll(): Promise<boolean> {
    const store = this.store;
    if (!store) return false;
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = null;
    const first = this.load !== "loaded";
    if (first) {
      this.load = "loading";
      this.changed();
    }
    let ok = false;
    let fromCache = false;
    try {
      const snap = await within(this.spec.collection(store.db, store.uid).get(), this.timeoutMs);
      fromCache = snap.metadata?.fromCache === true;
      for (const doc of snap.docs) {
        if (!isDocId(doc.id)) continue;
        const value = this.spec.parse(doc.id, doc.data());
        if (value !== null) this.fold(doc.id, value);
      }
      ok = true;
    } catch {
      ok = false;
    }
    if (ok) {
      this.load = "loaded";
      this.cachedOnly = fromCache;
      if (!fromCache) this.reloads = 0;
    } else if (first) this.load = "failed";
    this.changed();
    // A failed read, or one answered only by the offline copy, is tried again a few times.
    if (!ok || fromCache) {
      const pause = this.reloadMs[this.reloads];
      if (pause !== undefined) {
        this.reloads += 1;
        this.reloadTimer = setTimeout(() => {
          this.reloadTimer = null;
          void this.loadAll();
        }, pause);
      }
    }
    for (const [id, d] of this.docs) if (d.dirty && !d.timer) void this.flush(id);
    return ok && !fromCache;
  }

  /** Reads one stored document and folds it into memory. False when the read failed, timed out, or proves nothing. */
  private async pull(id: string): Promise<boolean> {
    const store = this.store;
    if (!store) return false;
    try {
      const snap = await within(this.spec.collection(store.db, store.uid).doc(id).get(), this.timeoutMs);
      // "Nothing there" from the offline copy proves nothing about the real store.
      if (!snap.exists && snap.metadata?.fromCache === true) return false;
      if (snap.exists) {
        const value = this.spec.parse(id, snap.data());
        if (value !== null) this.fold(id, value);
      }
      return true;
    } catch {
      return false;
    }
  }

  private async push(id: string): Promise<boolean> {
    const d = this.docs.get(id)!;
    const store = this.store;
    if (!store) return false;
    if (!(await this.pull(id))) return false;
    d.dirty = false;
    const value = d.data;
    try {
      await within(this.spec.collection(store.db, store.uid).doc(id).set(this.spec.serialize(value, this.now())), this.timeoutMs);
      this.opts.wrote?.(id, value);
      return true;
    } catch {
      d.dirty = true;
      return false;
    }
  }

  private async flush(id: string): Promise<void> {
    const d = this.docs.get(id);
    if (!this.store || !d || !d.dirty || d.writing) return;
    d.writing = true;
    try {
      while (d.dirty) {
        let ok = await this.push(id);
        if (!ok) {
          await new Promise((r) => setTimeout(r, this.retryMs)); // one retry covers a passing outage
          ok = await this.push(id);
        }
        if (!ok) {
          d.dirty = true;
          d.saveFailed = true;
          this.changed();
          break;
        }
        d.saveFailed = false;
        this.changed();
      }
    } finally {
      d.writing = false;
      this.changed();
    }
  }
}

/** A promise that fails if `p` has not settled in time. */
export function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
