// How far the student is into each unit and into the course: the numbers of the
// bar at the top and of the course map. Pure functions, no React. Everything
// follows from the saved progress; nothing of its own is stored.
//
// What counts: a lesson that the student has marked as read. An optional lesson
// is left out of both numbers until it is marked as read, and then counts in both.
import type { Unit } from "../course/types";
import { lessonProgress } from "./exercises/status";
import { summarize } from "./retrieval";
import type { UnitProgress } from "./progress";

type Units = Readonly<Record<string, UnitProgress>>;
const of = (units: Units, id: string): UnitProgress | undefined => (Object.hasOwn(units, id) ? units[id] : undefined);

export interface UnitCount {
  unit: Unit;
  read: number;
  total: number;
}

export function unitCount(unit: Unit, saved: UnitProgress | undefined): UnitCount {
  let read = 0;
  let total = 0;
  for (const s of unit.chapters.flatMap((c) => c.sections)) {
    const isRead = summarize(s, saved).state === "read";
    if (isRead) read += 1;
    if (isRead || !s.optional) total += 1;
  }
  return { unit, read, total };
}

export interface CourseCount {
  /** The units that have a lesson to count, in the order of the course. */
  units: UnitCount[];
  read: number;
  total: number;
  /** Whole percent. 0 only when nothing is read, and 100 only when everything is. */
  percent: number;
}

export function courseCount(units: readonly Unit[], saved: Units): CourseCount {
  const counts = units.map((u) => unitCount(u, of(saved, u.id))).filter((c) => c.total > 0);
  const read = counts.reduce((n, c) => n + c.read, 0);
  const total = counts.reduce((n, c) => n + c.total, 0);
  const percent = read === 0 ? 0 : read === total ? 100 : Math.min(99, Math.max(1, Math.round((100 * read) / total)));
  return { units: counts, read, total, percent };
}

/**
 * The unit the student is in: that of the page they are on; else that of the
 * lesson opened last; else the first one with something left to read.
 * What is stored is when a lesson was opened for the first time. `lastHere` is
 * the unit of the last lesson looked at since the page was loaded, and knows better.
 */
export function currentUnit(count: CourseCount, saved: Units, here: string | null, lastHere: string | null = null): UnitCount | null {
  const find = (id: string | null) => (id === null ? undefined : count.units.find((c) => c.unit.id === id));
  let last: { id: string; at: number } | null = null;
  for (const { unit } of count.units)
    for (const s of unit.chapters.flatMap((c) => c.sections)) {
      const at = lessonProgress(s.id, of(saved, unit.id)).openedAt;
      if (at !== undefined && (!last || at > last.at)) last = { id: unit.id, at };
    }
  return find(here) ?? find(lastHere) ?? find(last?.id ?? null) ?? count.units.find((c) => c.read < c.total) ?? count.units.at(-1) ?? null;
}

export const lessonsText = ({ read, total }: { read: number; total: number }): string => `${read} of ${total} ${total === 1 ? "lesson" : "lessons"}`;
