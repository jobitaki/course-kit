// The React side of a `DocStore`: connects it to storage when storage arrives,
// re-renders when it changes, and writes at once when the page is being left.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Capabilities } from "../platform/capabilities";
import { DocStore, type DocSpec, type DocsSnapshot, type DocStoreOptions } from "./docStore";

export function useDocStore<T>(spec: DocSpec<T>, caps: Capabilities, opts?: DocStoreOptions<T>): { store: DocStore<T>; snap: DocsSnapshot<T> } {
  const [store] = useState(() => new DocStore<T>(spec, opts));
  const snap = useSyncExternalStore(store.subscribe, store.snapshot);
  const { db, uid, state } = caps;

  useEffect(() => {
    if (state.db === "pending" || state.user === "pending") return;
    if (db && uid) store.connect(db, uid);
    else store.unavailable();
  }, [store, db, uid, state.db, state.user]);

  useEffect(() => {
    const flush = () => store.flushNow();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [store]);

  return { store, snap };
}
