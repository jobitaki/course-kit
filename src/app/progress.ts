// The student's progress: which sections they have opened and read, and how
// they did on each retrieval question. One document per unit in the viewer's
// private subtree:
//   data/users/<uid>/<course>/progress/<unitId>
//
// This module has no React in it. `ProgressStore` keeps the truth in memory
// and looks after the documents:
//   - nothing is written when the page loads, only when something changes;
//   - a unit's document is read again immediately before every write, and what
//     was read is merged with what this page holds, so a slow or late store,
//     another tab or another device never loses earlier work;
//   - a read or write that does not settle in 15 seconds counts as failed;
//   - a read that fails, or that finds nothing but only in the browser's
//     offline copy, is not taken to mean "nothing stored": no write happens
//     until a read succeeds;
//   - one write at a time per document, and a burst of changes is one write.
import { studentRoot } from "../course/current";
import type { Db, DocRef } from "../platform/claude";
import { mergeAttempts, missOf, newerMiss, parseAttempt, parseMiss, serializeMiss, type Attempt, type Miss } from "./attempts";

export type Rating = "had-it" | "partly" | "missed";
export const RATINGS: readonly Rating[] = ["had-it", "partly", "missed"];

export interface QuestionResult {
  /** What the student typed before seeing the answer. */
  answer: string;
  rating: Rating;
  at: number;
  /** A written proof: the ids of what the student ticked in their own text. */
  ticks?: readonly string[];
}
export interface ReadMark {
  read: boolean;
  at: number;
}
export interface SectionProgress {
  openedAt?: number;
  /** When the lesson was first marked as read. Earlier versions of the page did that by themselves, at the end of the text. `isMarkedRead` says whether the mark still stands. */
  readAt?: number;
  /** What the student said last about the lesson: read, or not read after all. Absent for a mark of an earlier version that they have said nothing about. */
  mark?: ReadMark;
  /** By question id. A self-explanation or a written proof keeps its answer and rating here too, under its exercise id. */
  questions: Record<string, QuestionResult>;
  /** Checked attempts at each exercise, oldest first, by exercise id. */
  exercises?: Record<string, Attempt[]>;
  /** For each derivation family, by exercise id: the number of stages finished, which is also the index (from 0) of the stage the student is at. */
  stages?: Record<string, number>;
  /** Review candidates for this section, by miss id. */
  misses?: Record<string, Miss>;
}
/** One unit's progress, by section id. */
export type UnitProgress = Record<string, SectionProgress>;

export const MAX_ANSWER_LENGTH = 4000;
const MAX_ENTRIES = 500;
const MAX_ATTEMPT_ROWS = 6000;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
const isId = (x: unknown): x is string => typeof x === "string" && ID.test(x);
const isRating = (x: unknown): x is Rating => RATINGS.includes(x as Rating);
const own = <T,>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);

// ---------------------------------------------------------------- pure changes

const EMPTY_SECTION: SectionProgress = { questions: {} };
export const sectionProgress = (p: UnitProgress, sectionId: string): SectionProgress => own(p, sectionId) ?? EMPTY_SECTION;

/** Each change returns the same object when there is nothing to change, so no write follows. */
export function markOpened(p: UnitProgress, sectionId: string, now: number): UnitProgress {
  const s = sectionProgress(p, sectionId);
  return s.openedAt !== undefined ? p : { ...p, [sectionId]: { ...s, openedAt: now } };
}
export function markRead(p: UnitProgress, sectionId: string, now: number): UnitProgress {
  const s = sectionProgress(p, sectionId);
  if (isMarkedRead(s)) return p;
  return { ...p, [sectionId]: { ...s, openedAt: s.openedAt ?? now, readAt: s.readAt ?? now, mark: { read: true, at: afterMark(s, now) } } };
}
/** Takes the mark back. Only the mark changes: answers, exercises, misses and the rest stay. */
export function markUnread(p: UnitProgress, sectionId: string, now: number): UnitProgress {
  const s = sectionProgress(p, sectionId);
  if (s.mark?.read === false) return p;
  return { ...p, [sectionId]: { ...s, mark: { read: false, at: afterMark(s, now) } } };
}
export const isMarkedRead = (s: SectionProgress): boolean => (s.mark ? s.mark.read : s.readAt !== undefined);
/** Later than the last word on the lesson, whatever the clock of the device says. */
const afterMark = (s: SectionProgress, now: number): number => (s.mark ? Math.max(now, s.mark.at + 1) : now);

