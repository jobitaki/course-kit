// The React side of a small choice that is kept both in the student's saved
// data and in this browser (the color theme, the pinned bar): the later of the
// two is in force, and each new one is kept in both places.
import { useCallback, useEffect, useState } from "react";
import type { Capabilities } from "../platform/capabilities";
import type { DocSpec } from "./docStore";
import { useDocStore } from "./useDocs";

export interface ChoiceKind<T extends { at: number }> {
  spec: DocSpec<T>;
  docId: string;
  /** Its key in this browser's storage. */
  key: () => string;
  none: T;
  readCopy(): T;
  keepCopy(choice: T): void;
}

export interface Choice<T> {
  now: T;
  /** `make` is given the latest choice known, and gives back the new one, or null to leave things as they are. */
  choose(make: (before: T) => T | null): void;
  saveFailed: boolean;
  retry(): void;
}

/** `kind` must be a constant of its module. */
export function useChoice<T extends { at: number }>(caps: Capabilities, kind: ChoiceKind<T>): Choice<T> {
  const { spec, docId, key, none, readCopy, keepCopy } = kind;
  const later = spec.merge;
  const { store, snap } = useDocStore(spec, caps);
  const [here, setHere] = useState(readCopy);
  const now = later(here, snap.items[docId] ?? none);

  // A choice made on another device stays here too, for the next start.
  useEffect(() => keepCopy(now), [now, keepCopy]);

  // Another tab says so at once; another device is asked when this page comes back into use.
  useEffect(() => {
    const look = () => setHere((cur) => later(cur, readCopy()));
    const onStorage = (e: StorageEvent) => e.key === key() && look();
    const back = () => {
      if (document.visibilityState !== "visible") return;
      look();
      void store.refresh();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [store, key, later, readCopy]);

  const choose = useCallback(
    (make: (before: T) => T | null) => {
      const next = make(later(later(here, readCopy()), store.snapshot().items[docId] ?? none));
      if (!next) return;
      setHere(next);
      keepCopy(next);
      store.change(docId, () => next);
    },
    [store, here, docId, none, later, readCopy, keepCopy],
  );
  const retry = useCallback(() => store.retry(), [store]);
  return { now, choose, saveFailed: snap.saveFailed, retry };
}
