// The exams: one stored document per unit, and the things a student can do
// in an exam.
import { useEffect, useMemo, useRef } from "react";
import type { Capabilities } from "../platform/capabilities";
import { abandonAttempt, attemptPhase, EMPTY_EXAM, EXAM_SPEC, finishAttempt, hotAnswers, restoreAnswers, setAnswer, setRating, startAttempt, submitAttempt, type ExamAnswer, type ExamAttempt, type ExamDoc, type ExamItemRef, type ExamResult, type ExamsKnown } from "./exams";
import { hotExtras } from "./drafts";
import type { LoadStatus, Rating } from "./progress";
import { useDocStore } from "./useDocs";

/**
 * Typing in an exam changes the one document of the unit with every key. A
 * pause this long makes that one write for a stretch of typing; leaving the
 * page, hiding it and handing in all write at once.
 */
export const EXAM_SAVE_PAUSE_MS = 2000;

/** An attempt that is not over yet, in whichever unit. */
export interface OpenExam {
  unitId: string;
  phase: "answering" | "rating";
}

export interface Exams {
  byUnit: Readonly<Record<string, ExamDoc>>;
  load: LoadStatus;
  saveFailed: boolean;
  /**
   * Whether the stored exams are known. Until they are ("loading", or
   * "failed" after a read that failed or was answered only by the browser's
   * offline copy) nobody can say that no exam is in progress: no exam can be
   * started and the professor stays paused.
   */
  known: ExamsKnown;
  /** The attempt that has been started and not finished or given up, if there is one. */
  open: OpenExam | null;
  /**
   * Starts an attempt. The store is read again first: "exists" when an
   * attempt turns out to be in progress already (it is then on screen),
   * "unknown" when the store could not be read, and nothing is started.
   */
  start(unitId: string, pick: (doc: ExamDoc) => { items: readonly ExamItemRef[]; seed: number }): Promise<"started" | "exists" | "unknown">;
  answer(unitId: string, index: number, answer: ExamAnswer): void;
  /** Hands in, after reading the store once more so that answers given in another tab are in. Resolves with the attempt as handed in. */
  submit(unitId: string): Promise<ExamAttempt | null>;
  rate(unitId: string, index: number, rating: Rating): void;
  /** Records the result of the attempt started at `startedAt`. False when that attempt is already over (finished or given up in another tab): nothing is recorded then. */
  finish(unitId: string, startedAt: number, items: ExamResult["items"]): Promise<boolean>;
  abandon(unitId: string): void;
  retry(): void;
  /** Reads the stored exams again. True when the store itself answered. */
  refresh(): Promise<boolean>;
}

/** The attempt that is open among some exam documents. */
export function openExam(byUnit: Readonly<Record<string, ExamDoc>>): OpenExam | null {
  const ids = Object.keys(byUnit).sort();
  // One still being answered comes first: it is the one that closes the book.
  for (const phase of ["answering", "rating"] as const) {
    const unitId = ids.find((id) => byUnit[id]!.current && attemptPhase(byUnit[id]!.current!) === phase);
    if (unitId !== undefined) return { unitId, phase };
  }
  return null;
}

export function examsKnown(capsPending: boolean, load: LoadStatus, cachedOnly: boolean): ExamsKnown {
  if (capsPending || load === "waiting" || load === "loading") return "loading";
  if (load === "failed" || (load === "loaded" && cachedOnly)) return "failed";
  return "yes";
}

export function useExams(caps: Capabilities): Exams {
  const { store, snap } = useDocStore(EXAM_SPEC, caps, { debounceMs: EXAM_SAVE_PAUSE_MS });
  const actions = useMemo(() => {
    const change = (unitId: string, f: (d: ExamDoc, now: number) => ExamDoc) =>
      store.change(unitId, (cur, now) => {
        const next = f(cur ?? EMPTY_EXAM, now);
        return next === (cur ?? EMPTY_EXAM) ? cur : next;
      });
    const doc = (unitId: string): ExamDoc => {
      const items = store.snapshot().items;
      return Object.hasOwn(items, unitId) ? items[unitId]! : EMPTY_EXAM;
    };
    return {
      start: async (unitId: string, pick: (doc: ExamDoc) => { items: readonly ExamItemRef[]; seed: number }) => {
        // Another tab may have started, or be half way through, an attempt this page has not heard of.
        if (!(await store.refresh())) return "unknown" as const;
        if (doc(unitId).current) return "exists" as const;
        change(unitId, (d, now) => {
          const { items, seed } = pick(d);
          return startAttempt(d, items, seed, now);
        });
        store.flushNow();
        return "started" as const;
      },
      answer: (unitId: string, index: number, answer: ExamAnswer) => change(unitId, (d, now) => setAnswer(d, index, answer, now)),
      submit: async (unitId: string) => {
        // Answers given in another tab are merged in before the exam is closed. Offline, it is handed in as this page has it.
        await store.refresh();
        change(unitId, (d, now) => submitAttempt(d, now));
        store.flushNow();
        return doc(unitId).current ?? null;
      },
      rate: (unitId: string, index: number, rating: Rating) => change(unitId, (d, now) => setRating(d, index, rating, now)),
      finish: async (unitId: string, startedAt: number, items: ExamResult["items"]) => {
        await store.refresh();
        if (doc(unitId).current?.startedAt !== startedAt) return false;
        change(unitId, (d, now) => finishAttempt(d, items, now));
        store.flushNow();
        return true;
      },
      abandon: (unitId: string) => {
        change(unitId, (d) => abandonAttempt(d));
        store.flushNow();
      },
      retry: () => store.retry(),
      refresh: () => store.refresh(),
    };
  }, [store]);

  // Answers reach storage after a pause. When the page is republished while open, the ones typed in that pause go across with the
  // drafts and are put back once the stored exams have been read.
  const fromLast = useRef<Record<string, unknown> | null>(null);
  const loaded = snap.load === "loaded";
  useEffect(
    () =>
      hotExtras.provide(
        "exams",
        () => {
          // The page is about to be replaced: write what is waiting, and hand it on as well in case the write does not finish.
          store.flushNow();
          const out: Record<string, unknown> = {};
          for (const [unitId, d] of Object.entries(store.snapshot().items)) {
            const h = hotAnswers(d);
            if (h) out[unitId] = h;
          }
          return Object.keys(out).length > 0 ? out : undefined;
        },
        (data) => {
          if (data && typeof data === "object" && !Array.isArray(data)) fromLast.current = data as Record<string, unknown>;
        },
      ),
    [store],
  );
  useEffect(() => {
    const saved = fromLast.current;
    if (!loaded || !saved) return;
    fromLast.current = null;
    for (const [unitId, h] of Object.entries(saved).slice(0, 10))
      store.change(unitId, (cur) => {
        if (!cur) return cur;
        const next = restoreAnswers(cur, h);
        return next === cur ? cur : next;
      });
  }, [loaded, store]);

  // Another tab may start, hand in or finish an exam while this one is in the background: look again when this one is looked at again.
  useEffect(() => {
    let last = 0;
    const look = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 1500) return;
      last = Date.now();
      void store.refresh();
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, [store]);

  const capsPending = caps.state.db === "pending" || caps.state.user === "pending";
  const known = examsKnown(capsPending, snap.load, snap.cachedOnly);
  const open = useMemo(() => openExam(snap.items), [snap.items]);
  return { byUnit: snap.items, load: snap.load, saveFailed: snap.saveFailed, known, open, ...actions };
}
