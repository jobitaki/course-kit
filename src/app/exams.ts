// Unit exams: ten questions, cumulative, no hints and no professor, nothing
// judged until the whole exam is handed in. One document per unit:
//   data/users/<uid>/<course>/exams/<unitId>
// holding the attempt in progress (so it survives a reload) and past results.
//
// Decisions:
//   - Which earlier units an exam looks back over is `examSources` in
//     course/pool.ts. The functions here are given the questions of just
//     those units (`examPoolOf`) and take every unit in them as fair game.
//   - Unit N's exam takes 7 questions from unit N and 3 from the units before
//     it (all 10 from the unit when there is nothing before it). The 3 are
//     spread over the earlier units (one each when there are three, as even
//     as can be otherwise); inside a unit they are spread over chapters and
//     sections. At most 2 self-explanations. The order is a seeded shuffle in
//     which no two neighbours come from one section when that is possible, so
//     an earlier unit's question can be anywhere. The mix depends only on
//     the attempt's seed.
//   - In an exam a "step a term" question asks for the next step only, and a
//     derivation or proof family asks for its last stage.
//   - Every question the checker marks wrong, and every self-explanation rated
//     below "I had it", becomes a miss, which feeds the review queue.
// Pure functions, no React.
import type { Exercise } from "../course/types";
import { studentRoot } from "../course/current";
import { isSelfRated, kindOf } from "../course/kinds";
import type { ExamAnswer, ItemGrade } from "../course/plugin";
import { examStage, type PoolItem } from "../course/pool";
import type { CollectionRef, Db } from "../platform/claude";
import type { DocSpec } from "./docStore";
import { MAX_ANSWER_TEXT } from "./examText";
import { RATINGS, type Rating } from "./progress";
import { hashSeed, mixed, rng, shuffled } from "./random";

export type { ExamAnswer, ItemGrade };
/** The stage of a family of stages an exam asks for (`course/pool.ts`). */
export { examStage, MAX_ANSWER_TEXT };

export const EXAM_SIZE = 10;
/** How many of the ten come from the exam's own unit when there are earlier units. */
export const OWN_SHARE = 7;
export const MAX_EXPLAIN = 2;

// ---- Choosing the questions -------------------------------------------------------

/** True when a unit has enough questions of its own for an exam. */
export function examReady(pool: readonly PoolItem[], unitIndex: number): boolean {
  const own = pool.filter((p) => p.unitIndex === unitIndex).length;
  const earlier = pool.filter((p) => p.unitIndex < unitIndex).length;
  // At most three of the ten may come from earlier units, so this also says the unit has seven of its own.
  return own + Math.min(earlier, EXAM_SIZE - OWN_SHARE) >= EXAM_SIZE;
}

const keyOf = (p: Pick<PoolItem, "section" | "exercise">) => `${p.section}/${p.exercise.id}`;

/**
 * A chapter's items in the order to take them. Each next item is drawn from
 * those left, an item of a section already drawn from counting for less each
 * time (a third, a fifth, ...). So the sections still spread, but an item of
 * a small section is no longer far more likely to be asked than an item of a
 * large one, as it was when the sections simply took turns.
 */
function chapterOrder(items: readonly PoolItem[], rand: () => number): PoolItem[] {
  const left = shuffled(items, rand);
  const drawn = new Map<string, number>();
  const out: PoolItem[] = [];
  while (left.length > 0) {
    const weights = left.map((p) => 1 / (1 + 2 * (drawn.get(p.section) ?? 0)));
    let at = rand() * weights.reduce((a, b) => a + b, 0);
    let pick = left.length - 1;
    for (let i = 0; i < weights.length; i++) {
      at -= weights[i]!;
      if (at < 0) {
        pick = i;
        break;
      }
    }
    const [item] = left.splice(pick, 1);
    drawn.set(item!.section, (drawn.get(item!.section) ?? 0) + 1);
    out.push(item!);
  }
  return out;
}

/**
 * Up to `count` items of a group, the chapters taking turns, so that they spread over chapters and sections.
 * `twins` holds the twin groups (`twin` of an exercise) that have an item in the exam already; none gets a second one.
 */
