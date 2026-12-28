// What the unit exams draw from: every practice exercise of the course that
// can be asked without feedback, and the exam-only questions. No React.
import { course } from "./current";
import { kindOf } from "./kinds";
import { allSections, findSection, type Located } from "./lookup";
import { homeOf } from "./moved";
import type { Exercise, Unit } from "./types";

/** The questions of a section that only an exam asks. */
export const examOnly = (sectionId: string): readonly Exercise[] => {
  const all = course().examOnly ?? {};
  return Object.hasOwn(all, sectionId) ? all[sectionId]! : [];
};

/** The stage of a family that an exam asks: the last one, leaving out those that say `exam: false`. */
export function examStage(ex: { stages: readonly object[] }): number {
  for (let i = ex.stages.length - 1; i > 0; i--) if ((ex.stages[i] as { exam?: false }).exam !== false) return i;
  return ex.stages.length - 1;
}

/** Whether an exam can ask an exercise: its kind says whether and how, and the exercise itself may say no. */
export function examEligible(ex: Exercise): boolean {
  const how = kindOf(ex).exam;
  return ex.exam !== false && !!how && (how.eligible?.(ex) ?? true);
}
/** For a family of stages: whether there is anything to fill in at the stage an exam asks. */
export const lastStageOpen = (ex: { stages: readonly { blanks: number | "all" }[] }): boolean => ex.stages.length > 0 && ex.stages[examStage(ex)]!.blanks !== 0;

export interface PoolItem {
  /** The unit's id. */
  unit: string;
  /** The unit's place in the course: 0 for the first. */
  unitIndex: number;
  chapter: string;
  section: string;
  exercise: Exercise;
}

/** Every exam question of the course, in reading order. */
export function examPool(sections: readonly Located[] = allSections(), extra: Readonly<Record<string, readonly Exercise[]>> = course().examOnly ?? {}): PoolItem[] {
  return sections.flatMap((l) =>
    [...l.section.exercises, ...(Object.hasOwn(extra, l.section.id) ? extra[l.section.id]! : [])]
      .filter(examEligible)
      .map((exercise) => ({ unit: l.unit.id, unitIndex: course().units.findIndex((u) => u.id === l.unit.id), chapter: l.chapter.id, section: l.section.id, exercise })),
  );
}

/**
 * The earlier units whose questions a unit's exam also draws from, in course
 * order: the ones it names (`examFrom`), or else every earlier unit of its own
 * part of the course: a student who begins with a later part is never asked
 * about a lesson that no unit of it told them to read.
 */
export function examSources(unit: Unit, units: readonly Unit[] = course().units): Unit[] {
  const before = units.slice(0, Math.max(0, units.findIndex((u) => u.id === unit.id)));
  return before.filter((u) => (unit.examFrom ? unit.examFrom.includes(u.id) : u.track === unit.track));
}

/** The questions one unit's exam is chosen from: its own and those of `examSources`. */
export function examPoolOf(unit: Unit, pool: readonly PoolItem[] = examPool(), units: readonly Unit[] = course().units): PoolItem[] {
  const from = new Set([unit.id, ...examSources(unit, units).map((u) => u.id)]);
  return pool.filter((p) => from.has(p.unit));
}

/** The questions without those of optional lessons that the student has not marked as read. If too few were left for an exam, all of them. */
export function examPoolFor(pool: readonly PoolItem[], isRead: (unitId: string, sectionId: string) => boolean, enough: (pool: readonly PoolItem[]) => boolean): PoolItem[] {
  const mine = pool.filter((p) => !findSection(p.section)?.section.optional || isRead(p.unit, p.section));
  return enough(mine) ? mine : [...pool];
}

/** An exercise by its section and id: a practice exercise or an exam-only question. */
export function findExercise(sectionId: string, exerciseId: string): { located: Located; exercise: Exercise } | null {
  // Saved data may name the section an exercise used to be in.
  const located = findSection(homeOf(sectionId, exerciseId));
  if (!located) return null;
  const home = located.section.id;
  const exercise = located.section.exercises.find((e) => e.id === exerciseId) ?? examOnly(home).find((e) => e.id === exerciseId);
  return exercise ? { located, exercise } : null;
}

/** The hash name of a unit's exam: "unit0-exam". */
export const examSlug = (unit: { number: number }): string => `unit${unit.number}-exam`;
export const findExamUnit = (slug: string) => course().units.find((u) => examSlug(u) === slug) ?? null;
