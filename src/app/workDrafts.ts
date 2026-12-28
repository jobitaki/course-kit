// Work in progress on exercises and typed but unsent prose, kept across a reload. A tablet throws away
// the page of a background tab and loads it again, and the draft store lives
// only as long as the page does. The contract with the host has no local
// storage (see src/platform/claude.d.ts), so the unfinished work goes where
// everything else goes: into the viewer's private subtree, as one small
// document, written with the same care as an exam's answers (a pause after
// the last change, a re-read and merge before every write, nothing on load).
// Pure functions and the document's spec; no React.
import { studentRoot } from "../course/current";
import type { CollectionRef, Db } from "../platform/claude";
import type { DocSpec } from "./docStore";
import { isWorkKey, MAX_WORK_LENGTH, type DraftStore } from "./drafts";

/** One piece of work: the draft text (JSON), or "" for work that was cleared, and when it was last changed. */
export interface WorkEntry {
  text: string;
  at: number;
}

export interface WorkDoc {
  entries: Readonly<Record<string, WorkEntry>>;
}

export const EMPTY_WORK: WorkDoc = { entries: {} };
/** The one document of the collection. */
export const WORK_DOC_ID = "drafts";

/**
 * At most this many pieces of work are kept; beyond it the ones changed longest ago go.
 * A cleared draft stays as an empty marker and counts, so the limit leaves room for many of them.
 */
export const MAX_WORK_ENTRIES = 200;
/** And at most this much text in all, so the document stays far below the store's size limit. */
export const MAX_WORK_TOTAL = 300_000;

/**
 * What is worth keeping across a reload: work on an exercise in a lesson or on
 * a practice page (`ex:`), an answer being written to a recall question or a
 * self-explanation (`answer:`), and a question for the professor that has not
 * been sent (`ask:`, which includes the office-hours box). A review card's
 * work is over when the card is, and an exam keeps its own answers.
 */
export const isKeptWork = (key: string): boolean => {
  if (key.length > 200) return false;
  const at = key.indexOf(":");
  const kind = key.slice(0, at);
  if (!(isWorkKey(key) || kind === "answer" || kind === "ask")) return false;
  const scope = key.slice(at + 1);
  return !scope.startsWith("review~") && !scope.startsWith("exam~");
};

const newer = (a: WorkEntry, b: WorkEntry): WorkEntry => (a.at !== b.at ? (a.at > b.at ? a : b) : a.text >= b.text ? a : b);

/** Cuts a set of entries down to the newest that fit. */
function capped(entries: Readonly<Record<string, WorkEntry>>): Record<string, WorkEntry> {
  const rows = Object.entries(entries).sort(([ka, a], [kb, b]) => b.at - a.at || (ka < kb ? -1 : 1));
  const out: Record<string, WorkEntry> = {};
  let total = 0;
  let n = 0;
  for (const [key, e] of rows) {
    if (n >= MAX_WORK_ENTRIES || total + e.text.length > MAX_WORK_TOTAL) continue;
    out[key] = e;
    total += e.text.length;
    n += 1;
  }
  return out;
}

/** Notes a change to one piece of work. Clearing it leaves a marker, so that an older copy on another device does not bring it back. */
export function putWork(d: WorkDoc, key: string, text: string, now: number): WorkDoc {
  if (!isKeptWork(key) || text.length > MAX_WORK_LENGTH) return d;
  const cur = Object.hasOwn(d.entries, key) ? d.entries[key] : undefined;
  if (cur ? cur.text === text : !text) return d;
  // Never older than what it replaces: the clock of this device may be behind another's.
  const at = Math.max(now, (cur?.at ?? 0) + 1);
  return { entries: capped({ ...d.entries, [key]: { text, at } }) };
}

export function mergeWork(a: WorkDoc, b: WorkDoc): WorkDoc {
  const entries: Record<string, WorkEntry> = { ...a.entries };
  for (const [key, e] of Object.entries(b.entries)) entries[key] = Object.hasOwn(entries, key) ? newer(entries[key]!, e) : e;
  return { entries: capped(entries) };
}

export function sameWork(a: WorkDoc, b: WorkDoc): boolean {
  const [ka, kb] = [Object.keys(a.entries), Object.keys(b.entries)];
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b.entries, k) && b.entries[k]!.text === a.entries[k]!.text && b.entries[k]!.at === a.entries[k]!.at);
}