function spread(items: readonly PoolItem[], count: number, rand: () => number, explainLeft: { n: number }, twins: Set<string>): PoolItem[] {
  const chapters = new Map<string, PoolItem[]>();
  for (const item of items) chapters.set(item.chapter, [...(chapters.get(item.chapter) ?? []), item]);
  const queues = shuffled([...chapters.values()], rand).map((list) => chapterOrder(list, rand));
  const picked: PoolItem[] = [];
  const skipped: PoolItem[] = [];
  for (let turn = 0; picked.length < count && queues.some((q) => q.length > 0); turn++) {
    const q = queues[turn % queues.length]!;
    while (q.length > 0) {
      const item = q.shift()!;
      if (item.exercise.twin !== undefined && twins.has(item.exercise.twin)) continue;
      if (isSelfRated(item.exercise) && explainLeft.n <= 0) {
        skipped.push(item);
        continue;
      }
      if (isSelfRated(item.exercise)) explainLeft.n -= 1;
      picked.push(item);
      if (item.exercise.twin !== undefined) twins.add(item.exercise.twin);
      break;
    }
  }
  // Not enough without more self-explanations: take them after all.
  while (picked.length < count && skipped.length > 0) {
    const item = skipped.shift()!;
    if (item.exercise.twin !== undefined) {
      if (twins.has(item.exercise.twin)) continue;
      twins.add(item.exercise.twin);
    }
    picked.push(item);
  }
  return picked;
}

/**
 * Up to `count` items from the units before the exam's own, the units taking
 * turns in a seeded order: one from each when there are `count` units or
 * more, as even as possible when there are fewer (two units and three
 * questions: two from one, one from the other). A unit that runs out is
 * passed over. Inside a unit the questions spread over chapters and sections.
 */
function spreadUnits(items: readonly PoolItem[], count: number, rand: () => number, explainLeft: { n: number }, twins: Set<string>): PoolItem[] {
  const byUnit = new Map<number, PoolItem[]>();
  for (const item of items) byUnit.set(item.unitIndex, [...(byUnit.get(item.unitIndex) ?? []), item]);
  const units = shuffled([...byUnit.keys()].sort((a, b) => a - b), rand);
  const quota = new Map<number, number>(units.map((u) => [u, 0]));
  let left = Math.min(count, items.length);
  while (left > 0) {
    for (const u of units) {
      if (left === 0) break;
      if (quota.get(u)! >= byUnit.get(u)!.length) continue;
      quota.set(u, quota.get(u)! + 1);
      left -= 1;
    }
  }
  return units.flatMap((u) => spread(byUnit.get(u)!, quota.get(u)!, rand, explainLeft, twins));
}

/** How many questions an exam takes from its own unit and from the units before it, and which of those have any to give. */
export function examMix(pool: readonly PoolItem[], unitIndex: number, size = EXAM_SIZE): { own: number; earlier: number; earlierUnits: number[] } {
  const own = pool.filter((p) => p.unitIndex === unitIndex).length;
  const before = pool.filter((p) => p.unitIndex < unitIndex);
  const wantOwn = Math.min(own, size - Math.min(before.length, size - OWN_SHARE));
  return { own: wantOwn, earlier: Math.min(before.length, size - wantOwn), earlierUnits: [...new Set(before.map((p) => p.unitIndex))].sort((a, b) => a - b) };
}

/** The mix of an exam in words, for its first page: what `selectExam` really does. `name(i)` names unit i. */
export function mixText(pool: readonly PoolItem[], unitIndex: number, name: (unitIndex: number) => string): string {
  const mix = examMix(pool, unitIndex);
  const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  const units = mix.earlierUnits.map(name);
  if (mix.earlier === 0 || units.length === 0) return `${mix.own} questions, all from the lessons of this unit, in a mixed order.`;
  const k = units.length;
  const each = Math.floor(mix.earlier / k);
  const from =
    k === 1
      ? `${mix.earlier} from ${units[0]}`
      : mix.earlier <= k
        ? mix.earlier === k
          ? `one each from ${list(units)}`
          : `${mix.earlier} from ${list(units)}, no two from one unit`
        : mix.earlier % k === 0
          ? `${each} each from ${list(units)}`
          : k === 2
            ? `${each + 1} from one of ${list(units)} and ${each} from the other`
            : `${mix.earlier} from ${list(units)}, ${each} or ${each + 1} from each`;
  const join = from.includes(" from the other") ? ", " : " and ";
  return `${mix.own + mix.earlier} questions: ${mix.own} from this unit${join}${from}, in a mixed order, so an earlier unit's question can come anywhere.`;
}

