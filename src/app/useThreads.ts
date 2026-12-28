// The student's saved professor threads: loaded once storage and the viewer's
// id are known, saved one document per thread, and deleted on request.
import { useEffect, useRef, useState } from "react";
import type { Capabilities } from "../platform/capabilities";
import { deleteThread, loadThreads, saveThread, type Thread } from "../professor/threads";
import { within } from "./docStore";

/**
 * How long a save, a delete or a read of the saved questions may take before
 * it counts as failed, like every other store of the page. Without it a
 * request the network never answers would leave a note at "saving…" for good.
 * A test may shorten it.
 */
export const threadTimeoutMs = (): number => {
  const t = (globalThis as { __courseThreadTimeoutMs?: unknown }).__courseThreadTimeoutMs;
  return typeof t === "number" && t > 0 ? t : 15_000;
};

/**
 * What a later read of the store means for the list on the page. Threads the
 * store has and the page does not are added (asked in another tab). A thread
 * the page had as saved when the read began, and that the store itself (not
 * the browser's offline copy) no longer has, was deleted elsewhere and goes.
 * Anything not yet saved here, or deleted here, is left as the page has it.
 */
export function mergeReread(cur: readonly Thread[], stored: readonly Thread[], savedBefore: ReadonlySet<string>, deletedHere: ReadonlySet<string>, fromCache: boolean): Thread[] {
  const storedIds = new Set(stored.map((t) => t.id));
  const kept = cur.filter((t) => fromCache || storedIds.has(t.id) || !savedBefore.has(t.id));
  const have = new Set(kept.map((t) => t.id));
  const added = stored.filter((t) => !have.has(t.id) && !deletedHere.has(t.id));
  return added.length === 0 && kept.length === cur.length ? (cur as Thread[]) : [...kept, ...added].sort((a, b) => a.createdAt - b.createdAt);
}

export type LoadState = "waiting" | "loading" | "loaded" | "failed" | "off";
export type SaveState = "saving" | "saved" | "unsaved" | "failed" | "deleting";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Threads {
  all: Thread[];
  loadState: LoadState;
  /** True when what is shown is the browser's own copy, not confirmed by the store. */
  cachedOnly: boolean;
  /** True when storage has not answered after ten seconds. */
  slow: boolean;
  /** Set when a delete failed. */
  notice: string;
  saveState(id: string): SaveState | undefined;
  /** A few plain words on whether one thread is saved. */
  saveLabel(id: string): string;
  add(thread: Thread): void;
  retrySave(thread: Thread): void;
  /** Resolves true once the note is gone, also from storage. Never a silent no-op: a save in flight is waited for first. */
  remove(thread: Thread): Promise<boolean>;
  reload(): void;
}