/** `{ v: 1, updatedAt, entries: [{ key, text, at }] }`, newest first. */
export function serializeWork(d: WorkDoc, now: number): Record<string, unknown> {
  const entries = Object.entries(d.entries)
    .sort(([ka, a], [kb, b]) => b.at - a.at || (ka < kb ? -1 : 1))
    .map(([key, e]) => ({ key, text: e.text, at: e.at }));
  return { v: 1, updatedAt: now, entries };
}

/** Stored data is untrusted: anything that is not well-formed is left out, and a document that is not ours is null. */
export function parseWork(id: string, data: unknown): WorkDoc | null {
  if (id !== WORK_DOC_ID || !data || typeof data !== "object") return null;
  const rows = (data as Record<string, unknown>).entries;
  if (!Array.isArray(rows)) return null;
  const entries: Record<string, WorkEntry> = {};
  for (const raw of rows.slice(0, MAX_WORK_ENTRIES * 4)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.key !== "string" || !isKeptWork(r.key) || typeof r.text !== "string" || r.text.length > MAX_WORK_LENGTH) continue;
    if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at < 0) continue;
    const e = { text: r.text, at: r.at };
    entries[r.key] = Object.hasOwn(entries, r.key) ? newer(entries[r.key]!, e) : e;
  }
  return { entries: capped(entries) };
}

export function workCollection(db: Db, uid: string): CollectionRef {
  return db.doc(studentRoot(uid)).collection("work");
}

export const WORK_SPEC: DocSpec<WorkDoc> = { collection: workCollection, parse: parseWork, serialize: serializeWork, merge: mergeWork, same: sameWork };

// ---- the same work open in two tabs, or on two devices

/** Where the version of a piece of work is kept that is not the one on the page, when the two went different ways. */
const OTHER = "@other";
export const otherKey = (key: string): string => key + OTHER;
/** Only work and answers have a place on the page that offers the other version. */
const canOffer = (key: string): boolean => !key.endsWith(OTHER) && !key.startsWith("ask:") && key.length + OTHER.length <= 200;

/**
 * Keeps the draft store of this page and the stored document in step when the
 * same work is open elsewhere. It remembers, for each piece of work, the text
 * that the page and the store last had in common. So it can tell apart
 *   - work that went on elsewhere and not here: the page takes it over;
 *   - work that went on here and not elsewhere: it is written as it is;
 *   - work that went on in both places: what is on the page stays there, and
 *     the other version is kept beside it (`otherKey`) for the student to
 *     choose. Nothing is dropped without a word.
 */
export class WorkSync {
  /** What the page and the store last had in common. */
  private base = new Map<string, string>();
  /** What the document last said that the page has taken note of. */
  private seen = new Map<string, string>();
  constructor(private drafts: DraftStore) {}

  /** The student changed something: notes it in the document. */
  typed(cur: WorkDoc, key: string, text: string, now: number): WorkDoc {
    const next = putWork(cur, key, text, now);
    if (next !== cur) this.seen.set(key, text);
    return next;
  }

  /** What this page holds, put so that folding in what is stored loses nothing. */
  reconcile = (_id: string, stored: WorkDoc, mine: WorkDoc | undefined): WorkDoc | undefined => {
    const entries: Record<string, WorkEntry> = { ...mine?.entries };
    for (const [key, theirs] of Object.entries(stored.entries)) {
      const [base, own] = [this.base.get(key), Object.hasOwn(entries, key) ? entries[key]! : undefined];
      this.base.set(key, theirs.text);
      // Nothing was done here since, or both say the same: the later one is right.
      if (!own || own.text === base || own.text === theirs.text) continue;
      // Work was done here, so it stays, whatever the clock of the other device says.
      entries[key] = { text: own.text, at: Math.max(own.at, theirs.at + 1) };
      if (theirs.text && theirs.text !== base && canOffer(key)) entries[otherKey(key)] = { text: theirs.text, at: Math.max(own.at, theirs.at + 1) };
    }
    return mine && { entries };
  };
  wrote = (_id: string, value: WorkDoc): void => {
    for (const [key, e] of Object.entries(value.entries)) this.base.set(key, e.text);
  };

  /** Puts on the page what the document says anew. */
  apply(doc: WorkDoc): void {
    for (const [key, e] of Object.entries(doc.entries)) {
      if (this.seen.get(key) === e.text) continue;
      const first = !this.seen.has(key);
      this.seen.set(key, e.text);
      // What the last version of the page handed over is at most seconds old, and newer than what was stored.
      if (first && this.drafts.get(key)) continue;
      this.drafts.adopt(key, e.text);
    }
  }
}