/** Whether a lesson has a mark that the page made by itself and that the student has not confirmed or taken back. */
export const hasOldMarks = (p: UnitProgress): boolean => Object.values(p).some((s) => s.readAt !== undefined && !s.mark);
/** Lets the old marks stand. Each keeps its own time, so taking one back on another device, at whatever time, still wins. */
export function keepOldMarks(p: UnitProgress): UnitProgress {
  if (!hasOldMarks(p)) return p;
  return Object.fromEntries(Object.entries(p).map(([id, s]) => [id, s.readAt !== undefined && !s.mark ? { ...s, mark: { read: true, at: s.readAt } } : s]));
}
export function recordAnswer(p: UnitProgress, sectionId: string, questionId: string, result: QuestionResult): UnitProgress {
  const s = sectionProgress(p, sectionId);
  const next: QuestionResult = { ...result, answer: result.answer.slice(0, MAX_ANSWER_LENGTH) };
  const old = own(s.questions, questionId);
  if (old && old.answer === next.answer && old.rating === next.rating && old.at === next.at && String(old.ticks) === String(next.ticks)) return p;
  return { ...p, [sectionId]: { ...s, openedAt: s.openedAt ?? next.at, questions: { ...s.questions, [questionId]: next } } };
}

const EMPTY_ATTEMPTS: Attempt[] = [];
export const attemptsOf = (s: SectionProgress, exerciseId: string): Attempt[] => (s.exercises ? own(s.exercises, exerciseId) : undefined) ?? EMPTY_ATTEMPTS;
export const stageOf = (s: SectionProgress, exerciseId: string): number => (s.stages ? own(s.stages, exerciseId) : undefined) ?? 0;

/** Adds one checked attempt at an exercise. */
export function recordAttempt(p: UnitProgress, sectionId: string, exerciseId: string, attempt: Attempt): UnitProgress {
  const s = sectionProgress(p, sectionId);
  const old = attemptsOf(s, exerciseId);
  const next = mergeAttempts(old, [attempt]);
  if (next.length === old.length && next.every((a, i) => a === old[i])) return p;
  return { ...p, [sectionId]: { ...s, openedAt: s.openedAt ?? attempt.at, exercises: { ...s.exercises, [exerciseId]: next } } };
}

/** Moves a derivation family on to a later stage. It never moves back. */
export function recordStage(p: UnitProgress, sectionId: string, exerciseId: string, stage: number): UnitProgress {
  const s = sectionProgress(p, sectionId);
  if (!Number.isInteger(stage) || stage <= stageOf(s, exerciseId)) return p;
  return { ...p, [sectionId]: { ...s, stages: { ...s.stages, [exerciseId]: Math.min(stage, 99) } } };
}

/** What was rated. The student's own design has no right answer, so whatever its rating it is never a miss. */
export type RatedAs = "question" | "exercise" | "design";

/**
 * Saves an answer with its self-rating. A rating below "I had it" ("Partly"
 * as much as "I missed it") is also a miss, so the thing comes back in review.
 */
export function recordRated(p: UnitProgress, unitId: string, sectionId: string, itemId: string, result: QuestionResult, as: RatedAs = "question"): UnitProgress {
  const next = recordAnswer(p, sectionId, itemId, result);
  if (result.rating === "had-it" || as === "design") return next;
  return recordMiss(next, missOf(as, unitId, sectionId, itemId, result.rating === "missed" ? "self-rated-missed" : "self-rated-partly", result.at));
}

/** Notes a miss for the review queue. A later miss of the same thing replaces the earlier one. */
export function recordMiss(p: UnitProgress, miss: Miss): UnitProgress {
  const s = sectionProgress(p, miss.section);
  const old = s.misses ? own(s.misses, miss.id) : undefined;
  if (old && newerMiss(old, miss) === old) return p;
  return { ...p, [miss.section]: { ...s, misses: { ...s.misses, [miss.id]: miss } } };
}

