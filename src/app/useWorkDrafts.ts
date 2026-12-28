// Keeps work in progress on exercises across a reload: every change the
// student makes to an exercise's draft is noted in the stored work document
// (after a pause, like an exam's answers), and what is stored is put back
// into the draft store when the page opens. The document is read again when
// the page comes back into use and before every write, so that work done in
// another tab or on another device is taken over and never overwritten
// unseen. See workDrafts.ts.
import { useCallback, useEffect, useState } from "react";
import type { Capabilities } from "../platform/capabilities";
import { drafts } from "./drafts";
import { useDocStore } from "./useDocs";
import { EMPTY_WORK, isKeptWork, WORK_DOC_ID, WORK_SPEC, WorkSync } from "./workDrafts";

/** Longer than the usual pause: this is typing, and no other part of the page waits for it. */
const WORK_DEBOUNCE_MS = 1500;

/** `saveFailed` is true while the latest typed text could not be written, `loadFailed` when the stored text could not be read; `retry` tries again. */
export function useWorkDrafts(caps: Capabilities): { saveFailed: boolean; loadFailed: boolean; retry: () => void } {
  const [sync] = useState(() => new WorkSync(drafts));
  const { store, snap } = useDocStore(WORK_SPEC, caps, { debounceMs: WORK_DEBOUNCE_MS, reconcile: sync.reconcile, wrote: sync.wrote });

  useEffect(
    () =>
      drafts.watch((key, text) => {
        if (!isKeptWork(key)) return;
        store.change(WORK_DOC_ID, (cur, now) => {
          const next = sync.typed(cur ?? EMPTY_WORK, key, text, now);
          return next === (cur ?? EMPTY_WORK) ? cur : next;
        });
      }),
    [store, sync],
  );

  // What is stored comes back once it has been read. Restoring writes nothing.
  const doc = snap.items[WORK_DOC_ID];
  useEffect(() => {
    // As it is now, and not as it was when this was drawn: the student may have typed since.
    const now = store.snapshot().items[WORK_DOC_ID];
    if (now) sync.apply(now);
  }, [doc, store, sync]);

  useEffect(() => {
    const read = () => {
      if (document.visibilityState === "visible") void store.refresh();
    };
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [store]);

  const retry = useCallback(() => store.retry(), [store]);
  return { saveFailed: snap.saveFailed, loadFailed: snap.load === "failed", retry };
}
