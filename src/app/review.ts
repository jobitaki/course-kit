// The spaced review queue. A card is something to meet again: an exercise or
// a retrieval question the student missed, or a saved professor thread they
// chose to keep practising. Cards move through four Leitner boxes, reviewed
// again after 1, 3, 7 and 16 days. One document per card:
//   data/users/<uid>/<course>/cards/<cardId>
//
// Decisions:
//   - A right answer moves a card up one box and makes it due after that
//     box's interval. In the last box it stays there, due every 16 days: a
//     card never retires by itself (the student can remove it).
//   - A wrong answer ("partly" counts as wrong) sends it back to box 1, due
//     the next day.
//   - A new card is in box 1 and due the day after it was made. "Review now"
//     makes any card due today.
//   - A miss does not write a card when it happens. The queue is worked out
//     from the stored cards and the misses kept in progress (`effectiveCards`),
//     and a card made from a miss is first written when the student acts on
//     it. So loading a page never writes, and a miss on another device shows
//     up here too.
//   - A removed card is kept as a small "removed" record, so the miss it came
//     from does not bring it straight back. A later miss does, and so does
//     adding a thread again: both start the card afresh (`addedAt`). A review
//     made in a tab that had not seen the removal does not.
// Pure functions, no React.
import { course, studentRoot } from "../course/current";
import type { CollectionRef, Db } from "../platform/claude";
import type { Miss } from "./attempts";
import { moved, stageNow } from "../course/moved";
import { addDays, dayOf, earlierDay, isDay, type Day } from "./clock";
import type { DocSpec } from "./docStore";
import { hashSeed, interleave, rng } from "./random";

/** Days until the next review, by box: box 1 first. */
export const INTERVALS: readonly number[] = [1, 3, 7, 16];
export const LAST_BOX = INTERVALS.length;
export const intervalOf = (box: number): number => INTERVALS[Math.max(1, Math.min(LAST_BOX, box)) - 1]!;

export type CardResult = "right" | "wrong";
export const MAX_HISTORY = 20;
/** At most this many cards in one sitting: its end is always in sight. */
export const SESSION_CAP = 10;
/** And at most this many heavy ones among them. */
export const HEAVY_A_SITTING = 2;

export interface CardSource {
  kind: "exercise" | "question" | "thread";
  /** The unit's id, or "general" for a free office-hours thread. */
  unit: string;
  /** The section's id, or "office-hours" for a free thread. */
  section: string;
  exerciseId?: string;
  questionId?: string;
  threadId?: string;
  /** For a derivation family: the stage that was missed. */
  stage?: number;
}

export interface Card {
  v: 1;
  id: string;
  source: CardSource;
  /** 1 to 4. */
  box: number;
  /** The local calendar day it is next due. */
  due: Day;
  createdAt: number;
  updatedAt: number;
  /**
   * When this card was last started afresh: made from a miss, added from a
   * thread, or brought back after being removed. Left out while it is the
   * same as `createdAt`. A removal counts against every copy started before it.
   */
  addedAt?: number;
  /** The latest reviews, oldest first. */
  history: { at: number; result: CardResult }[];
  /** Set when the student removed the card. */
  removedAt?: number;
}

// ---- Ids ------------------------------------------------------------------------

const safe = (s: string) => s.replace(/[^A-Za-z0-9-]/g, "_");
/** A card's document id: letters, digits, hyphens and underscores only. */
export const itemCardId = (kind: "exercise" | "question", section: string, itemId: string): string => `${kind === "exercise" ? "x" : "q"}-${safe(section)}--${safe(itemId)}`.slice(0, 200);
export const missCardId = (m: Miss): string => itemCardId(m.kind, m.section, (m.kind === "exercise" ? m.exerciseId : m.questionId) ?? "");
export const threadCardId = (threadId: string): string => `t-${safe(threadId)}`.slice(0, 200);

export function sourceOfMiss(m: Miss): CardSource {
  const s: CardSource = { kind: m.kind, unit: m.unit, section: m.section };
  if (m.kind === "exercise") s.exerciseId = m.exerciseId;
  else s.questionId = m.questionId;
  if (m.stage !== undefined) s.stage = m.kind === "exercise" ? stageNow(m.exerciseId ?? "", m.stage, m.at) : m.stage;
  return s;
}