export function useThreads(caps: Capabilities, announce: (text: string) => void): Threads {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("waiting");
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({});
  const [cachedOnly, setCachedOnly] = useState(false);
  const [slow, setSlow] = useState(false);
  const [notice, setNotice] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  // The write in flight for each thread, so a delete can follow it rather than race it.
  const writing = useRef(new Map<string, Promise<void>>());
  // Deleted here: never written again, and never brought back by a load that was already under way.
  const deleted = useRef(new Set<string>());
  // Saving reads the capabilities at the moment of the write, not at the moment
  // the question was asked: storage may connect long after the professor does.
  const capsRef = useRef(caps);
  capsRef.current = caps;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const saveStatesRef = useRef(saveStates);
  saveStatesRef.current = saveStates;

  const { db, uid, state } = caps;

  const persist = (thread: Thread): Promise<void> => {
    const { db: store, uid: me } = capsRef.current;
    const mark = (st: SaveState) => setSaveStates((cur) => (deleted.current.has(thread.id) || cur[thread.id] === "deleting" ? cur : { ...cur, [thread.id]: st }));
    if (deleted.current.has(thread.id)) return Promise.resolve();
    if (!store || !me) return Promise.resolve(mark("unsaved"));
    const busy = writing.current.get(thread.id);
    if (busy) return busy; // one write at a time per document
    mark("saving");
    const write = (async () => {
      try {
        try {
          await within(saveThread(store, me, thread), threadTimeoutMs());
        } catch {
          await wait(800 + Math.random() * 1200); // one retry covers a passing outage
          if (deleted.current.has(thread.id)) return;
          await within(saveThread(store, me, thread), threadTimeoutMs());
        }
        mark("saved");
      } catch {
        mark("failed");
      } finally {
        writing.current.delete(thread.id);
      }
    })();
    writing.current.set(thread.id, write);
    return write;
  };

  // Load saved threads once db and the viewer's id are both known, and save
  // anything that was asked before they were.
  useEffect(() => {
    if (state.db === "pending" || state.user === "pending") return;
    if (!db || !uid) {
      setLoadState("off");
      return;
    }
    for (const t of threadsRef.current) if (saveStatesRef.current[t.id] === "unsaved") void persist(t);

    let live = true;
    setLoadState("loading");
    within(loadThreads(db, uid), threadTimeoutMs())
      .then(({ threads: stored, fromCache }) => {
        if (!live) return;
        // Keep anything asked while the load was in flight.
        const kept = stored.filter((t) => !deleted.current.has(t.id));
        setThreads((cur) => [...kept, ...cur.filter((t) => !kept.some((s) => s.id === t.id))]);
        setSaveStates((cur) => ({ ...Object.fromEntries(kept.map((t) => [t.id, "saved" as const])), ...cur }));
        setCachedOnly(fromCache);
        setLoadState("loaded");
      })
      .catch(() => live && setLoadState("failed"));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, uid, state.db, state.user, loadAttempt]);

  // A question asked, or a note deleted, in another tab shows here when this tab is looked at again.
  const loaded = loadState === "loaded";
  useEffect(() => {
    if (!loaded || !db || !uid) return;
    let live = true;
    let last = 0;
    let busy = false;
    const look = () => {
      if (document.visibilityState !== "visible" || busy || Date.now() - last < 1500) return;
      last = Date.now();
      busy = true;
      const savedBefore = new Set(Object.entries(saveStatesRef.current).flatMap(([id, st]) => (st === "saved" ? [id] : [])));
      within(loadThreads(db, uid), threadTimeoutMs())
        .then(({ threads: stored, fromCache }) => {
          if (!live) return;
          setThreads((cur) => mergeReread(cur, stored, savedBefore, deleted.current, fromCache));
          setSaveStates((cur) => {
            const next: Record<string, SaveState> = { ...Object.fromEntries(stored.filter((t) => !deleted.current.has(t.id)).map((t) => [t.id, "saved" as const])), ...cur };
            if (!fromCache) for (const id of savedBefore) if (!stored.some((t) => t.id === id) && next[id] === "saved") delete next[id];
            return next;
          });
          if (!fromCache) setCachedOnly(false);
        })
        .catch(() => {
          /* the list stays as it is; the next look tries again */
        })
        .finally(() => {
          busy = false;
        });
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, [loaded, db, uid]);

  // Say so when storage has not answered after ten seconds; keep waiting.
  useEffect(() => {
    if (loadState !== "waiting" && loadState !== "loading") {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(timer);
  }, [loadState]);

  const remove = async (thread: Thread): Promise<boolean> => {
    const before = saveStatesRef.current[thread.id];
    if (before === "deleting") return false; // already on its way out, and shown as such
    setSaveStates((cur) => ({ ...cur, [thread.id]: "deleting" }));
    setNotice("");
    // A save that is still in flight would put the note back after the delete: let it land first.
    await writing.current.get(thread.id)?.catch(() => {});
    const { db: store, uid: me } = capsRef.current;
    deleted.current.add(thread.id);
    if (store && me) {
      try {
        await within(deleteThread(store, me, thread.id), threadTimeoutMs());
      } catch {
        deleted.current.delete(thread.id);
        setSaveStates((cur) => ({ ...cur, [thread.id]: before === "saving" || before === undefined ? "saved" : before }));
        setNotice("That note could not be deleted. Check your connection and try again.");
        announce("That note could not be deleted.");
        return false;
      }
    }
    setThreads((cur) => cur.filter((t) => t.id !== thread.id));
    setSaveStates(({ [thread.id]: _gone, ...rest }) => rest);
    announce("Note deleted.");
    return true;
  };

  const storagePending = state.db === "pending" || state.user === "pending";
  const saveLabel = (id: string) =>
    saveStates[id] === "deleting"
      ? "deleting…"
      : saveStates[id] === "saved"
      ? "saved"
      : saveStates[id] === "failed"
        ? "could not be saved"
        : saveStates[id] === "unsaved"
          ? storagePending
            ? "will be saved when storage connects"
            : "not saved"
          : "saving…";

  return {
    all: threads,
    loadState,
    cachedOnly,
    slow,
    notice,
    saveState: (id) => saveStates[id],
    saveLabel,
    add: (thread) => {
      setThreads((cur) => [...cur, thread]);
      void persist(thread);
    },
    retrySave: (thread) => void persist(thread),
    remove,
    reload: () => setLoadAttempt((n) => n + 1),
  };
}
