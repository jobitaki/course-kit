// What has changed place or meaning since students saved work on it. Saved
// progress, review cards, threads and drawn exams refer to exercises,
// questions and parts by the section they were in, so an old home has to keep
// working for ever. The course says what moved (`CourseDefinition.moved`);
// nothing stored is ever rewritten for it. No React.
import { perCourse } from "./current";

/** By exercise or question id: the section it was in and the section it is in now. */
export type Moves = Readonly<Record<string, { from: string; to: string }>>;
/** By the id of a lesson that was split off from another: that lesson, and when. Whoever read the old one before has read both. */
export type Splits = Readonly<Record<string, { from: string; at: number }>>;

/** A stage finished under its old statement stays finished. What else was saved for it before that time was about another statement. */
export interface ChangedStatement {
  at: number;
  /** The stages, by index. All of them when left out. */
  stages?: readonly number[];
  /** First moves after which nothing depends on what was changed: work that begins with one of them is kept. */
  keeps?: readonly string[];
  /** The step that makes a proof of the old statement one of the new, when it goes in front. Answers in an exam are read with it. */
  before?: { move: string; args: Readonly<Record<string, string | readonly string[]>> };
  /** Where only the example changed: what was written for the old one, and what says the same about the new one. The other way round too, so that a wrong answer stays wrong. */
  terms?: Readonly<Record<string, string>>;
  /** Only the results that may be cited are others: work goes on unless it cites one that is gone (`ProofClaim.retired`). */
  results?: true;
}

export interface MovedData {
  exercises: Moves;
  /** Recall questions. Their ids need to be unique in one lesson only, so an entry is for one pair of lessons. */
  questions: Moves;
  /** Parts of a lesson's text, `<old section>/<block id>` to the section they are in now: the questions asked there go along. */
  blocks: Readonly<Record<string, string>>;
  splitLessons: Splits;
  /** Tool cards that went to a lesson that is not the other half of theirs, as `<section now>/<block id>`: open as well for whoever had read the old lesson before. */
  tools: Splits;
  /** A stage put into the middle of a family, by exercise id: its index, and when. Stages are saved by their number, so one saved before that time under this index or a later one is the next one now. */
  insertedStages: Readonly<Record<string, { index: number; at: number }>>;
  /** Self-explanations whose question is another one under the same id since the given time. */
  changedQuestions: Readonly<Record<string, number>>;
  /** By exercise id: lines of the list under a written answer that ask for something else since `at`, under the same id. */
  changedTicks: { at: number; lines: Readonly<Record<string, readonly string[]>> };
  changedStatements: Readonly<Record<string, ChangedStatement>>;
}

/** All of it, with nothing where the course has nothing to say. */
export const moved = perCourse((c): MovedData => ({ exercises: {}, questions: {}, blocks: {}, splitLessons: {}, tools: {}, insertedStages: {}, changedQuestions: {}, changedTicks: { at: 0, lines: {} }, changedStatements: {}, ...c.moved }));

export const homeOfQuestion = (sectionId: string, questionId: string): string => {
  const m = Object.hasOwn(moved().questions, questionId) ? moved().questions[questionId]! : null;
  return m && m.from === sectionId ? m.to : sectionId;
};
export const movedQuestionsInto = (sectionId: string): { id: string; from: string }[] => Object.entries(moved().questions).flatMap(([id, m]) => (m.to === sectionId ? [{ id, from: m.from }] : []));

/** The ticks of a rated proof that still say what the student ticked. */
export function ticksNow(exerciseId: string, ticks: readonly string[], at: number): string[] {
  const changed = at < moved().changedTicks.at && Object.hasOwn(moved().changedTicks.lines, exerciseId) ? moved().changedTicks.lines[exerciseId]! : [];
  return ticks.filter((id) => !changed.includes(id));
}

/** The index a stage saved at some time has now. */
export function stageNow(exerciseId: string, stage: number, savedAt: number): number {
  const s = Object.hasOwn(moved().insertedStages, exerciseId) ? moved().insertedStages[exerciseId]! : null;
  return s && savedAt < s.at && stage >= s.index ? stage + 1 : stage;
}

export function changedStatement(exerciseId: string, stage: number): ChangedStatement | null {
  const c = Object.hasOwn(moved().changedStatements, exerciseId) ? moved().changedStatements[exerciseId]! : null;
  return c && (!c.stages || c.stages.includes(stage)) ? c : null;
}

/**
 * Where a saved thread belongs now. The part it was asked at may have moved to
 * another lesson. A step of a stage whose number or statement has changed
 * cannot be named any more by the old name, so the thread goes to the exercise
 * as a whole.
 * Doing this twice changes nothing.
 */
export function homeOfThread(t: { passageId: string; blockId: string; createdAt: number }): { passageId: string; blockId: string } {
  const [id = "", step] = t.blockId.split("@");
  const key = `${t.passageId}/${id}`;
  const passageId = Object.hasOwn(moved().blocks, key) ? moved().blocks[key]! : homeOfQuestion(homeOf(t.passageId, id), id);
  const stage = step === undefined ? null : /^s(\d+):/.exec(step);
  if (!stage) return { passageId, blockId: t.blockId };
  const n = Number(stage[1]);
  const other = stageNow(id, n, t.createdAt) !== n || t.createdAt < (changedStatement(id, n)?.at ?? 0);
  return { passageId, blockId: other ? id : t.blockId };
}

/** The section an exercise is in now, given the section some saved data names for it. */
export function homeOf(sectionId: string, exerciseId: string): string {
  const m = Object.hasOwn(moved().exercises, exerciseId) ? moved().exercises[exerciseId]! : null;
  return m && m.from === sectionId ? m.to : sectionId;
}

/** The exercises of a section that used to be somewhere else, with where. */
export function movedInto(sectionId: string): { exerciseId: string; from: string }[] {
  return Object.entries(moved().exercises)
    .filter(([, m]) => m.to === sectionId)
    .map(([exerciseId, m]) => ({ exerciseId, from: m.from }));
}
/** The section an exercise was in before it came to this one, if it did. */
export function oldHomeOf(sectionId: string, exerciseId: string): string | null {
  const m = Object.hasOwn(moved().exercises, exerciseId) ? moved().exercises[exerciseId]! : null;
  return m && m.to === sectionId ? m.from : null;
}
