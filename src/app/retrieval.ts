// Retrieval questions: what the professor is told about one, and how a
// section's progress is summed up. Pure functions, no React.
import type { RetrievalQuestion, Section } from "../course/types";
import { NOT_CHECKED, type ExerciseContext } from "../professor/prompt";
import { lessonProgress } from "./exercises/status";
import { type QuestionResult, type Rating, type UnitProgress } from "./progress";

export const RATING_LABEL: Record<Rating, string> = { "had-it": "I had it", partly: "Partly", missed: "I missed it" };

/** Where the student is with one question on screen. */
export interface QuestionView {
  /** What is in the answer box, or what they typed before revealing. */
  typed: string;
  /** The model answer is on screen. */
  revealed: boolean;
  /** Their last rated attempt, when that is what is on screen. */
  saved?: QuestionResult;
}

/** What the student is doing with one question right now. */
export interface QuestionPhase {
  /** The model answer is showing and waiting for a rating. */
  revealed: boolean;
  /** They chose to answer again although an earlier attempt is saved. */
  retrying: boolean;
  /**
   * They have put the cursor in the answer box or typed in it. From then on a
   * saved attempt that turns up late (slow storage, another tab) must not
   * replace the box with the model answer.
   */
  started: boolean;
}

export const FRESH: QuestionPhase = { revealed: false, retrying: false, started: false };

/** From this length on a model answer is not read side by side with the student's: each has the full width. */
export const LONG_ANSWER = 700;
/** The parts of a model answer that goes by (a), (b) and (c), each to be a paragraph of its own. */
export const answerParts = (answer: string): string[] => (answer.startsWith("(a) ") ? answer.split(/ (?=\([b-e]\) )/) : [answer]);

export type QuestionMode = "answering" | "revealed" | "saved";

/** What a question shows. The model answer is on screen in every mode but "answering". */
export function questionMode(phase: QuestionPhase, hasSaved: boolean): QuestionMode {
  if (phase.revealed) return "revealed";
  return hasSaved && !phase.retrying && !phase.started ? "saved" : "answering";
}

/** The professor's view of a question, given what the page is showing for it. */
export function questionContext(q: Pick<RetrievalQuestion, "prompt" | "answer">, phase: QuestionPhase, saved: QuestionResult | undefined, typed: string, label?: string): ExerciseContext {
  const mode = questionMode(phase, !!saved);
  return questionExercise(q, { typed, revealed: mode === "revealed", saved: mode === "saved" ? saved : undefined }, label);
}

/**
 * The professor's view of a retrieval question. Until the answer has been
 * revealed the question is an unfinished exercise, so the professor gives
 * hints only, and the model answer is not passed on at all. A
 * self-explanation exercise is the same thing under another `label`.
 */
export function questionExercise(q: Pick<RetrievalQuestion, "prompt" | "answer">, view: QuestionView, label = "Recall question"): ExerciseContext {
  const question = `${label}: ${q.prompt}`;
  if (view.saved) {
    return {
      finished: true,
      state: `${question}\nThe student's answer: ${view.saved.answer.trim() || "(left blank)"}`,
      verdict: `${NOT_CHECKED}. The student rated their own answer: "${RATING_LABEL[view.saved.rating]}".`,
      modelAnswer: q.answer,
    };
  }
  if (view.revealed) {
    return {
      finished: true,
      state: `${question}\nThe student's answer: ${view.typed.trim() || "(left blank)"}`,
      verdict: `${NOT_CHECKED}. The student has seen the model answer and has not rated their own answer yet.`,
      modelAnswer: q.answer,
    };
  }
  return {
    finished: false,
    state: `${question}\nThe student's answer so far: ${view.typed.trim() || "(nothing typed yet)"}\nThe student has not seen the model answer.`,
    verdict: NOT_CHECKED,
  };
}

/**
 * The professor's view of open design work (`openDesign`). It is not a question with an answer: what the student has written goes
 * along in full, and the page's own answer, which only says what a good one looks like, once it is on the page.
 */
export function designContext(q: Pick<RetrievalQuestion, "prompt" | "answer">, phase: QuestionPhase, saved: QuestionResult | undefined, typed: string): ExerciseContext {
  const mode = questionMode(phase, !!saved);
  const out: ExerciseContext = { finished: mode !== "answering", state: `Open design work: ${q.prompt}`, design: mode === "saved" ? saved!.answer : typed, verdict: `${NOT_CHECKED}, and nothing on the page can check it` };
  if (out.finished) out.modelAnswer = q.answer;
  return out;
}

export interface SectionSummary {
  state: "not-started" | "started" | "read";
  answered: number;
  questions: number;
}

export function summarize(section: Section, progress: UnitProgress | undefined): SectionSummary {
  const p = lessonProgress(section.id, progress);
  const answered = section.questions.filter((q) => Object.hasOwn(p.questions, q.id)).length;
  const state = p.readAt !== undefined ? "read" : p.openedAt !== undefined || answered > 0 ? "started" : "not-started";
  return { state, answered, questions: section.questions.length };
}

/** The progress line the course map shows for a section. */
export function summaryLabel(s: SectionSummary): string {
  if (s.answered > 0) return `Questions answered ${s.answered} of ${s.questions}`;
  return s.state === "read" ? "Read" : s.state === "started" ? "Started" : "Not started";
}

export const isComplete = (s: SectionSummary): boolean => s.state === "read" && s.answered === s.questions;