/** Every miss of a unit, oldest first: what the review queue starts from. */
export function allMisses(p: UnitProgress): Miss[] {
  return Object.values(p)
    .flatMap((s) => Object.values(s.misses ?? {}))
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

const earliest = (a: number | undefined, b: number | undefined) => (a === undefined ? b : b === undefined ? a : Math.min(a, b));

/** The later word on a lesson; of two at the same time, the one that says it is read. */
const newerMark = (a: ReadMark | undefined, b: ReadMark | undefined): ReadMark | undefined => (!a ? b : !b ? a : a.at !== b.at ? (a.at > b.at ? a : b) : a.read ? a : b);

/** Which of two results for one question to keep: the later one, with a fixed tie-break. */
function newer(a: QuestionResult, b: QuestionResult): QuestionResult {
  if (a.at !== b.at) return a.at > b.at ? a : b;
  const key = (r: QuestionResult) => `${r.rating}\n${r.answer}\n${r.ticks ?? ""}`;
  return key(a) >= key(b) ? a : b;
}

/**
 * Combines two views of one unit's progress so that nothing is lost: the
 * earliest time a section was opened or read, the student's last word on whether it
 * is read, and the latest result for each question. The order of the two does not matter, and merging twice changes nothing.
 */
export function mergeProgress(a: UnitProgress, b: UnitProgress): UnitProgress {
  const out: UnitProgress = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const [x, y] = [own(a, id), own(b, id)];
    if (!x || !y) {
      out[id] = (x ?? y)!;
      continue;
    }
    const questions: Record<string, QuestionResult> = {};
    for (const q of new Set([...Object.keys(x.questions), ...Object.keys(y.questions)])) {
      const [r, s] = [own(x.questions, q), own(y.questions, q)];
      questions[q] = r && s ? newer(r, s) : (r ?? s)!;
    }
    const merged: SectionProgress = { questions };
    const openedAt = earliest(x.openedAt, y.openedAt);
    const readAt = earliest(x.readAt, y.readAt);
    if (openedAt !== undefined) merged.openedAt = openedAt;
    if (readAt !== undefined) merged.readAt = readAt;
    const mark = newerMark(x.mark, y.mark);
    if (mark) merged.mark = mark;
    if (x.exercises || y.exercises) {
      const [a, b] = [x.exercises ?? {}, y.exercises ?? {}];
      merged.exercises = {};
      for (const e of new Set([...Object.keys(a), ...Object.keys(b)])) merged.exercises[e] = mergeAttempts(own(a, e) ?? [], own(b, e) ?? []);
    }
    if (x.stages || y.stages) {
      const [a, b] = [x.stages ?? {}, y.stages ?? {}];
      merged.stages = {};
      for (const e of new Set([...Object.keys(a), ...Object.keys(b)])) merged.stages[e] = Math.max(own(a, e) ?? 0, own(b, e) ?? 0);
    }
    if (x.misses || y.misses) {
      const [a, b] = [x.misses ?? {}, y.misses ?? {}];
      merged.misses = {};
      for (const m of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const [r, t] = [own(a, m), own(b, m)];
        merged.misses[m] = r && t ? newerMiss(r, t) : (r ?? t)!;
      }
    }
    out[id] = merged;
  }
  return out;
}

export function sameProgress(a: UnitProgress, b: UnitProgress): boolean {
  return JSON.stringify(serializeProgress(a, 0)) === JSON.stringify(serializeProgress(b, 0));
}

// ---------------------------------------------------------------- the document

/**
 * The stored shape. Lists rather than maps keyed by id, so that ids (which
 * contain dots) are only ever stored as values.
 *   { v: 1, updatedAt,
 *     sections:  [{ id, openedAt?, readAt?, mark?: { read, at } }],
 *     questions: [{ section, id, answer, rating, at, ticks? }],
 *     attempts:  [{ section, exerciseId, at, correct, hintsUsed, stage? }],
 *     stages:    [{ section, exerciseId, stage }],
 *     misses:    [{ id, kind, unit, section, exerciseId | questionId, stage?, reason, at }] }
 * The last three lists are left out while they are empty.
 */
