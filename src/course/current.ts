// The course this page shows. `mountCourse` puts it here before anything is
// drawn, and everything in the kit reads it from here: through `useCourse()`
// in a component, `course()` anywhere else. One page has one course.
import type { CourseDefinition } from "./definition";
import type { SubjectPlugin } from "./plugin";
import type { Unit } from "./types";

export interface Course extends CourseDefinition {
  plugins: readonly SubjectPlugin[];
}

let now: Course | null = null;

/**
 * For the page's own tests only: units put into the global `__courseTestUnits`
 * before the page starts are added to the course, so that a kind of exercise
 * that no lesson uses yet can be tried in a browser on every page. Nothing in
 * the page or its host sets it.
 */
const testUnits = (): Unit[] => {
  const extra = (globalThis as { __courseTestUnits?: unknown }).__courseTestUnits;
  return Array.isArray(extra) ? (extra as Unit[]) : [];
};

export function installCourse(definition: CourseDefinition): Course {
  const extra = testUnits();
  now = { ...definition, units: extra.length ? [...definition.units, ...extra] : definition.units, plugins: definition.plugins ?? [] };
  return now;
}

export function course(): Course {
  if (!now) throw new Error("No course is installed. Call mountCourse(definition), or installCourse(definition) in a test, first.");
  return now;
}
/** The same for a component. The course never changes while the page is open. */
export const useCourse = course;

/** Something worked out from the course once, the first time it is asked for. */
export function perCourse<T>(make: (c: Course) => T): () => T {
  let of: Course | null = null;
  let value: T;
  return () => {
    const c = course();
    if (of !== c) [value, of] = [make(c), c];
    return value;
  };
}

/** The document that everything about one student hangs under. */
export const studentRoot = (uid: string): string => `data/users/${uid}/${course().storageKey}`;
/** The name of something this browser keeps by itself. */
export const browserKey = (name: string): string => `${course().storageKey}-${name}`;

export function pluginOptions<T>(id: string): T | undefined {
  return course().plugins.find((p) => p.id === id)?.options as T | undefined;
}