/** The optional lessons that an exam could ask about, for its first page: how many a unit has, and how many of them are marked as read. */
export interface OptionalLessons {
  unit: string;
  lessons: number;
  /** Null while it is not known which lessons are read. */
  read: number | null;
}
/**
 * What the first page of an exam says of optional lessons, so that who went the short way knows what is asked. One sentence for each
 * unit that has any. `asked` is false when the pool was too small without them, and questions about them can come after all.
 */
export function optionalText(units: readonly OptionalLessons[], asked: "read" | "all"): string | null {
  if (!units.length) return null;
  if (asked === "all") return `Some lessons in ${units.map((u) => u.unit).join(" and ")} are optional. This exam can ask about them even if you have not marked them as read.`;
  return units
    .map(({ unit, lessons, read }) => `${unit} has ${lessons === 1 ? "one optional lesson" : `${lessons} optional lessons`}. This exam asks only about those you have marked as read${read === null ? "" : read === 0 ? ": none so far, so nothing in it comes from them" : read === lessons ? ": you have read all of them" : `: ${read} so far`}.`)
    .join(" ");
}

/**
 * The questions of one attempt at a unit's exam. The same seed gives the
 * same questions in the same order; no question is taken twice, and no two that
 * are twins. Fewer than
 * `size` come back only when the pool itself is smaller.
 */
export function selectExam(pool: readonly PoolItem[], unitIndex: number, seed: number, size = EXAM_SIZE): PoolItem[] {
  const rand = rng(seed);
  const own = pool.filter((p) => p.unitIndex === unitIndex);
  const earlier = pool.filter((p) => p.unitIndex < unitIndex);
  // Three from earlier units when they have three; what they lack, the unit's own questions make up, and the other way round.
  const wantOwn = Math.min(own.length, size - Math.min(earlier.length, size - OWN_SHARE));
  const explainLeft = { n: MAX_EXPLAIN };
  const twins = new Set<string>();
  const fromOwn = spread(own, wantOwn, rand, explainLeft, twins);
  const fromEarlier = spreadUnits(earlier, Math.min(earlier.length, size - fromOwn.length), rand, explainLeft, twins);
  const all = [...fromOwn, ...fromEarlier];
  // Twins that were passed over can leave the earlier units short: the unit's own questions make that up too.
  if (all.length < size && twins.size > 0) all.push(...spread(own.filter((p) => !fromOwn.includes(p)), size - all.length, rand, explainLeft, twins));
  const seen = new Set<string>();
  const unique = all.filter((p) => (seen.has(keyOf(p)) ? false : (seen.add(keyOf(p)), true)));
  return mixed(unique, (p) => p.section, rand);
}

/** A seed for a new attempt whose questions differ from the last attempt's, when the pool allows. */
export function freshSeed(pool: readonly PoolItem[], unitIndex: number, last: readonly ExamItemRef[] | undefined, random: () => number = Math.random): number {
  const same = (seed: number) => {
    if (!last) return false;
    const now = selectExam(pool, unitIndex, seed)
      .map(keyOf)
      .sort()
      .join("|");
    return now === last.map((r) => `${r.section}/${r.exerciseId}`).sort().join("|");
  };
  let seed = Math.floor(random() * 4294967296) >>> 0;
  for (let i = 0; i < 8 && same(seed); i++) seed = hashSeed(`${seed}/${i}`);
  return seed;
}

/**
 * What the page with the first result says for a unit with more than twice as
 * many lessons as an attempt has questions: one draw leaves most of it out.
 * Null for a shorter unit, before any result, and once there is a second one.
 */
export function anotherLook(lessons: number, taken: number): string | null {
  if (taken !== 1 || lessons <= 2 * EXAM_SIZE) return null;
  return `This unit has ${lessons} lessons, and one attempt asks only ${EXAM_SIZE} questions, so most of them were not in it. A second attempt is a new draw, and it will show you more. Take it when you are ready.`;
}

// ---- Answers ------------------------------------------------------------------------

/** What the kind of an exercise says about being asked. One that no exam asks stands like a blank explanation. */
export function blankAnswer(ex: Exercise): ExamAnswer {
  return kindOf(ex).exam?.blank(ex) ?? { kind: "explain", text: "" };
}

/** The longest saved answer, as JSON text. */
const MAX_ANSWER_JSON = 40_000;