export function serializeProgress(p: UnitProgress, now: number): Record<string, unknown> {
  const sections: Record<string, unknown>[] = [];
  const questions: Record<string, unknown>[] = [];
  const attempts: Record<string, unknown>[] = [];
  const stages: Record<string, unknown>[] = [];
  const misses: Record<string, unknown>[] = [];
  for (const id of Object.keys(p).sort()) {
    const s = p[id]!;
    const row: Record<string, unknown> = { id };
    if (s.openedAt !== undefined) row.openedAt = s.openedAt;
    if (s.readAt !== undefined) row.readAt = s.readAt;
    if (s.mark) row.mark = { read: s.mark.read, at: s.mark.at };
    sections.push(row);
    for (const q of Object.keys(s.questions).sort()) {
      const r = s.questions[q]!;
      questions.push({ section: id, id: q, answer: r.answer, rating: r.rating, at: r.at, ...(r.ticks ? { ticks: [...r.ticks] } : {}) });
    }
    for (const e of Object.keys(s.exercises ?? {}).sort())
      for (const a of s.exercises![e]!) attempts.push({ section: id, exerciseId: e, at: a.at, correct: a.correct, hintsUsed: a.hintsUsed, ...(a.stage !== undefined ? { stage: a.stage } : {}), ...(a.partial ? { partial: true } : {}) });
    for (const e of Object.keys(s.stages ?? {}).sort()) stages.push({ section: id, exerciseId: e, stage: s.stages![e]! });
    for (const m of Object.keys(s.misses ?? {}).sort()) misses.push(serializeMiss(s.misses![m]!));
  }
  const doc: Record<string, unknown> = { v: 1, updatedAt: now, sections, questions };
  if (attempts.length) doc.attempts = attempts;
  if (stages.length) doc.stages = stages;
  if (misses.length) doc.misses = misses;
  return doc;
}

