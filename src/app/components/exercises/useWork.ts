// An exercise's work in progress, the record of the current try and the
// answer last checked. All three are kept in the draft store (as JSON under
// one key per exercise; see exercises/session.ts), so they survive moving
// between lessons, a republish of the page and (through the work-drafts
// document) a reload, and are checked like any stored data when read back.
import { useCallback, useMemo, useRef } from "react";
import { oldHomeOf } from "../../../course/moved";
import type { Concept } from "../../../course/types";
import { missOf, type Outcome, type Run } from "../../attempts";
import { draftKeys, drafts, useDraft } from "../../drafts";
import { decodeSession, encodeSession, hinted, judged, type Session } from "../../exercises/session";
import type { SectionProgress } from "../../progress";
import type { Progress } from "../../useProgress";
import type { AskApi } from "../../useAskHost";

/** What every exercise on a card is given. */
export interface ExerciseEnv {
  unitId: string;
  sectionId: string;
  /** The saved progress of the section. */
  saved: SectionProgress;
  progress: Progress;
  announce: (text: string) => void;
  ask: AskApi;
  /** The ideas the exercise's section (or one before it) has taught. An exercise words itself with these only. */
  taught: ReadonlySet<Concept>;
  /** A review card: the exercise is answered once here, so a rated answer offers no other try. */
  once?: true;
}

export interface Work<T> {
  work: T;
  run: Run;
  /** The answer as it was at the last press of Check, as stored: the exercise reads it back itself. */
  checked: unknown;
  /** What was saved here no longer fits the exercise, which has changed since, and has been left out. */
  dropped: boolean;
  set(next: T): void;
  /**
   * Records a press of Check: the answer that was checked and how it came
   * out. An attempt (and, when it counts as one, a miss) is saved only when
   * there was something to judge. `work` replaces the work in the same write
   * (a step exercise adds the accepted step). `slips` is how many wrong
   * checks this exercise forgives (see `slipsAllowed`).
   */
  judge(answer: unknown, outcome: Outcome, opts?: { stage?: number; work?: T; slips?: number }): void;
  /** Opens the next hint. */
  hint(stage?: number): void;
  /** Starts the exercise again: fresh work and a fresh try. */
  reset(): void;
}

export function useWork<T>(env: ExerciseEnv, exerciseId: string, key: string, fresh: T, parse: (data: unknown, about?: string) => T | null, about?: string): Work<T> {
  // Work begun when the exercise was in another lesson is found under that lesson, until something is done to it here.
  const from = oldHomeOf(env.sectionId, exerciseId);
  const here = draftKeys.work(env.sectionId, exerciseId);
  const old = from && key.startsWith(here) ? draftKeys.work(from, exerciseId) + key.slice(here.length) : key;
  const [mine] = useDraft(key);
  const [before] = useDraft(old);
  const text = mine || before;
  const freshRef = useRef(fresh);
  freshRef.current = fresh;
  const parseRef = useRef(parse);
  parseRef.current = parse;
  const decode = useCallback((raw: string): Session<T> => decodeSession(raw, freshRef.current, (d, a) => parseRef.current(d, a)), []);
  // `fresh` is part of the key on purpose: a stage with another starting tree has another key.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const state = useMemo(() => decode(text), [text, decode, key]);
  const read = useCallback(() => drafts.get(key) || drafts.get(old), [key, old]);
  const put = useCallback((next: string) => {
    drafts.set(key, next);
    if (old !== key) drafts.set(old, "");
  }, [key, old]);
  const write = useCallback((s: Session<T>) => put(encodeSession(s, freshRef.current, about)), [put, about]);
  const { unitId, sectionId } = env;
  const { attempted, missed } = env.progress;
  return useMemo<Work<T>>(
    () => ({
      work: state.work,
      run: state.run,
      checked: state.checked,
      dropped: state.dropped === true,
      set: (next) => write({ ...decode(read()), work: next }),
      judge(answer, outcome, opts) {
        const now = decode(read());
        const at = Date.now();
        const rec = judged(opts?.work !== undefined ? { ...now, work: opts.work } : now, answer, outcome, at, opts?.stage, opts?.slips);
        write(rec.session);
        if (rec.attempt) attempted(unitId, sectionId, exerciseId, rec.attempt);
        if (rec.miss) missed(unitId, missOf("exercise", unitId, sectionId, exerciseId, rec.miss, at, opts?.stage));
      },
      hint(stage) {
        const rec = hinted(decode(read()));
        write(rec.session);
        if (rec.miss) missed(unitId, missOf("exercise", unitId, sectionId, exerciseId, rec.miss, Date.now(), stage));
      },
      reset: () => put(""),
    }),
    [state, write, put, read, decode, unitId, sectionId, exerciseId, attempted, missed],
  );
}
