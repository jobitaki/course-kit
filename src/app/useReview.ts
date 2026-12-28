// What the course map, the header and the review page know about review today:
// the day's share, the limit, the recommendation, and the small things that a
// student can change about them. The rules are in share.ts and advice.ts.
import { useCallback, useMemo } from "react";
import { exerciseKinds, isFamily, kindOf, onlyStage, reviewStage } from "../course/kinds";
import { findExercise } from "../course/pool";
import type { Exercise } from "../course/types";
import type { Capabilities } from "../platform/capabilities";
import type { Located } from "../course/lookup";
import { advise, isWelcome, type Advice } from "./advice";
import { dayOf } from "./clock";
import { practiceProgress } from "./exercises/status";
import { stageOf, type UnitProgress } from "./progress";
import { LAST_BOX, type Card } from "./review";
import { addTime, askFor, chooseLimit, keepLimitCopy, LIMIT_DOC_ID, limitKey, LIMIT_SPEC, LOG_DOC_ID, LOG_SPEC, logOn, meetAgain, NO_LIMIT_CHOICE, readLimitCopy, secondsByKind, type LimitChoice, type ReviewLog } from "./reviewLog";
import { aFewMore, lastDayBefore, minutesFor, reviewRules, todaysShare, type Limit, type Share } from "./share";
import { lastStudied, nextLesson, studyMoments } from "./studied";
import { useChoice, type ChoiceKind } from "./useChoice";
import type { Cards } from "./useCards";
import { useDocStore } from "./useDocs";
import type { Exams } from "./useExams";
import type { Progress } from "./useProgress";
import type { Threads } from "./useThreads";

// ---- What a card asks

/** What a card is of: its kind of exercise, "question" or "thread". What times are kept under. */
export function cardKind(card: Card): string {
  const s = card.source;
  return s.kind === "exercise" ? (findExercise(s.section, s.exerciseId ?? "")?.exercise.kind ?? "exercise") : s.kind;
}
export function isHeavy(card: Card): boolean {
  const s = card.source;
  const found = s.kind === "exercise" ? findExercise(s.section, s.exerciseId ?? "") : null;
  return !!found && kindOf(found.exercise).heavy === true;
}
/** Minutes a card of a kind takes, until the student's own times are known: what the course says, or the kind, or the kit. */
export function fixedMinutes(kind: string): number {
  const own = reviewRules().minutes;
  if (Object.hasOwn(own, kind)) return own[kind]!;
  if (kind === "question" || kind === "quiz") return 1;
  const of = exerciseKinds().find((k) => k.kind === kind);
  return of?.minutes ?? (of?.heavy ? 6 : 2);
}

/** The exercise of a card as it is reviewed: of one in stages, only the stage that is due. */
export function dueExercise(card: Card, ex: Exercise, units: Readonly<Record<string, UnitProgress>>): Exercise {
  if (!isFamily(ex)) return ex;
  const { section, unit, stage } = card.source;
  return onlyStage(ex, reviewStage(ex, stage, stage === undefined ? stageOf(practiceProgress(section, units[unit]), ex.id) : 0));
}

// ---- Today

const LIMIT: ChoiceKind<LimitChoice> = { spec: LIMIT_SPEC, docId: LIMIT_DOC_ID, key: limitKey, none: NO_LIMIT_CHOICE, readCopy: () => readLimitCopy(), keepCopy: (c) => keepLimitCopy(c) };

export interface ReviewToday extends Share {
  /** The limit in force today, and the one the student or the course has set. They differ on the first day back after a long absence. */
  limit: Limit;
  usual: Limit;
  setLimit(limit: Limit): void;
  /** Back after a long absence. */
  welcome: boolean;
  /** Cards whose quiz question went wrong today. */
  again: ReadonlySet<string>;
  /** A quiz question on this card went wrong: it stays for today and is reviewed as itself. */
  meetAgain(card: Card): void;
  /** Asks for this card today, whatever the limit. */
  want(card: Card): void;
  /** "A few more". */
  more(): void;
  /** How long a review of this kind just took. */
  took(kind: string, seconds: number): void;
  /** About how long some cards take. */
  minutes(cards: readonly Card[]): number;
  quizMinutes(questions: number): number;
  /** How many cards are in the last box. */
  known: number;
  advice: Advice;
  next: Located | null;
  saveFailed: boolean;
  limitSaveFailed: boolean;
  retry(): void;
}

