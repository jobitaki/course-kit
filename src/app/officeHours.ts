// Office hours: every saved professor thread as a log grouped by unit and by
// lesson or exercise, a search over it, and what the professor is told about
// the student's progress when a question is not tied to a passage.
// Pure functions, no React.
import { course } from "../course/current";
import { allSections, findSection } from "../course/lookup";
import { examOnly } from "../course/pool";
import type { Unit } from "../course/types";
import type { Thread } from "../professor/threads";
import { answerDraft } from "./answerDrafts";
import { lessonProgress, practiceProgress } from "./exercises/status";
import type { UnitProgress } from "./progress";

/** The `passageId` of a thread that is not tied to a passage. */
export const OFFICE_HOURS_ID = "office-hours";
/** The question box of office hours, among the drafts. */
export const OFFICE_DRAFT = `ask:${OFFICE_HOURS_ID}`;
/** The `unit` of a free thread that the student filed under no unit. */
export const GENERAL_UNIT = -1;

// ---- Search -------------------------------------------------------------------------

export interface Piece {
  text: string;
  /** True for a part that matches the search. */
  hit: boolean;
}

/**
 * Text as a search reads it: in one Unicode form (NFC), so that "é" typed as
 * one character finds "é" stored as "e" plus an accent, and the other way.
 */
export const searchForm = (s: string): string => s.normalize("NFC");

/**
 * The words of a search: split at spaces, each at most 60 characters, at most
 * 8 of them. They are kept as typed. Capitals are ignored when matching, by
 * Unicode's own letter pairs (the regular expression's `iu`), never by the
 * device's language: lower-casing a word first would turn "İ" into two
 * characters that match nothing.
 */
export function searchTerms(query: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of searchForm(query).split(/\s+/).filter(Boolean)) {
    const word = [...raw].slice(0, 60).join("");
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(word);
  }
  return out.slice(0, 8);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const matcher = (terms: readonly string[]): RegExp | null => (terms.length ? new RegExp(terms.map(escape).sort((a, b) => b.length - a.length).join("|"), "giu") : null);

/**
 * A text cut into the parts that match a search word and the parts between.
 * Joined up again, the pieces are the text (in the form a search reads it,
 * which for nearly all text is the text itself).
 */
export function highlight(raw: string, terms: readonly string[]): Piece[] {
  const text = searchForm(raw);
  const re = matcher(terms);
  if (!re || !text) return text ? [{ text, hit: false }] : [];
  const out: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m[0].length === 0) continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/** Everything of a thread that a search looks through: the quote, the questions and the answers. */
export const threadText = (t: Thread): string => [t.quote, ...t.turns.map((turn) => turn.text)].join("\n");

/** True when every word of the search is somewhere in the thread, in capitals or not. An empty search matches everything. */
export function threadMatches(t: Thread, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const text = searchForm(threadText(t));
  return terms.every((w) => new RegExp(escape(w), "iu").test(text));
}

export const searchThreads = (threads: readonly Thread[], query: string): Thread[] => {
  const terms = searchTerms(query);
  return threads.filter((t) => threadMatches(t, terms));
};

// ---- The log --------------------------------------------------------------------------

export interface LogPlace {
  key: string;
  /** The lesson's title, or "Free questions". */
  title: string;
  /** The exercise or question the threads are about, when they are about one. */
  detail: string;
  /** The hash name of the lesson to go back to; "" for free questions and for a lesson that no longer exists. */
  slug: string;
  /** Newest first. */
  threads: Thread[];
}
export interface LogUnit {
  unit: number;
  title: string;
  places: LogPlace[];
}

/** What a thread hangs on inside its lesson, in words: an exercise, a question, or nothing in particular. */
function detailOf(t: Thread): { key: string; detail: string } {
  const located = findSection(t.passageId);
  const base = t.blockId.split("@")[0] ?? "";
  if (!located || !base) return { key: "", detail: "" };
  const all = [...located.section.exercises, ...examOnly(t.passageId)];
  const ex = all.find((e) => e.id === base);
  if (ex) return { key: base, detail: `Exercise: ${ex.title}` };
  const q = located.section.questions.findIndex((x) => x.id === base);
  if (q >= 0) return { key: base, detail: `Question ${q + 1}` };
  return { key: "", detail: "" };
}

/**
 * The units a free question can be filed under: those that have lessons.
 * Worked out from the content, so a unit appears here when its lessons do.
 */
export function fileableUnits(units: readonly Unit[] = course().units): Unit[] {
  return units.filter((u) => u.chapters.some((c) => c.sections.length > 0));
}

export function unitTitle(unit: number): string {
  const u = course().units.find((x) => x.number === unit);
  return u ? `Unit ${u.number}: ${u.title}` : "General";
}

