// How far the student is with each exercise, summed up for the marks on the
// practice page and the course map. Pure functions, no React.
import type { Chapter, Exercise, Section } from "../../course/types";
import { isFamily, isSelfRated, type Family } from "../../course/kinds";
import { moved as movedData, movedInto, movedQuestionsInto, stageNow, type Splits } from "../../course/moved";
import { mergeAttempts } from "../attempts";
import { attemptsOf, sectionProgress, stageOf, type SectionProgress, type UnitProgress } from "../progress";

export type ExerciseStatus = "none" | "attempted" | "done";

/** How many stages of a family have to be finished: all but the extra ones at its end. */
export function neededStages(ex: Family): number {
  let n = ex.stages.length;
  while (n > 1 && (ex.stages[n - 1] as { extra?: true }).extra) n -= 1;
  return n;
}

/**
 * A section's saved progress as its page and the course map see it. A lesson
 * that was split off from another one counts as read by everyone who had read
 * that one before the split, since its text was in there, until the student
 * says something else about it (`mark`). A recall question
 * brings its answer along. Nothing of this is written: what is stored stays
 * under the section it was saved for.
 */
export function lessonProgress(sectionId: string, unit: UnitProgress | undefined, splits: Splits = movedData().splitLessons): SectionProgress {
  let out = sectionProgress(unit ?? {}, sectionId);
  const split = Object.hasOwn(splits, sectionId) ? splits[sectionId]! : null;
  if (split && out.readAt === undefined) {
    const { readAt } = sectionProgress(unit ?? {}, split.from);
    if (readAt !== undefined && readAt < split.at) out = { ...out, openedAt: out.openedAt ?? readAt, readAt };
  }
  // The student's own word on this lesson comes before what is stored or was read into it.
  if (out.mark) {
    const { readAt, ...rest } = out;
    out = out.mark.read ? { ...out, readAt: readAt ?? out.mark.at } : rest;
  }
  const moved = movedQuestionsInto(sectionId).flatMap(({ id, from }) => {
    const old = sectionProgress(unit ?? {}, from).questions;
    return Object.hasOwn(old, id) && !Object.hasOwn(out.questions, id) ? [[id, old[id]!] as const] : [];
  });
  return moved.length ? { ...out, questions: { ...out.questions, ...Object.fromEntries(moved) } } : out;
}

/** Whether a tool card is open: its lesson has been opened (it need not be marked as read), or the lesson it was in before had been read by then. */
export function toolOpen(sectionId: string, blockId: string, unit: UnitProgress | undefined): boolean {
  const p = lessonProgress(sectionId, unit);
  if (p.openedAt !== undefined || p.readAt !== undefined) return true;
  const key = `${sectionId}/${blockId}`;
  const m = Object.hasOwn(movedData().tools, key) ? movedData().tools[key]! : null;
  return !!m && (sectionProgress(unit ?? {}, m.from).readAt ?? Infinity) < m.at;
}

/**
 * A section's saved progress as its exercises see it. An exercise that was
 * moved here from another section brings along what was saved under its old
 * section: the stages finished there (the further of the two counts) and the
 * attempts made there.
 */
export function practiceProgress(sectionId: string, unit: UnitProgress | undefined): SectionProgress {
  const { changedQuestions, insertedStages } = movedData();
  const lesson = lessonProgress(sectionId, unit);
  const asked = Object.entries(lesson.questions).filter(([id, q]) => !(Object.hasOwn(changedQuestions, id) && q.at < changedQuestions[id]!));
  const here = asked.length === Object.keys(lesson.questions).length ? lesson : { ...lesson, questions: Object.fromEntries(asked) };
  const moved = movedInto(sectionId);
  const grown = Object.keys(insertedStages).filter((id) => stageOf(here, id) > 0 || attemptsOf(here, id).length > 0 || moved.some((m) => m.exerciseId === id));
  if (moved.length === 0 && grown.length === 0) return here;
  const out: SectionProgress = { ...here, questions: { ...here.questions }, stages: { ...here.stages }, exercises: { ...here.exercises } };
  for (const m of moved) {
    const old = sectionProgress(unit ?? {}, m.from);
    const stage = Math.max(stageOf(here, m.exerciseId), stageOf(old, m.exerciseId));
    // A self-explanation keeps its answer and rating among the questions.
    if (Object.hasOwn(old.questions, m.exerciseId) && !Object.hasOwn(here.questions, m.exerciseId)) out.questions[m.exerciseId] = old.questions[m.exerciseId]!;
    if (stage > 0) out.stages![m.exerciseId] = stage;
    const attempts = mergeAttempts(attemptsOf(here, m.exerciseId), attemptsOf(old, m.exerciseId));
    if (attempts.length) out.exercises![m.exerciseId] = attempts;
  }
  // A family that has got a stage in its middle: what was saved before counts for the stages it was made at. The number of
  // stages finished has no time of its own, but every stage worked out has its right attempt, and that one has.
  for (const id of grown) {
    const attempts = attemptsOf(out, id).map((a) => (a.stage === undefined ? a : { ...a, stage: stageNow(id, a.stage, a.at) }));
    if (attempts.length === 0) continue;
    out.exercises![id] = attempts;
    const before = insertedStages[id]!.at;
    const finished = Math.max(stageOf(out, id), ...attempts.filter((a) => a.correct && a.at < before && a.stage !== undefined).map((a) => a.stage! + 1));
    if (finished > 0) out.stages![id] = finished;
  }
  return out;
}