/** Every text inside a saved value cut to the field limit: an answer that is too long is shortened, never thrown away. */
function clipTexts(x: unknown, depth = 0): unknown {
  if (typeof x === "string") return x.slice(0, MAX_ANSWER_TEXT);
  if (depth > 60 || x === null || typeof x !== "object") return x;
  if (Array.isArray(x)) return x.slice(0, 64).map((v) => clipTexts(v, depth + 1));
  return Object.fromEntries(Object.entries(x).slice(0, 16).map(([k, v]) => [k, clipTexts(v, depth + 1)]));
}

/** A saved answer's JSON text, shortened when it is over the limit. "" only when it cannot be read at all. */
export function clipAnswerText(text: string): string {
  if (text.length <= MAX_ANSWER_JSON) return text;
  try {
    const out = JSON.stringify(clipTexts(JSON.parse(text)));
    return out.length <= MAX_ANSWER_JSON ? out : "";
  } catch {
    return "";
  }
}


/** Reads a saved answer back. Anything that does not fit the question is a blank answer. */
export function parseAnswer(ex: Exercise, data: unknown): ExamAnswer {
  const blank = blankAnswer(ex);
  if (!data || typeof data !== "object") return blank;
  const d = data as Record<string, unknown>;
  return d.kind === ex.kind ? (kindOf(ex).exam?.parse(ex, d, blank) ?? blank) : blank;
}

/**
 * A saved answer as the question reads now. An answer given before the question was changed gets what makes it one to the new
 * question, so it is worth what it was worth. Everything else is as it was saved.
 */
export const answerNow = (ex: Exercise, text: string, savedAt: number): string => kindOf(ex).exam?.now?.(ex, text, savedAt) ?? text;

/** True when the student has put something down for the question. */
export const isAnswered = (a: ExamAnswer, ex?: Exercise): boolean => kindOf(a).exam!.answered(a, ex?.kind === a.kind ? ex : undefined);

// ---- Grading --------------------------------------------------------------------------

/** A right answer to a question, as text. Shown only after the exam is handed in. */
export const modelAnswer = (ex: Exercise): string => kindOf(ex).exam?.model(ex) ?? "";

/** Judges one answer, through the same graders the practice exercises use. */
export function gradeItem(ex: Exercise, answer: ExamAnswer): ItemGrade {
  const model = modelAnswer(ex);
  const g = answer.kind === ex.kind ? kindOf(ex).exam?.grade(ex, answer) : undefined;
  if (!g || "none" in g) return { ok: false, message: "You left this one without an answer.", given: g?.none ?? "(no answer)", model };
  return { ...g, model };
}

/** Whether a question counts as right once graded and, for a self-explanation, rated. Null while a rating is still missing. */
export function itemCorrect(grade: ItemGrade, rating: Rating | null | undefined): boolean | null {
  if (grade.ok !== null) return grade.ok;
  return rating ? rating === "had-it" : null;
}

// ---- The document -----------------------------------------------------------------------

export interface ExamItemRef {
  unit: string;
  section: string;
  exerciseId: string;
}

export interface ExamAttempt {
  seed: number;
  startedAt: number;
  updatedAt: number;
  items: ExamItemRef[];
  /** One per question: the answer as JSON text, "" for none yet. */
  answers: string[];
  /** One per question: when its answer was last changed (0 for never). Two tabs' answers are merged question by question with these. */
  answeredAt: number[];
  /** Set when the exam was handed in. From then on only self-ratings change. */
  submittedAt?: number;
  /** After handing in: the student's rating of each self-explanation. */
  ratings?: (Rating | null)[];
}

/** Where an attempt stands: being answered, or handed in with self-explanations still to rate. */
export const attemptPhase = (c: ExamAttempt): "answering" | "rating" => (c.submittedAt === undefined ? "answering" : "rating");

/** One question of a finished attempt. */
export interface ResultItem {
  section: string;
  exerciseId: string;
  correct: boolean;
  /**
   * The answer as it was handed in (JSON text, as in the attempt), kept for
   * the latest results only so that each question can be shown again with its
   * verdict after a reload. The verdict and the right answer are not stored:
   * the core works them out again from the answer.
   */
  answer?: string;
  /** The student's own rating of a self-explanation. */
  rating?: Rating;
}