export function sourceOfThread(t: { id: string; unit: number; passageId: string }): CardSource {
  return { kind: "thread", unit: course().units.find((u) => u.number === t.unit)?.id ?? (t.unit >= 0 ? `u${t.unit}` : "general"), section: t.passageId, threadId: t.id };
}

// ---- Leitner ----------------------------------------------------------------------

/** A new card: box 1, due the day after it was made. */
export function newCard(id: string, source: CardSource, now: number): Card {
  return { v: 1, id, source, box: 1, due: addDays(dayOf(now), 1), createdAt: now, updatedAt: now, history: [] };
}

/** The card after a review on `today`. Right: up one box (the last box keeps it). Wrong: back to box 1. */
export function answerCard(card: Card, result: CardResult, today: Day, now: number): Card {
  const box = result === "right" ? Math.min(LAST_BOX, card.box + 1) : 1;
  const { removedAt: _gone, ...rest } = card;
  return { ...rest, box, due: addDays(today, intervalOf(box)), updatedAt: Math.max(now, card.updatedAt + 1), history: [...card.history, { at: now, result }].slice(-MAX_HISTORY) };
}

/** "Review now": the card is due today. */
export function dueNow(card: Card, today: Day, now: number): Card {
  if (card.due <= today && card.removedAt === undefined) return card;
  const { removedAt: _gone, ...rest } = card;
  return { ...rest, due: earlierDay(card.due, today), updatedAt: Math.max(now, card.updatedAt + 1) };
}

/** When a card was last started afresh. */
export const addedAtOf = (card: Pick<Card, "createdAt" | "addedAt">): number => card.addedAt ?? card.createdAt;

/** A card started afresh at `now`, keeping the reviews of the one it replaces. */
export function readdCard(id: string, source: CardSource, old: Card | undefined, now: number): Card {
  if (!old) return newCard(id, source, now);
  const at = Math.max(now, old.updatedAt + 1, (old.removedAt ?? 0) + 1);
  const createdAt = Math.min(old.createdAt, at);
  return { ...newCard(id, source, at), createdAt, ...(at !== createdAt ? { addedAt: at } : {}), history: old.history };
}

export function removeCard(card: Card, now: number): Card {
  if (card.removedAt !== undefined) return card;
  const at = Math.max(now, card.updatedAt + 1);
  return { ...card, removedAt: at, updatedAt: at };
}

/**
 * When a card is really due. No card is ever scheduled further away than its
 * box's interval, so a due date beyond today plus that interval can only come
 * from a clock that was wrong when it was written (set ahead, then put
 * right), or from a damaged record. Such a card is not left in the far
 * future: it is due on the day its last change plus the interval gives, and
 * today at the latest. (Pulling it back to "today plus the interval", as an
 * earlier version did, never made it due: the limit moved with every day.)
 * A clock set back only makes cards due a little later.
 */
export function effectiveDue(card: Pick<Card, "box" | "due" | "updatedAt">, today: Day): Day {
  const interval = intervalOf(card.box);
  if (card.due <= addDays(today, interval)) return card.due;
  return earlierDay(today, addDays(dayOf(card.updatedAt), interval));
}
export const isDue = (card: Pick<Card, "box" | "due" | "updatedAt">, today: Day): boolean => effectiveDue(card, today) <= today;

// ---- The document -------------------------------------------------------------------

