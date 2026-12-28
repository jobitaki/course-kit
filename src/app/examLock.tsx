// An exam is taken without help. While an attempt is being answered, every
// place that would check an answer, give a hint or show a model answer is
// closed: the exercises and recall questions of lessons and practice pages,
// and review. (They are the same questions the exam draws from, so leaving
// them open would be an answer key.) Reading the lessons stays possible; the
// exam's own page says so. The professor is paused separately, in `App`.
import { createContext, useContext } from "react";

export interface ExamLock {
  /** The exam being taken, in words: "the Unit 1 exam". */
  name: string;
  /** The way back to it. */
  href: string;
}

const Context = createContext<ExamLock | null>(null);
export const ExamLockProvider = Context.Provider;
/** The exam being answered right now, or null. */
export const useExamLock = (): ExamLock | null => useContext(Context);

/** What a closed place shows instead of its exercises. */
export function ExamLockNotice({ lock, what }: { lock: ExamLock; what: string }) {
  return (
    <div className="exam-lock" data-exam-lock="">
      <p className="notice">
        {what} closed while {lock.name} is in progress: nothing is checked, hinted or revealed until you hand it in or give it up. Your work here is kept.
      </p>
      <a className="btn" href={lock.href}>
        Back to the exam
      </a>
    </div>
  );
}