export interface ExamResult {
  at: number;
  /** When the attempt was started: which attempt this is the result of. */
  startedAt: number;
  score: number;
  total: number;
  items: ResultItem[];
}

/** How many of the latest results keep their answers. Older ones keep the score and right or wrong per question. */
export const KEPT_REVIEWS = 3;
/** An answer longer than this (a very large derivation) is not kept with the result. */
export const MAX_KEPT_ANSWER = 6000;

const resultItem = (i: ResultItem, withAnswer: boolean): ResultItem => {
  const out: ResultItem = { section: i.section, exerciseId: i.exerciseId, correct: i.correct };
  if (withAnswer && i.answer !== undefined && i.answer.length <= MAX_KEPT_ANSWER) out.answer = i.answer;
  if (withAnswer && i.rating) out.rating = i.rating;
  return out;
};

/** True when a result still has what is needed to show each question with its answer again. */
export const hasReview = (r: ExamResult | undefined): r is ExamResult => !!r && r.items.length > 0 && r.items.some((i) => i.answer !== undefined);

export interface ExamDoc {
  current?: ExamAttempt;
  /** Past results, oldest first. */
  results: ExamResult[];
  /** The start time of the latest attempt that was finished or given up. An attempt in progress that is no later than this is over. */
  closed: number;
}

export const EMPTY_EXAM: ExamDoc = { results: [], closed: 0 };
export const MAX_RESULTS = 20;

const ITEM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const isItem = (x: unknown): x is string => typeof x === "string" && ITEM.test(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

export function serializeExam(d: ExamDoc, now: number): Record<string, unknown> {
  const doc: Record<string, unknown> = { v: 1, updatedAt: now, closed: d.closed, results: d.results.map((r) => ({ at: r.at, startedAt: r.startedAt, score: r.score, total: r.total, items: r.items.map((i) => resultItem(i, true)) })) };
  if (d.current) {
    const c = d.current;
    const cur: Record<string, unknown> = { seed: c.seed, startedAt: c.startedAt, updatedAt: c.updatedAt, items: c.items.map((i) => ({ ...i })), answers: [...c.answers], answeredAt: [...c.answeredAt] };
    if (c.submittedAt !== undefined) cur.submittedAt = c.submittedAt;
    if (c.ratings) cur.ratings = c.ratings.map((r) => r ?? "");
    doc.current = cur;
  }
  return doc;
}

function parseAttempt(data: unknown): ExamAttempt | undefined {
  if (!data || typeof data !== "object") return undefined;
  const d = data as Record<string, unknown>;
  if (!isNum(d.seed) || !isNum(d.startedAt) || !isNum(d.updatedAt) || !Array.isArray(d.items) || !Array.isArray(d.answers)) return undefined;
  if (d.items.length === 0 || d.items.length > 40 || d.answers.length !== d.items.length) return undefined;
  const items: ExamItemRef[] = [];
  for (const raw of d.items) {
    const r = raw as Record<string, unknown> | null;
    if (!r || typeof r !== "object" || !isItem(r.unit) || !isItem(r.section) || !isItem(r.exerciseId)) return undefined;
    items.push({ unit: r.unit, section: r.section, exerciseId: r.exerciseId });
  }
  const answers = d.answers.map((a) => (typeof a === "string" ? clipAnswerText(a) : ""));
  // A document from before answers carried their own times: each answer counts as given at the attempt's last change.
  const times = Array.isArray(d.answeredAt) ? d.answeredAt : [];
  const answeredAt = answers.map((a, i) => (isNum(times[i]) ? (times[i] as number) : a ? (d.updatedAt as number) : 0));
  const out: ExamAttempt = { seed: d.seed, startedAt: d.startedAt, updatedAt: d.updatedAt, items, answers, answeredAt };
  if (isNum(d.submittedAt)) {
    out.submittedAt = d.submittedAt;
    const given = Array.isArray(d.ratings) ? d.ratings : [];
    out.ratings = items.map((_, i) => (RATINGS.includes(given[i] as Rating) ? (given[i] as Rating) : null));
  }
  return out;
}

/** Stored data is untrusted: anything that is not well-formed is dropped, part by part. */
export function parseExam(_id: string, data: unknown): ExamDoc | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.v !== 1) return null;
  const results: ExamResult[] = [];
  if (Array.isArray(d.results)) {
    for (const raw of d.results.slice(-MAX_RESULTS * 2)) {
      const r = raw as Record<string, unknown> | null;
      if (!r || typeof r !== "object" || !isNum(r.at) || !isNum(r.startedAt) || !Number.isInteger(r.score) || !Number.isInteger(r.total) || !Array.isArray(r.items)) continue;
      const items: ExamResult["items"] = [];
      for (const rawItem of r.items.slice(0, 40)) {
        const i = rawItem as Record<string, unknown> | null;
        if (!i || typeof i !== "object" || !isItem(i.section) || !isItem(i.exerciseId) || typeof i.correct !== "boolean") continue;
        const item: ResultItem = { section: i.section, exerciseId: i.exerciseId, correct: i.correct };
        if (typeof i.answer === "string" && i.answer.length <= MAX_KEPT_ANSWER) item.answer = i.answer;
        if (RATINGS.includes(i.rating as Rating)) item.rating = i.rating as Rating;
        items.push(item);
      }
      const total = Math.max(0, Math.min(40, r.total as number));
      results.push({ at: r.at, startedAt: r.startedAt, score: Math.max(0, Math.min(total, r.score as number)), total, items });
    }
  }
  const out: ExamDoc = { results: tidyResults(results), closed: isNum(d.closed) ? d.closed : 0 };
  const current = parseAttempt(d.current);
  if (current) out.current = current;
  return settle(out);
}