const ITEM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const isItem = (x: unknown): x is string => typeof x === "string" && ITEM.test(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

export function serializeCard(c: Card): Record<string, unknown> {
  const source: Record<string, unknown> = { kind: c.source.kind, unit: c.source.unit, section: c.source.section };
  if (c.source.exerciseId !== undefined) source.exerciseId = c.source.exerciseId;
  if (c.source.questionId !== undefined) source.questionId = c.source.questionId;
  if (c.source.threadId !== undefined) source.threadId = c.source.threadId;
  if (c.source.stage !== undefined) source.stage = c.source.stage;
  const doc: Record<string, unknown> = { v: 1, id: c.id, source, box: c.box, due: c.due, createdAt: c.createdAt, updatedAt: c.updatedAt, history: c.history.map((h) => ({ at: h.at, result: h.result })) };
  if (c.removedAt !== undefined) doc.removedAt = c.removedAt;
  if (c.addedAt !== undefined && c.addedAt !== c.createdAt) doc.addedAt = c.addedAt;
  return doc;
}

/** Stored data is untrusted: anything that is not a well-formed card is dropped. */
export function parseCard(id: string, data: unknown): Card | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const s = d.source as Record<string, unknown> | null;
  if (d.v !== 1 || !s || typeof s !== "object") return null;
  if (!Number.isInteger(d.box) || (d.box as number) < 1 || (d.box as number) > LAST_BOX || !isDay(d.due) || !isNum(d.createdAt) || !isNum(d.updatedAt)) return null;
  if (!isItem(s.unit) || !isItem(s.section)) return null;
  const source: CardSource = { kind: "thread", unit: s.unit, section: s.section };
  if (s.kind === "exercise" && isItem(s.exerciseId)) Object.assign(source, { kind: "exercise", exerciseId: s.exerciseId });
  else if (s.kind === "question" && isItem(s.questionId)) Object.assign(source, { kind: "question", questionId: s.questionId });
  else if (s.kind === "thread" && isItem(s.threadId)) source.threadId = s.threadId;
  else return null;
  if (s.stage !== undefined) {
    if (!Number.isInteger(s.stage) || (s.stage as number) < 0 || (s.stage as number) > 99) return null;
    source.stage = s.stage as number;
  }
  // The id must be the one its source gives, so a card always sits where it is looked for.
  const want = source.kind === "thread" ? threadCardId(source.threadId!) : itemCardId(source.kind, source.section, (source.exerciseId ?? source.questionId)!);
  if (id !== want) return null;
  const history: Card["history"] = [];
  if (Array.isArray(d.history)) {
    for (const raw of d.history.slice(-MAX_HISTORY * 2)) {
      const h = raw as Record<string, unknown> | null;
      if (h && typeof h === "object" && isNum(h.at) && (h.result === "right" || h.result === "wrong")) history.push({ at: h.at, result: h.result });
    }
  }
  const card: Card = { v: 1, id, source, box: d.box as number, due: d.due, createdAt: d.createdAt, updatedAt: d.updatedAt, history: tidyHistory(history) };
  if (isNum(d.removedAt)) card.removedAt = d.removedAt;
  if (isNum(d.addedAt) && d.addedAt !== card.createdAt) card.addedAt = d.addedAt;
  return card;
}

function tidyHistory(h: Card["history"]): Card["history"] {
  const seen = new Map<string, Card["history"][number]>();
  for (const x of h) seen.set(`${String(x.at).padStart(16, "0")}/${x.result}`, x);
  return [...seen.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, v]) => v)
    .slice(-MAX_HISTORY);
}

/**
 * Where a copy of a card stands, for merging. A live copy stands at the time
 * it was started afresh, a removed one at the time it was removed.
 */
const epochOf = (c: Card): number => (c.removedAt !== undefined ? c.removedAt : addedAtOf(c));
const tieKey = (c: Card) => JSON.stringify(serializeCard({ ...c, history: [], createdAt: 0 }));

/** True when `a` is the copy to keep of the two. A total order, so merging in any order gives the same card. */
function beats(a: Card, b: Card): boolean {
  const [ea, eb] = [epochOf(a), epochOf(b)];
  if (ea !== eb) return ea > eb;
  const [ra, rb] = [a.removedAt !== undefined, b.removedAt !== undefined];
  if (ra !== rb) return ra;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return tieKey(a) >= tieKey(b);
}

/**
 * Two views of one card (two tabs, two devices) as one, with every review
 * either of them knows of. The order does not matter and merging twice
 * changes nothing.
 *   - A removal beats every copy that was started before it, however late
 *     that copy was last reviewed: a tab that had not seen the removal cannot
 *     bring the card back by answering it or by "Review now".
 *   - A copy started afresh after the removal (a later miss, "Add to review"
 *     again) beats the removal, and beats copies from before it.
 *   - Between two live copies started at the same time, the one changed last.
 */
export function mergeCard(a: Card, b: Card): Card {
  const winner = beats(a, b) ? a : b;
  const { addedAt: _own, ...rest } = winner;
  const createdAt = Math.min(a.createdAt, b.createdAt);
  // The winner keeps the time it was started afresh, even when the other copy shows that the card itself is older.
  const addedAt = addedAtOf(winner);
  return { ...rest, createdAt, ...(addedAt !== createdAt ? { addedAt } : {}), history: tidyHistory([...a.history, ...b.history]) };
}

export const sameCard = (a: Card, b: Card): boolean => JSON.stringify(serializeCard(a)) === JSON.stringify(serializeCard(b));