/** Stored data is untrusted: anything that is not well-formed is dropped, entry by entry. */
export function parseProgress(data: unknown): UnitProgress {
  const out: UnitProgress = {};
  if (!data || typeof data !== "object") return out;
  const d = data as Record<string, unknown>;
  if (d.v !== 1) return out;
  const section = (id: string) => own(out, id) ?? (out[id] = { questions: {} });
  if (Array.isArray(d.sections)) {
    for (const raw of d.sections.slice(0, MAX_ENTRIES)) {
      if (!raw || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      if (!isId(r.id)) continue;
      const s = section(r.id);
      if (isNum(r.openedAt)) s.openedAt = earliest(s.openedAt, r.openedAt);
      if (isNum(r.readAt)) s.readAt = earliest(s.readAt, r.readAt);
      const m = r.mark as Partial<ReadMark> | null | undefined;
      const mark = m && typeof m === "object" && typeof m.read === "boolean" && isNum(m.at) ? newerMark(s.mark, { read: m.read, at: m.at }) : undefined;
      if (mark) s.mark = mark;
    }
  }
  if (Array.isArray(d.questions)) {
    for (const raw of d.questions.slice(0, MAX_ENTRIES)) {
      if (!raw || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      if (!isId(r.section) || !isId(r.id) || typeof r.answer !== "string" || !isRating(r.rating) || !isNum(r.at)) continue;
      const s = section(r.section);
      const result: QuestionResult = { answer: r.answer.slice(0, MAX_ANSWER_LENGTH), rating: r.rating, at: r.at };
      if (Array.isArray(r.ticks)) result.ticks = r.ticks.filter(isId).slice(0, 12);
      const old = own(s.questions, r.id);
      s.questions[r.id] = old ? newer(old, result) : result;
    }
  }
  if (Array.isArray(d.attempts)) {
    for (const raw of d.attempts.slice(0, MAX_ATTEMPT_ROWS)) {
      if (!raw || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      const a = parseAttempt(r);
      if (!a || !isId(r.section) || !isId(r.exerciseId)) continue;
      const s = section(r.section);
      s.exercises ??= {};
      s.exercises[r.exerciseId] = mergeAttempts(own(s.exercises, r.exerciseId) ?? [], [a]);
    }
  }
  if (Array.isArray(d.stages)) {
    for (const raw of d.stages.slice(0, MAX_ENTRIES)) {
      if (!raw || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      if (!isId(r.section) || !isId(r.exerciseId) || !Number.isInteger(r.stage) || (r.stage as number) < 1 || (r.stage as number) > 99) continue;
      const s = section(r.section);
      s.stages ??= {};
      s.stages[r.exerciseId] = Math.max(own(s.stages, r.exerciseId) ?? 0, r.stage as number);
    }
  }
  if (Array.isArray(d.misses)) {
    for (const raw of d.misses.slice(0, MAX_ENTRIES * 2)) {
      if (!raw || typeof raw !== "object") continue;
      const m = parseMiss(raw as Record<string, unknown>);
      if (!m) continue;
      const s = section(m.section);
      s.misses ??= {};
      const old = own(s.misses, m.id);
      s.misses[m.id] = old ? newerMiss(old, m) : m;
    }
  }
  return out;
}

export function progressDoc(db: Db, uid: string, unitId: string): DocRef {
  return db.doc(studentRoot(uid)).collection("progress").doc(unitId);
}

// ---------------------------------------------------------------- the store

/**
 * waiting: storage has not connected yet. loading: reading. loaded: read and
 * merged. failed: the last read failed or could not be confirmed. off: there
 * is no storage in this view.
 */
export type LoadStatus = "waiting" | "loading" | "loaded" | "failed" | "off";

export interface ProgressSnapshot {
  units: Record<string, UnitProgress>;
  /** The least far along of the units' load states. */
  load: LoadStatus;
  /** True when a change could not be written and will be tried again. */
  saveFailed: boolean;
  /** True when a change is waiting to be written, or being written. */
  unsaved: boolean;
}

export interface StoreOptions {
  now?: () => number;
  /** How long to wait after a change before writing, so a burst becomes one write. */
  debounceMs?: number;
  /** Pause before the single retry of a failed write. */
  retryMs?: number;
  /** Pauses between repeated attempts to read; when they run out the store waits for `retry()` or a change. */
  reloadMs?: number[];
  /** How long a read or a write may take before it counts as failed. */
  timeoutMs?: number;
}

interface UnitState {
  data: UnitProgress;
  load: LoadStatus;
  /** Changed in memory since the last successful write. */
  dirty: boolean;
  writing: boolean;
  saveFailed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  reloads: number;
  reloadTimer: ReturnType<typeof setTimeout> | null;
}

const LOAD_ORDER: LoadStatus[] = ["off", "waiting", "failed", "loading", "loaded"];

export class ProgressStore {
  private units = new Map<string, UnitState>();
  private store: { db: Db; uid: string } | null = null;
  private listeners = new Set<() => void>();
  private cached: ProgressSnapshot | null = null;
  private readonly now: () => number;
  private readonly debounceMs: number;
  private readonly retryMs: number;
  private readonly reloadMs: number[];
  private readonly timeoutMs: number;

  constructor(unitIds: readonly string[], opts: StoreOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.debounceMs = opts.debounceMs ?? 600;
    this.retryMs = opts.retryMs ?? 1500;
    this.reloadMs = opts.reloadMs ?? [2000, 6000, 15000];
    this.timeoutMs = opts.timeoutMs ?? 15000;
    for (const id of unitIds)
      this.units.set(id, { data: {}, load: "waiting", dirty: false, writing: false, saveFailed: false, timer: null, reloads: 0, reloadTimer: null });
  }

  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };

  snapshot = (): ProgressSnapshot => {
    if (this.cached) return this.cached;
    const states = [...this.units.values()];
    const load = states.reduce<LoadStatus>((worst, u) => (LOAD_ORDER.indexOf(u.load) < LOAD_ORDER.indexOf(worst) ? u.load : worst), "loaded");
    this.cached = {
      units: Object.fromEntries([...this.units].map(([id, u]) => [id, u.data])),
      load,
      saveFailed: states.some((u) => u.saveFailed),
      unsaved: states.some((u) => u.dirty || u.writing),
    };
    return this.cached;
  };

  private changed(): void {
    this.cached = null;
    this.listeners.forEach((f) => f());
  }

  /** Storage is here: read every unit, then write whatever changed while it was away. */
  connect(db: Db, uid: string): void {
    if (this.store && this.store.db === db && this.store.uid === uid) return;
    this.store = { db, uid };
    for (const id of this.units.keys()) void this.load(id);
  }

  /** There is no storage in this view. Progress lasts until the page is closed. */
  unavailable(): void {
    if (this.store) return;
    for (const u of this.units.values()) u.load = "off";
    this.changed();
  }

  /** Applies a pure change to one unit. Nothing happens, and nothing is written, if it changes nothing. */
  change(unitId: string, f: (p: UnitProgress, now: number) => UnitProgress): void {
    const u = this.units.get(unitId);
    if (!u) return;
    const next = f(u.data, this.now());
    if (next === u.data) return;
    u.data = next;
    u.dirty = true;
    this.changed();
    this.schedule(unitId);
  }

  /** Tries again after a failed read or write. */
  retry(): void {
    for (const [id, u] of this.units) {
      if (u.load === "failed") {
        u.reloads = 0;
        void this.load(id);
      } else if (u.saveFailed) void this.flush(id);
    }
  }

  /** Writes pending changes now instead of after the usual pause. For when the page is about to be hidden or closed. */
  flushNow(): void {
    for (const [id, u] of this.units) {
      if (!u.dirty) continue;
      if (u.timer) clearTimeout(u.timer);
      u.timer = null;
      void this.flush(id);
    }
  }

  /** Stops timers. For tests and for a store that is being thrown away. */
  dispose(): void {
    for (const u of this.units.values()) {
      if (u.timer) clearTimeout(u.timer);
      if (u.reloadTimer) clearTimeout(u.reloadTimer);
      u.timer = u.reloadTimer = null;
    }
    this.listeners.clear();
  }

  private schedule(unitId: string): void {
    const u = this.units.get(unitId)!;
    if (u.timer) clearTimeout(u.timer);
    u.timer = setTimeout(() => {
      u.timer = null;
      void this.flush(unitId);
    }, this.debounceMs);
  }

  private async load(unitId: string): Promise<void> {
    const u = this.units.get(unitId)!;
    const store = this.store;
    if (!store || u.load === "loading" || u.load === "loaded") return;
    if (u.reloadTimer) clearTimeout(u.reloadTimer);
    u.reloadTimer = null;
    u.load = "loading";
    this.changed();
    const ok = await this.pull(unitId);
    if (ok) {
      u.load = "loaded";
      u.reloads = 0;
      this.changed();
      if (u.dirty && !u.timer) void this.flush(unitId);
      return;
    }
    u.load = "failed";
    this.changed();
    const pause = this.reloadMs[u.reloads];
    if (pause !== undefined) {
      u.reloads += 1;
      u.reloadTimer = setTimeout(() => {
        u.reloadTimer = null;
        void this.load(unitId);
      }, pause);
    }
  }

  /**
   * Reads the stored document and folds it into memory. Returns false when the
   * read failed, timed out, or only the offline copy answered "nothing there".
   */
  private async pull(unitId: string): Promise<boolean> {
    const u = this.units.get(unitId)!;
    const store = this.store;
    if (!store) return false;
    try {
      const snap = await within(progressDoc(store.db, store.uid, unitId).get(), this.timeoutMs);
      // "Nothing there" from the offline copy proves nothing about the real store.
      if (!snap.exists && snap.metadata?.fromCache === true) return false;
      if (snap.exists) {
        const merged = mergeProgress(parseProgress(snap.data()), u.data);
        if (!sameProgress(merged, u.data)) {
          u.data = merged;
          this.changed();
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * One attempt to write: read what is stored now (another tab or device may
   * have written since this one last looked), merge, and write the result.
   */
  private async push(unitId: string): Promise<boolean> {
    const u = this.units.get(unitId)!;
    const store = this.store;
    if (!store) return false;
    if (!(await this.pull(unitId))) return false;
    u.dirty = false;
    try {
      await within(progressDoc(store.db, store.uid, unitId).set(serializeProgress(u.data, this.now())), this.timeoutMs);
      return true;
    } catch {
      u.dirty = true;
      return false;
    }
  }

  private async flush(unitId: string): Promise<void> {
    const u = this.units.get(unitId)!;
    const store = this.store;
    if (!store || !u.dirty || u.writing) return;
    if (u.load !== "loaded") {
      // Never write a document that has not been read. A new change is a good moment to try reading again.
      if (u.load === "failed" && !u.reloadTimer) void this.load(unitId);
      return;
    }
    u.writing = true;
    try {
      while (u.dirty) {
        let ok = await this.push(unitId);
        if (!ok) {
          await new Promise((r) => setTimeout(r, this.retryMs)); // one retry covers a passing outage
          ok = await this.push(unitId);
        }
        if (!ok) {
          u.dirty = true;
          u.saveFailed = true;
          this.changed();
          break;
        }
        u.saveFailed = false;
        this.changed();
      }
    } finally {
      u.writing = false;
      this.changed();
    }
  }
}

/** A promise that fails if `p` has not settled in time, so a store that never answers cannot block for ever. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