/**
 * One result per attempt (`startedAt`), oldest attempt first. Should two tabs
 * each record a result for the same attempt, the one recorded first is kept
 * (ties by a fixed rule), so the score never depends on the order of merging.
 */
function tidyResults(rs: ExamResult[]): ExamResult[] {
  const seen = new Map<number, ExamResult>();
  for (const r of rs) {
    const old = seen.get(r.startedAt);
    if (!old || r.at < old.at || (r.at === old.at && JSON.stringify(r) > JSON.stringify(old))) seen.set(r.startedAt, r);
  }
  const kept = [...seen.values()].sort((a, b) => a.startedAt - b.startedAt).slice(-MAX_RESULTS);
  // Only the latest few keep their answers, so the document cannot grow without bound.
  return kept.map((r, n) => {
    const withAnswers = n >= kept.length - KEPT_REVIEWS;
    if (withAnswers ? r.items.every((i) => i.answer === undefined || i.answer.length <= MAX_KEPT_ANSWER) : r.items.every((i) => i.answer === undefined && i.rating === undefined)) return r;
    return { ...r, items: r.items.map((i) => resultItem(i, withAnswers)) };
  });
}

/** An attempt that has a result, or that was given up, is no longer in progress. */
function settle(d: ExamDoc): ExamDoc {
  const closed = Math.max(d.closed, ...d.results.map((r) => r.startedAt));
  if (d.current && d.current.startedAt <= closed) return { results: d.results, closed };
  return closed === d.closed ? d : { ...d, closed };
}

const itemsKey = (a: ExamAttempt): string => JSON.stringify(a.items.map((i) => [i.section, i.exerciseId]));
const sameItems = (a: ExamAttempt, b: ExamAttempt): boolean => a.items.length === b.items.length && a.items.every((x, i) => x.section === b.items[i]!.section && x.exerciseId === b.items[i]!.exerciseId);

/** The lower of two ratings of one explanation (a fixed choice, should two tabs ever disagree). */
function mergeRating(a: Rating | null | undefined, b: Rating | null | undefined): Rating | null {
  if (!a || !b) return a ?? b ?? null;
  return RATINGS.indexOf(a) >= RATINGS.indexOf(b) ? a : b;
}

/** Of two handed-in views of one attempt, the one whose answers stand: the one handed in first, then by a fixed rule. */
function firstHandIn(a: ExamAttempt, b: ExamAttempt): ExamAttempt {
  if (a.submittedAt !== b.submittedAt) return a.submittedAt! < b.submittedAt! ? a : b;
  const key = (c: ExamAttempt) => JSON.stringify([c.answers, c.answeredAt]);
  return key(a) >= key(b) ? a : b;
}

/**
 * Two views of the attempt in progress as one.
 *   - Different attempts: the one started later (the earlier one is over, or
 *     was started in a tab that did not know of the later one's end).
 *   - The same attempt, neither handed in: the answers are merged question by
 *     question, each question keeping the answer changed last, so two tabs
 *     never lose each other's answers.
 *   - Handing in is final: a view that is handed in beats one that is not,
 *     whatever their times, so nothing can take a hand-in back and nothing
 *     typed elsewhere afterwards changes an answer. (The page reads the store
 *     again just before handing in, so the other tab's answers are in.)
 *     Ratings are merged question by question.
 */