export function useReview(caps: Capabilities, cards: Cards, progress: Progress, threads: Threads, exams: Exams): ReviewToday {
  const rules = reviewRules();
  const choice = useChoice(caps, LIMIT);
  const { store, snap } = useDocStore(LOG_SPEC, caps);
  const { today } = cards;
  const log = useMemo(() => logOn(snap.items[LOG_DOC_ID], today), [snap.items, today]);
  const { units } = progress;

  // Whether the student was away is only said once everything that could tell of a visit has been read.
  const known = cards.ready === "yes" && threads.loadState !== "loading" && threads.loadState !== "waiting" && exams.known !== "loading";
  const lastActive = useMemo(() => {
    if (!known) return null;
    const moments = function* () {
      yield* studyMoments(units);
      for (const c of cards.all) for (const h of c.history) yield h.at;
      for (const t of threads.all) yield t.updatedAt;
      for (const d of Object.values(exams.byUnit)) for (const r of d.results) yield r.at;
    };
    return lastDayBefore(moments(), today);
  }, [known, units, cards.all, threads.all, exams.byUnit, today]);
  const welcome = isWelcome(lastActive, today, rules);

  const { now: chosen, choose } = choice;
  const usual = chosen.at > 0 ? chosen.limit : rules.dailyLimit;
  // A number chosen today is meant for today.
  const small = welcome && !(chosen.at > 0 && dayOf(chosen.at) === today);
  const limit = small ? Math.min(usual ?? Infinity, rules.welcomeLimit) : usual;
  const share = useMemo(() => todaysShare({ cards: cards.all, today, limit, heavy: isHeavy, asked: new Set(log.asked), easyFirst: welcome }), [cards.all, today, limit, log.asked, welcome]);

  const minutes = useCallback((of: readonly Card[]) => minutesFor(of.map(cardKind), secondsByKind(log), fixedMinutes), [log]);
  const quizMinutes = useCallback((n: number) => minutesFor(Array<string>(n).fill("quiz"), secondsByKind(log), fixedMinutes), [log]);
  const next = useMemo(() => nextLesson(units), [units]);
  const advice = advise({ today, share: share.cards, done: share.done, limit, lastActive, lastLesson: lastStudied(units)?.section.title ?? null, nextLesson: next?.section.title ?? null, rules });

  const actions = useMemo(() => {
    const change = (f: (l: ReviewLog) => ReviewLog) => store.change(LOG_DOC_ID, (cur) => f(logOn(cur, today)));
    return {
      setLimit: (l: Limit) => choose((before) => chooseLimit(l, Date.now(), before)),
      meetAgain: (c: Card) => change((l) => meetAgain(askFor(l, [c.id]), c.id)),
      want: (c: Card) => change((l) => askFor(l, [c.id])),
      took: (kind: string, seconds: number) => change((l) => addTime(l, kind, seconds, Date.now())),
      ask: (of: readonly Card[]) => change((l) => askFor(l, of.map((c) => c.id))),
    };
  }, [store, today, choose]);
  const more = () => actions.ask(aFewMore(share.waiting, isHeavy));
  const retry = () => {
    choice.retry();
    store.retry();
  };
  return {
    ...share,
    limit,
    usual,
    welcome,
    again: useMemo(() => new Set(log.again), [log.again]),
    ...actions,
    more,
    minutes,
    quizMinutes,
    known: cards.all.filter((c) => c.box === LAST_BOX).length,
    advice,
    next,
    saveFailed: snap.saveFailed,
    limitSaveFailed: choice.saveFailed,
    retry,
  };
}
