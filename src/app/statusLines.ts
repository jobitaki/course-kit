// The lines under the header: plain words for whatever is unavailable, still
// connecting or not saved. Each store speaks for itself, because they fail
// apart: progress that could not be read is not written (a document is never
// written before it has been read), while a new question to the professor
// and the text being typed go to documents of their own and are still saved.
import type { CapState } from "../platform/capabilities";
import type { LoadStatus } from "./progress";

export interface StatusLine {
  text: string;
  /** Offered when trying again might help. */
  retry?: () => void;
}

export interface StoreStates {
  db: CapState;
  user: CapState;
  professor: CapState;
  progress: { load: LoadStatus; slow: boolean; saveFailed: boolean };
  /** The saved questions. */
  threads: { load: "waiting" | "loading" | "loaded" | "failed" | "off"; slow: boolean };
  cardsFailed: boolean;
  examsFailed: boolean;
  /** A write of review cards or of an exam failed. */
  cardsOrExamsSaveFailed: boolean;
  /** A write of the text being typed (answers in progress, unsent questions) failed. */
  workSaveFailed: boolean;
  /** The text typed earlier could not be read, so none of it is written either (a document is never written before it is read). */
  workLoadFailed?: boolean;
  /** A write of the chosen color theme failed. */
  lookSaveFailed?: boolean;
  /** A write of how many cards a day were chosen failed. */
  limitSaveFailed?: boolean;
  /** A write of whether the progress bar stays at the top failed. */
  stripSaveFailed?: boolean;
}

/** Empty when all is well. */
export function statusLines(s: StoreStates, retry: () => void): StatusLine[] {
  const lines: StatusLine[] = [];
  if (s.professor === "pending") lines.push({ text: "Connecting to the professor…" });
  else if (s.professor === "absent") lines.push({ text: "The professor is not available in this view. You can still read the lessons and answer the questions." });

  if (s.db === "pending" || s.user === "pending") {
    lines.push({ text: "Connecting to your saved work…" });
    return lines;
  }
  if (s.progress.load === "off") {
    lines.push({ text: "Saving is not available in this view, so your progress and questions last only until you close the page." });
    return lines;
  }
  const progressFailed = s.progress.load === "failed";
  const threadsFailed = s.threads.load === "failed";
  if (progressFailed)
    lines.push({
      text: `Your progress could not be loaded. What you finish in lessons and exercises now is not saved until it is.${threadsFailed ? "" : " Questions you ask the professor are still saved."}`,
      retry,
    });
  if (threadsFailed) lines.push({ text: "Your saved questions could not be loaded, so the earlier ones are not shown. A new question is still saved.", retry });
  if (s.cardsFailed || s.examsFailed)
    lines.push({
      text: `Your saved ${s.cardsFailed && s.examsFailed ? "review cards and exams" : s.cardsFailed ? "review cards" : "exams"} could not be loaded. ${
        s.examsFailed ? "No exam can be started and the professor cannot be asked until they are." : "Review is closed until they are."
      }`,
      retry,
    });
  if (lines.some((l) => l.retry)) {
    // A failed read is the bigger news; a failed write is still said, below.
  } else if (s.progress.slow || s.threads.slow) lines.push({ text: "Your saved work can't be reached yet. Still trying." });
  if (!progressFailed && s.progress.saveFailed) lines.push({ text: "Your latest progress could not be saved.", retry });
  if (s.cardsOrExamsSaveFailed) lines.push({ text: "Your latest review results or exam answers could not be saved.", retry });
  if (s.workLoadFailed)
    lines.push({ text: "Text you typed earlier and did not send could not be loaded. What you type now stays on this page only, until it is.", retry });
  else if (s.workSaveFailed) lines.push({ text: "What you are typing could not be saved just now. It stays on this page, and would be lost if the page were closed.", retry });
  if (s.lookSaveFailed) lines.push({ text: "Your choice of a color theme could not be saved.", retry });
  if (s.limitSaveFailed) lines.push({ text: "Your choice of how many cards a day could not be saved.", retry });
  if (s.stripSaveFailed) lines.push({ text: "Your choice for the progress bar could not be saved.", retry });
  return lines;
}