/**
 * - An exercise that the student rates is done once the student has rated their answer.
 * - A family of stages is done when every stage is finished that is not marked as extra practice, and attempted from the first stage finished or checked.
 * - Any other exercise is done once a check came out right, and attempted once anything was checked.
 */
export function exerciseStatus(ex: Exercise, p: SectionProgress): ExerciseStatus {
  if (isSelfRated(ex)) return Object.hasOwn(p.questions, ex.id) ? "done" : "none";
  const attempts = attemptsOf(p, ex.id);
  if (isFamily(ex)) {
    const stage = stageOf(p, ex.id);
    if (stage >= neededStages(ex)) return "done";
    return stage > 0 || attempts.length > 0 ? "attempted" : "none";
  }
  if (attempts.some((a) => a.correct)) return "done";
  return attempts.length > 0 ? "attempted" : "none";
}

export const STATUS_LABEL: Record<ExerciseStatus, string> = { none: "Not tried yet", attempted: "Tried", done: "Done" };
/** For an exercise answered in several goes (a run of steps, a set of terms) of which a part has been accepted and nothing was wrong. */
export const IN_PROGRESS_LABEL = "In progress";

/** The mark beside an exercise. A family part of the way through says how far. */
export function statusLabel(ex: Exercise, p: SectionProgress): string {
  const status = exerciseStatus(ex, p);
  if (isFamily(ex) && status === "attempted") return `Stage ${Math.min(stageOf(p, ex.id), neededStages(ex) - 1) + 1} of ${neededStages(ex)}`;
  if (status === "attempted" && attemptsOf(p, ex.id).every((a) => a.partial)) return IN_PROGRESS_LABEL;
  return STATUS_LABEL[status];
}

export interface PracticeSummary {
  total: number;
  done: number;
  attempted: number;
}

/** Extra practice is missing from no count: it is in the sum once it is done. */
export function practiceOfSection(section: Section, unit: UnitProgress | undefined): PracticeSummary {
  const p = practiceProgress(section.id, unit);
  const out: PracticeSummary = { total: 0, done: 0, attempted: 0 };
  for (const ex of section.exercises) {
    const s = exerciseStatus(ex, p);
    if (ex.extra && s !== "done") continue;
    out.total += 1;
    if (s === "done") out.done += 1;
    else if (s === "attempted") out.attempted += 1;
  }
  return out;
}

export function practiceOfChapter(chapter: Chapter, unit: UnitProgress | undefined): PracticeSummary {
  return chapter.sections
    .map((s) => practiceOfSection(s, unit))
    .reduce((a, b) => ({ total: a.total + b.total, done: a.done + b.done, attempted: a.attempted + b.attempted }), { total: 0, done: 0, attempted: 0 });
}

/** The practice line of the course map: "Practice: 3 of 21 done, 2 more tried". */
export function practiceLabel(s: PracticeSummary): string {
  if (s.total === 0) return "";
  if (s.done === 0 && s.attempted === 0) return `${s.total} ${s.total === 1 ? "exercise" : "exercises"}`;
  const more = s.attempted > 0 ? `, ${s.attempted} more tried` : "";
  return `${s.done} of ${s.total} done${more}`;
}