export function cardsCollection(db: Db, uid: string): CollectionRef {
  return db.doc(studentRoot(uid)).collection("cards");
}

export const CARD_SPEC: DocSpec<Card> = {
  collection: cardsCollection,
  parse: parseCard,
  serialize: (c) => serializeCard(c),
  merge: mergeCard,
  same: sameCard,
};

// ---- The queue ------------------------------------------------------------------------

/** What is known about saved threads: which exist, and whether that list is the store's own word. */
export interface ThreadsKnown {
  ids: ReadonlySet<string>;
  /** False while threads are loading, failed to load, or come from the offline copy. */
  confirmed: boolean;
}

/**
 * Every card there is right now, each once: the stored ones, changed by any
 * miss that came after them, and one for each miss that has no card yet.
 *   - A miss with no card: a new card, made at the time of the miss.
 *   - A miss later than the card's last change: the card is back in box 1,
 *     due the day after the miss (or earlier, if it was already due sooner).
 *   - A removed card stays away until a miss later than the removal; it then starts afresh, with its old reviews.
 *   - A thread card whose thread has been deleted is left out.
 * Nothing here is written anywhere: a card is stored when the student acts on it.
 */
export function effectiveCards(stored: Readonly<Record<string, Card>>, misses: readonly Miss[], threads: ThreadsKnown): Card[] {
  const out = new Map<string, Card>();
  for (const c of Object.values(stored)) {
    if (c.removedAt !== undefined) continue;
    if (c.source.kind === "thread" && threads.confirmed && !threads.ids.has(c.source.threadId ?? "")) continue;
    out.set(c.id, c);
  }
  // One miss per item at most is kept in progress; should two units ever name the same item, the later one counts.
  const latest = new Map<string, Miss>();
  for (const m of misses) {
    const id = missCardId(m);
    const old = latest.get(id);
    if (!old || m.at > old.at) latest.set(id, m);
  }
  for (const [id, m] of latest) {
    const have = Object.hasOwn(stored, id) ? stored[id] : undefined;
    if (!have) {
      // The card's first due date is the day after the miss as this device's time zone has it; it is fixed once the card is stored.
      out.set(id, newCard(id, sourceOfMiss(m), m.at));
    } else if (have.removedAt !== undefined) {
      if (m.at > have.removedAt) out.set(id, readdCard(id, sourceOfMiss(m), have, m.at));
    } else if (m.at > have.updatedAt) {
      // A miss whose time is not later than the card's last change is taken as already counted. A miss made on a device whose clock
      // runs behind can be passed over this way; the next miss or review puts it right.
      out.set(id, { ...have, source: sourceOfMiss(m), box: 1, due: earlierDay(have.due, addDays(dayOf(m.at), 1)) });
    }
  }
  // A stored card says which stage was missed but not when. The miss itself does: it decides where a stage has been put in between.
  for (const [id, m] of latest) {
    const card = out.get(id);
    if (card && m.stage !== undefined && Object.hasOwn(moved().insertedStages, m.exerciseId ?? "")) out.set(id, { ...card, source: sourceOfMiss(m) });
  }
  return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The cards due on `today`, longest overdue first. */
export function dueCards(cards: readonly Card[], today: Day): Card[] {
  return cards
    .filter((c) => isDue(c, today))
    .sort((a, b) => {
      const [x, y] = [effectiveDue(a, today), effectiveDue(b, today)];
      return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

export interface Session {
  /** The cards of this sitting, in the order to meet them. */
  cards: Card[];
  /** How many more are due after these. */
  more: number;
}

/**
 * One sitting: at most `cap` due cards, put in an order that mixes sections
 * (and, where it can, kinds of card), so that two cards from one section meet
 * only when nothing else is left. When more than `cap` are due, the sitting
 * is not simply the longest overdue (after a big day those are often all from
 * one chapter): the sections take turns, each giving its longest overdue card,
 * the section whose card has waited longest going first. The choice is the
 * same all day for the same cards; `round` counts the sittings of a day and
 * changes the order they come in.
 *
 * With `heavy` (which cards ask for much) a sitting has two of those at most,
 * and the light ones stand between them; `first` are the ids to begin with.
 */
export function buildSession(cards: readonly Card[], today: Day, round = 0, cap = SESSION_CAP, { heavy, first = [] }: { heavy?: (c: Card) => boolean; first?: readonly string[] } = {}): Session {
  const due = dueCards(cards, today);
  const much = heavy ? due.filter(heavy).slice(HEAVY_A_SITTING) : [];
  const pool = due.filter((c) => !much.includes(c));
  const taken = pool.length <= cap ? pool : spreadOverSections(pool, today, cap);
  const mix = (seed: string) => interleave(taken, (c) => c.source.section, rng(hashSeed(seed)), (c) => `${c.source.unit}/${c.source.kind}`);
  let order = mix(`${today}/${round}`);
  if (heavy) {
    // Of a number of mixed orders the one that keeps the heavy cards apart and does not open with one. The first of the best, so it is the same each time.
    const cost = (list: readonly Card[]) => list.filter((c, i) => heavy(c) && (i === 0 || heavy(list[i - 1]!))).length;
    let best = cost(order);
    for (let i = 1; i < 60 && best > 0; i++) {
      const other = mix(`${today}/${round}/${i}`);
      if (cost(other) < best) [order, best] = [other, cost(other)];
    }
  }
  const front = first.flatMap((id) => order.filter((c) => c.id === id));
  return { cards: [...front, ...order.filter((c) => !front.includes(c))], more: due.length - taken.length };
}

/** `cap` of the due cards (given longest overdue first), taken a section at a time. */
function spreadOverSections(due: readonly Card[], today: Day, cap: number): Card[] {
  const groups = new Map<string, Card[]>();
  for (const c of due) groups.set(c.source.section, [...(groups.get(c.source.section) ?? []), c]);
  // Sections whose next cards have waited equally long go in an order that depends on the day, not on their names.
  const rank = new Map([...groups.keys()].map((g) => [g, hashSeed(`${today}/${g}`)]));
  const taken: Card[] = [];
  while (taken.length < cap) {
    const turn = [...groups.entries()]
      .filter(([, left]) => left.length > 0)
      .sort(([ga, a], [gb, b]) => {
        const [x, y] = [effectiveDue(a[0]!, today), effectiveDue(b[0]!, today)];
        return x < y ? -1 : x > y ? 1 : rank.get(ga)! - rank.get(gb)! || (ga < gb ? -1 : 1);
      });
    if (turn.length === 0) break;
    for (const [, left] of turn) {
      if (taken.length >= cap) break;
      taken.push(left.shift()!);
    }
  }
  return taken;
}

// ---- A session across a republish of the page -------------------------------------------------

/** A sitting as far as it has got: its cards in order, which one is on screen, and what was answered. */
export interface SessionAt extends Session {
  index: number;
  round: number;
  results: Record<string, CardResult>;
}

/** What of a sitting is handed to the next version of the page: ids only, the cards themselves are in storage. */
export function sessionToHot(s: SessionAt | null, today: Day, rounds: number): unknown {
  if (!s) return rounds > 0 ? { day: today, rounds } : undefined;
  return { day: today, rounds, cards: s.cards.map((c) => c.id), more: s.more, index: s.index, round: s.round, results: s.results };
}

/**
 * The sitting the last version of the page was in, found again among the
 * cards as storage has them now. The data crossed a reload and is checked
 * like stored data. A sitting from another day is over; a card that is gone
 * is left out, and the place in the sitting moves up with it.
 */
export function sessionFromHot(data: unknown, cards: readonly Card[], today: Day): { session: SessionAt | null; rounds: number } | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.day !== today) return null;
  const count = (x: unknown): number => (typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 10_000 ? x : 0);
  const rounds = count(d.rounds);
  if (!Array.isArray(d.cards)) return { session: null, rounds };
  const byId = new Map(cards.filter((c) => c.removedAt === undefined).map((c) => [c.id, c]));
  const index = count(d.index);
  const kept: Card[] = [];
  let at = 0;
  d.cards.slice(0, 200).forEach((id, i) => {
    const card = typeof id === "string" ? byId.get(id) : undefined;
    if (!card || kept.includes(card)) return;
    if (i < index) at += 1;
    kept.push(card);
  });
  if (kept.length === 0) return { session: null, rounds };
  const results: Record<string, CardResult> = {};
  if (d.results && typeof d.results === "object")
    for (const c of kept) {
      const r = (d.results as Record<string, unknown>)[c.id];
      if (r === "right" || r === "wrong") results[c.id] = r;
    }
  return { session: { cards: kept, more: count(d.more), index: Math.min(at, kept.length), round: count(d.round), results }, rounds };
}
