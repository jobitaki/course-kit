// Where the student is in the lessons, and when they were last here: what the
// recommendation (advice.ts) needs of the saved progress. No React.
import { allSections, sectionsOfTrack, type Located } from "../course/lookup";
import type { SectionProgress, UnitProgress } from "./progress";
import { isComplete, summarize } from "./retrieval";

type Units = Readonly<Record<string, UnitProgress>>;

function* momentsOf(s: SectionProgress): Iterable<number> {
  if (s.openedAt !== undefined) yield s.openedAt;
  if (s.readAt !== undefined) yield s.readAt;
  if (s.mark) yield s.mark.at;
  for (const q of Object.values(s.questions)) yield q.at;
  for (const list of Object.values(s.exercises ?? {})) for (const a of list) yield a.at;
  for (const m of Object.values(s.misses ?? {})) yield m.at;
}
/** Every moment at which the student did something in a lesson. */
export function* studyMoments(units: Units): Iterable<number> {
  for (const u of Object.values(units)) for (const s of Object.values(u)) yield* momentsOf(s);
}

/** The lesson the student did something in last. */
export function lastStudied(units: Units): Located | null {
  let [best, at]: [Located | null, number] = [null, 0];
  for (const l of allSections()) {
    const s = units[l.unit.id];
    if (!s || !Object.hasOwn(s, l.section.id)) continue;
    for (const m of momentsOf(s[l.section.id]!)) if (m > at) [best, at] = [l, m];
  }
  return best;
}

/** The first of these lessons that is not finished. An optional lesson is there for who looks for it: going on never leads to one. */
export const firstOpen = (of: readonly Located[], units: Units): Located | undefined => of.find((l) => !l.section.optional && !isComplete(summarize(l.section, units[l.unit.id])));

/** The lesson to go on with: in the part of the course that was studied last, from there on, then what was passed over there, then anywhere. */
export function nextLesson(units: Units): Located | null {
  const last = lastStudied(units);
  const all = allSections();
  if (!last) return firstOpen(all, units) ?? null;
  const part = sectionsOfTrack(last.unit.track);
  return firstOpen(part.slice(part.indexOf(last)), units) ?? firstOpen(part, units) ?? firstOpen(all, units) ?? null;
}