function mergeAttempt(a: ExamAttempt | undefined, b: ExamAttempt | undefined): ExamAttempt | undefined {
  if (!a || !b) return a ?? b;
  if (a.startedAt !== b.startedAt) return a.startedAt > b.startedAt ? a : b;
  const fixed = JSON.stringify(a) >= JSON.stringify(b) ? a : b;
  // The same start time with other questions cannot be one attempt: keep one of them whole. The questions alone decide which:
  // the rest (a time, a seed) changes when views are merged, and then the order of merging would matter.
  if (!sameItems(a, b)) return itemsKey(a) > itemsKey(b) ? a : b;
  const updatedAt = Math.max(a.updatedAt, b.updatedAt);
  if (a.submittedAt !== undefined || b.submittedAt !== undefined) {
    const kept = a.submittedAt === undefined ? b : b.submittedAt === undefined ? a : firstHandIn(a, b);
    return { ...kept, updatedAt, ratings: kept.items.map((_, i) => mergeRating(a.ratings?.[i], b.ratings?.[i])) };
  }
  const answers: string[] = [];
  const answeredAt: number[] = [];
  a.items.forEach((_, i) => {
    const [x, y] = [
      { text: a.answers[i] ?? "", at: a.answeredAt[i] ?? 0 },
      { text: b.answers[i] ?? "", at: b.answeredAt[i] ?? 0 },
    ];
    const later = x.at !== y.at ? (x.at > y.at ? x : y) : x.text >= y.text ? x : y;
    answers.push(later.text);
    answeredAt.push(later.at);
  });
  return { seed: Math.max(a.seed, b.seed), startedAt: a.startedAt, updatedAt, items: fixed.items, answers, answeredAt };
}

/** Two views of one unit's exams as one. The order does not matter and merging twice changes nothing. */
export function mergeExam(a: ExamDoc, b: ExamDoc): ExamDoc {
  const out: ExamDoc = { results: tidyResults([...a.results, ...b.results]), closed: Math.max(a.closed, b.closed) };
  const current = mergeAttempt(a.current, b.current);
  if (current) out.current = current;
  return settle(out);
}

export const sameExam = (a: ExamDoc, b: ExamDoc): boolean => JSON.stringify(serializeExam(a, 0)) === JSON.stringify(serializeExam(b, 0));

export function examsCollection(db: Db, uid: string): CollectionRef {
  return db.doc(studentRoot(uid)).collection("exams");
}

export const EXAM_SPEC: DocSpec<ExamDoc> = { collection: examsCollection, parse: parseExam, serialize: serializeExam, merge: mergeExam, same: sameExam };

// ---- Changes to the document ----------------------------------------------------------------

export function startAttempt(d: ExamDoc, items: readonly ExamItemRef[], seed: number, now: number): ExamDoc {
  if (d.current) return d;
  const startedAt = Math.max(now, d.closed + 1);
  return { ...d, current: { seed, startedAt, updatedAt: startedAt, items: items.map((i) => ({ ...i })), answers: items.map(() => ""), answeredAt: items.map(() => 0) } };
}

const touch = (c: ExamAttempt, now: number): number => Math.max(now, c.updatedAt + 1);

export function setAnswer(d: ExamDoc, index: number, answer: ExamAnswer, now: number): ExamDoc {
  const c = d.current;
  if (!c || c.submittedAt !== undefined || index < 0 || index >= c.items.length) return d;
  const text = clipAnswerText(JSON.stringify(clipTexts(answer)));
  if (c.answers[index] === text) return d;
  const at = touch(c, now);
  return { ...d, current: { ...c, updatedAt: at, answers: c.answers.map((a, i) => (i === index ? text : a)), answeredAt: c.answeredAt.map((t, i) => (i === index ? at : t)) } };
}

/** The answers of an attempt in progress as they are handed across a republish of the page. */
export interface HotAnswers {
  startedAt: number;
  answers: string[];
  answeredAt: number[];
}

export function hotAnswers(d: ExamDoc): HotAnswers | null {
  const c = d.current;
  return c && c.submittedAt === undefined ? { startedAt: c.startedAt, answers: [...c.answers], answeredAt: [...c.answeredAt] } : null;
}