/**
 * The log: threads grouped by unit, then by lesson (and exercise or question
 * within it), newest first at every level. General questions come last.
 */
export function buildLog(threads: readonly Thread[]): LogUnit[] {
  const units = new Map<number, Map<string, LogPlace>>();
  for (const t of [...threads].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))) {
    const unit = course().units.some((u) => u.number === t.unit) ? t.unit : GENERAL_UNIT;
    const places = units.get(unit) ?? new Map<string, LogPlace>();
    units.set(unit, places);
    const located = findSection(t.passageId);
    const { key, detail } = detailOf(t);
    const placeKey = `${t.passageId}/${key}`;
    const place = places.get(placeKey) ?? { key: placeKey, title: located ? located.section.title : t.passageId === OFFICE_HOURS_ID ? "Free questions" : "A lesson that is no longer here", detail, slug: located?.section.slug ?? "", threads: [] };
    place.threads.push(t);
    places.set(placeKey, place);
  }
  return [...units.entries()]
    .sort(([a], [b]) => (a === GENERAL_UNIT ? 1 : b === GENERAL_UNIT ? -1 : a - b))
    .map(([unit, places]) => ({ unit, title: unitTitle(unit), places: [...places.values()] }));
}

// ---- What the professor is told about a free question -------------------------------------

/** How many of the lessons read last are named. */
const LAST_READ = 6;
/**
 * How far the student is, in lines that fit the prompt also for the whole course: a count for every unit first, then the lessons
 * by name of the unit they are in now, and the last few they read elsewhere.
 */
export function progressSummary(units: Readonly<Record<string, UnitProgress>>): string {
  const lines: string[] = [];
  const all = allSections().map((l) => ({ ...l, p: lessonProgress(l.section.id, Object.hasOwn(units, l.unit.id) ? units[l.unit.id]! : {}) }));
  const isRead = (l: (typeof all)[number]) => l.p.readAt !== undefined;
  const name = ({ section: s }: (typeof all)[number]) => `${s.title} (${s.ref})`;
  for (const unit of course().units) {
    const mine = all.filter((l) => l.unit.id === unit.id);
    const started = mine.filter((l) => !isRead(l) && l.p.openedAt !== undefined).length;
    lines.push(mine.length === 0 ? `Unit ${unit.number} (${unit.title}): no lessons written yet.` : `Unit ${unit.number} (${unit.title}): ${mine.filter(isRead).length} of ${mine.length} lessons read${started ? `, ${started} started` : ""}.`);
  }
  // Where they are now: the lesson used last, by its opening or by its reading.
  const used = all.filter((l) => l.p.openedAt !== undefined || isRead(l)).sort((a, b) => Math.max(b.p.openedAt ?? 0, b.p.readAt ?? 0) - Math.max(a.p.openedAt ?? 0, a.p.readAt ?? 0));
  const now = (used[0] ?? all[0]!).unit;
  const here = all.filter((l) => l.unit.id === now.id);
  const row = (label: string, of: typeof all) => of.length && lines.push(`  ${label}: ${of.map(name).join("; ")}`);
  lines.push(used.length ? `Now in Unit ${now.number}:` : `Nothing opened yet. The course begins with Unit ${now.number}:`);
  row("Read", here.filter(isRead));
  row("Opened, not marked as read", here.filter((l) => !isRead(l) && l.p.openedAt !== undefined));
  row("Not opened yet", here.filter((l) => !isRead(l) && l.p.openedAt === undefined));
  row("Read last elsewhere", used.filter((l) => isRead(l) && l.unit.id !== now.id).slice(0, LAST_READ));
  return lines.join("\n");
}

/** What the student has written at the course's open design work: what is typed there now, or else what was last saved. The last piece of work in the course that has any. */
export function worksheetOf(units: Readonly<Record<string, UnitProgress>>, draftOf: (key: string) => string): { title: string; text: string } | undefined {
  if (!course().features?.worksheet) return undefined;
  return allSections().flatMap(({ unit, section }) =>
    section.exercises.flatMap((ex) => {
      if (ex.kind !== "explain" || !ex.openDesign) return [];
      const saved = practiceProgress(section.id, Object.hasOwn(units, unit.id) ? units[unit.id]! : {}).questions;
      const text = answerDraft(section.id, ex.id, draftOf).trim() || (Object.hasOwn(saved, ex.id) ? saved[ex.id]!.answer.trim() : "");
      return text ? [{ title: ex.title, text }] : [];
    }),
  ).at(-1);
}

/** The free threads, oldest first: what the professor is shown as earlier free conversations. */
export const freeThreads = (threads: readonly Thread[]): Thread[] => threads.filter((t) => t.passageId === OFFICE_HOURS_ID).sort((a, b) => a.createdAt - b.createdAt);
