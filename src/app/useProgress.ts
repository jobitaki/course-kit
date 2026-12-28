// The React side of the progress store: connects it to storage when storage
// arrives and re-renders when progress or its save state changes.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { course } from "../course/current";
import type { Capabilities } from "../platform/capabilities";
import type { Attempt, Miss } from "./attempts";
import { hasOldMarks, keepOldMarks, markOpened, markRead, markUnread, ProgressStore, recordAttempt, recordMiss, recordRated, recordStage, type ProgressSnapshot, type QuestionResult, type RatedAs } from "./progress";

export interface Progress extends ProgressSnapshot {
  /** True when storage has not answered after ten seconds. */
  slow: boolean;
  opened(unitId: string, sectionId: string): void;
  /** The student marks a lesson as read. Nothing else does. */
  read(unitId: string, sectionId: string): void;
  /** The student takes the mark back. */
  unread(unitId: string, sectionId: string): void;
  /** Lessons that an earlier version of the page marked by itself, with nothing said about them since. */
  oldMarks: boolean;
  keepOldMarks(): void;
  /** Saves an answer and its self-rating. A rating below "I had it" is also noted as a miss for review. */
  answered(unitId: string, sectionId: string, questionId: string, result: QuestionResult, as?: RatedAs): void;
  /** Saves one checked attempt at an exercise. */
  attempted(unitId: string, sectionId: string, exerciseId: string, attempt: Attempt): void;
  /** Moves a derivation family on to a later stage. */
  staged(unitId: string, sectionId: string, exerciseId: string, stage: number): void;
  /** Notes a miss for the review queue. */
  missed(unitId: string, miss: Miss): void;
  retry(): void;
}

/** Only units with lessons have anything to keep. */
const unitIds = () => course().units.filter((u) => u.chapters.some((c) => c.sections.length > 0)).map((u) => u.id);

export function useProgress(caps: Capabilities): Progress {
  const [store] = useState(() => new ProgressStore(unitIds()));
  const snap = useSyncExternalStore(store.subscribe, store.snapshot);
  const { db, uid, state } = caps;

  useEffect(() => {
    if (state.db === "pending" || state.user === "pending") return;
    if (db && uid) store.connect(db, uid);
    else store.unavailable();
  }, [store, db, uid, state.db, state.user]);

  // Changes wait a moment before they are written. Do not let that moment be the one in which the page goes away.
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

  const waiting = snap.load === "waiting" || snap.load === "loading";
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(timer);
  }, [waiting]);

  const actions = useMemo(
    () => ({
      opened: (unitId: string, sectionId: string) => store.change(unitId, (p, now) => markOpened(p, sectionId, now)),
      read: (unitId: string, sectionId: string) => store.change(unitId, (p, now) => markRead(p, sectionId, now)),
      unread: (unitId: string, sectionId: string) => store.change(unitId, (p, now) => markUnread(p, sectionId, now)),
      keepOldMarks: () => unitIds().forEach((id) => store.change(id, keepOldMarks)),
      answered: (unitId: string, sectionId: string, questionId: string, result: QuestionResult, as: RatedAs = "question") =>
        store.change(unitId, (p) => recordRated(p, unitId, sectionId, questionId, result, as)),
      attempted: (unitId: string, sectionId: string, exerciseId: string, attempt: Attempt) =>
        store.change(unitId, (p) => recordAttempt(p, sectionId, exerciseId, attempt)),
      staged: (unitId: string, sectionId: string, exerciseId: string, stage: number) => store.change(unitId, (p) => recordStage(p, sectionId, exerciseId, stage)),
      missed: (unitId: string, miss: Miss) => store.change(unitId, (p) => recordMiss(p, miss)),
      retry: () => store.retry(),
    }),
    [store],
  );
  const oldMarks = useMemo(() => snap.load === "loaded" && Object.values(snap.units).some(hasOldMarks), [snap]);
  return { ...snap, slow, oldMarks, ...actions };
}