/**
 * Puts back the answers the last version of the page held, where they are
 * newer than what storage has: the same attempt, not handed in, question by
 * question by the time of the last change. The data crossed a reload and is
 * checked like stored data.
 */
export function restoreAnswers(d: ExamDoc, saved: unknown): ExamDoc {
  const c = d.current;
  if (!c || c.submittedAt !== undefined || !saved || typeof saved !== "object") return d;
  const h = saved as Partial<HotAnswers>;
  if (h.startedAt !== c.startedAt || !Array.isArray(h.answers) || !Array.isArray(h.answeredAt)) return d;
  let changed = false;
  const answers = [...c.answers];
  const answeredAt = [...c.answeredAt];
  c.items.forEach((_, i) => {
    const [text, at] = [h.answers![i], h.answeredAt![i]];
    if (typeof text !== "string" || typeof at !== "number" || !Number.isFinite(at) || at <= (c.answeredAt[i] ?? 0)) return;
    const kept = clipAnswerText(text);
    if (kept === c.answers[i]) return;
    answers[i] = kept;
    answeredAt[i] = at;
    changed = true;
  });
  return changed ? { ...d, current: { ...c, updatedAt: Math.max(c.updatedAt, ...answeredAt), answers, answeredAt } } : d;
}

/** Hands the exam in: no answer can change after this. */
export function submitAttempt(d: ExamDoc, now: number): ExamDoc {
  const c = d.current;
  if (!c || c.submittedAt !== undefined) return d;
  const at = touch(c, now);
  return { ...d, current: { ...c, updatedAt: at, submittedAt: at, ratings: c.items.map(() => null) } };
}

export function setRating(d: ExamDoc, index: number, rating: Rating, now: number): ExamDoc {
  const c = d.current;
  if (!c || c.submittedAt === undefined || !c.ratings || index < 0 || index >= c.items.length || c.ratings[index] === rating) return d;
  return { ...d, current: { ...c, updatedAt: touch(c, now), ratings: c.ratings.map((r, i) => (i === index ? rating : r)) } };
}

/** Records the result of the attempt in progress and ends it. */
export function finishAttempt(d: ExamDoc, items: ExamResult["items"], now: number): ExamDoc {
  const c = d.current;
  if (!c || c.submittedAt === undefined) return d;
  const result: ExamResult = { at: Math.max(now, c.submittedAt), startedAt: c.startedAt, score: items.filter((i) => i.correct).length, total: items.length, items };
  return { results: tidyResults([...d.results, result]), closed: Math.max(d.closed, c.startedAt) };
}

/** Gives the attempt in progress up. It counts for nothing. */
export function abandonAttempt(d: ExamDoc): ExamDoc {
  return d.current ? { results: d.results, closed: Math.max(d.closed, d.current.startedAt) } : d;
}

export const bestResult = (d: ExamDoc | undefined): ExamResult | null => (d?.results ?? []).reduce<ExamResult | null>((best, r) => (!best || r.score * best.total > best.score * r.total ? r : best), null);

/** Whether the stored exams are known: an exam may only be started, and "not taken yet" only be said, when they are. */
export type ExamsKnown = "yes" | "loading" | "failed";

/** The exam line of the course map. */
export function examLabel(d: ExamDoc | undefined, known: ExamsKnown = "yes"): string {
  if (d?.current) return d.current.submittedAt !== undefined ? "Handed in: rate your explanations to finish" : "In progress";
  const best = bestResult(d);
  if (best) return `Best score ${best.score} of ${best.total}`;
  return known === "yes" ? "Not taken yet" : known === "loading" ? "Looking for your results…" : "Your results could not be loaded";
}

/** Why the professor may not be asked just now, "" when they may. */
export function professorPause(known: ExamsKnown, open: "answering" | "rating" | null): string {
  if (open === "answering") return "The professor cannot be asked while an exam is in progress. Hand it in or give it up first.";
  if (open === "rating") return "The professor cannot be asked until the exam is finished. Finish rating your explanations in the exam first.";
  if (known === "loading") return "Checking whether an exam is in progress. The professor can be asked once that is known.";
  if (known === "failed") return "Your saved exams could not be loaded, so it is not known whether an exam is in progress. The professor can be asked once they are loaded.";
  return "";
}
