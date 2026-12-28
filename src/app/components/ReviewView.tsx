// The daily review: a short quiz that Claude writes from a few of the cards of
// today's share (quiz.ts, share.ts), or those cards themselves, one at a time,
// in an order that mixes sections; how many cards a day has; and a list of
// every card with its box and its next date.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PartBoundary } from "./PartBoundary";
import { flushSync } from "react-dom";
import { findSection, taughtBy } from "../../course/lookup";
import { exerciseKinds, isFamily, kindOf } from "../../course/kinds";
import { homeOf, homeOfQuestion } from "../../course/moved";
import { findExercise } from "../../course/pool";
import type { Exercise, RetrievalQuestion as Question } from "../../course/types";
import type { Thread } from "../../professor/threads";
import { cardsText, minutesText } from "../advice";
import { addDays, dayInWords, dayOf, daysBetween, type Day } from "../clock";
import { draftKeys, drafts } from "../drafts";
import { ExamLockNotice, useExamLock } from "../examLock";
import { OFFICE_DRAFT, OFFICE_HOURS_ID } from "../officeHours";
import { RATINGS, type Rating, type SectionProgress, type UnitProgress } from "../progress";
import { FRESH, RATING_LABEL, type QuestionPhase } from "../retrieval";
import { course } from "../../course/current";
import type { Sample } from "../../platform/claude";
import { parseQuiz, placeFromHot, placeToHot, quizOutcome, quizPrompt, quizSource, QUIZ_SIZE, type QuizAt, type QuizGiven, type QuizItem, type QuizSource } from "../quiz";
import { addedAtOf, buildSession, effectiveDue, intervalOf, isDue, LAST_BOX, SESSION_CAP, type Card, type CardResult, type SessionAt, type ThreadsKnown } from "../review";
import { keepPlace } from "../reviewPlace";
import { limitChoices, reviewRules, type Limit } from "../share";
import { cardKind, dueExercise, isHeavy, type ReviewToday } from "../useReview";
import { ReviewQuiz } from "./ReviewQuiz";
import { homeHref, lessonHref, officeHoursHref } from "../routing";
import type { Cards } from "../useCards";
import type { Progress } from "../useProgress";
import type { Threads } from "../useThreads";
import { Prose } from "./Prose";
import { RetrievalQuestion } from "./RetrievalQuestion";
import { Body } from "./exercises/ExerciseList";
import type { ExerciseEnv } from "./exercises/useWork";

/** The section id a card's exercise is given in review, so that its work in progress is kept apart from the lesson's. */
const reviewScope = (sectionId: string) => `review~${sectionId}`;

const clipText = (s: string, n = 90) => (s.length > n ? s.slice(0, n).trimEnd() + "…" : s);

interface CardInfo {
  /** A few words naming what the card asks. For an exercise this can give the answer away: see `heading`. */
  title: string;
  kind: string;
  /** Where it comes from, in words. */
  where: string;
  /** A link back to the lesson, when there is one. */
  href: string;
  /** The title of that lesson. */
  lesson?: string;
  /** As it is reviewed: of an exercise in stages, only the one that is due. */
  exercise?: Exercise;
  question?: Question;
  thread?: Thread;
  /** True when what the card was made from can no longer be found. */
  gone: boolean;
  /** Set when a thread card's thread is not there but the saved threads are not known yet: the card is neither shown nor called gone. */
  waiting?: "loading" | "failed";
}

type ThreadsState = ThreadsKnown & { state: "yes" | "loading" | "failed" };

/** What the student has saved, as far as a card is worked out from it. */
interface Saved {
  threads: readonly Thread[];
  known: ThreadsState;
  units: Readonly<Record<string, UnitProgress>>;
}

function describe(card: Card, saved: Saved): CardInfo {
  const info = whatItIs(card, saved);
  const lesson = findSection(card.source.section);
  return lesson && info.href ? { ...info, lesson: lesson.section.title } : info;
}
function whatItIs(card: Card, { threads, known, units }: Saved): CardInfo {
  const s = card.source;
  const asked = s.kind === "thread" ? threads.find((t) => t.id === s.threadId) : undefined;
  const located = findSection(asked ? asked.passageId : s.kind === "question" ? homeOfQuestion(s.section, s.questionId ?? "") : s.section);
  const where = located ? `Unit ${located.unit.number} · ${located.section.title}` : s.section === OFFICE_HOURS_ID ? "Office hours" : "A lesson that is no longer here";
  const href = located ? lessonHref(located.section.slug) : s.section === OFFICE_HOURS_ID ? officeHoursHref : "";
  if (s.kind === "exercise") {
    const found = findExercise(s.section, s.exerciseId ?? "");
    return found ? { title: found.exercise.title, kind: kindOf(found.exercise).label, where, href, exercise: dueExercise(card, found.exercise, units), gone: false } : { title: "An exercise that is no longer here", kind: "Exercise", where, href, gone: true };
  }
  if (s.kind === "question") {
    const q = located?.section.questions.find((x) => x.id === s.questionId);
    return q ? { title: clipText(q.prompt.replace(/`/g, "")), kind: "Recall question", where, href, question: q, gone: false } : { title: "A question that is no longer here", kind: "Recall question", where, href, gone: true };
  }
  const kind = "Your question to the professor";
  const thread = asked;
  if (thread) return { title: clipText(thread.turns.find((t) => t.role === "student")?.text ?? ""), kind, where, href, thread, gone: false };
  // Only the store's own word makes a thread "no longer here". While the saved questions are loading, or could not be loaded, it is simply not known.
  if (known.state !== "yes") return { title: known.state === "loading" ? "A saved question (still loading)" : "A saved question (could not be loaded)", kind, where, href, gone: false, waiting: known.state };
  return { title: "A saved question that is no longer here", kind, where, href, gone: true };
}

/**
 * The heading of a card while it is being answered. An exercise's title often
 * names the very thing asked for ("E-PredSucc applies"), so before the answer
 * the heading is the kind of exercise only; the title comes with the result.
 */
const heading = (info: CardInfo, decided: boolean): string => (info.exercise && !decided ? info.kind : info.title);

/** How long the student has known a card that has just come into the last box, in days. Undefined for any other, and for one met only lately. */
function keptDays(card: Card, today: Day): number | undefined {
  if (card.box !== LAST_BOX) return undefined;
  const since = card.history.filter((h) => h.at >= addedAtOf(card));
  const rights = since.length - 1 - since.map((h) => h.result).lastIndexOf("wrong");
  if (rights > LAST_BOX - 1) return undefined;
  const days = daysBetween(dayOf(card.createdAt), today);
  return days >= 7 ? days : undefined;
}
const outcomeLine = (result: CardResult, box: number, kept?: number): string =>
  result === "right"
    ? `Counted as right. This card is now in box ${box} of ${LAST_BOX} and comes back in ${intervalOf(box)} days.${kept !== undefined ? ` You first met this ${kept} days ago and still have it.` : ""}`
    : "Counted as not yet. This card goes back to box 1 and comes back tomorrow.";
/** What became of the card of a quiz question. */
const quizLine = (g: QuizGiven, card: Card | undefined): string => {
  if (g.doubted && g.result !== "right") return "Noted. The card stays as it was, and the question is listed at the end of the quiz, so that you can ask the professor about it.";
  if (g.box !== undefined) return outcomeLine("right", g.box, g.kept);
  if (!card) return "This card is no longer in your review.";
  if (g.result === "right") return "Right. This card had been reviewed already, so it stays where it is.";
  return "This costs you nothing: the card stays in its box. It comes once more as itself, card by card.";
};

/** Clears whatever was typed the last time a card was shown: each meeting starts from fresh work. */
function resetCardWork(card: Card, saved: Saved, kept: Map<string, unknown>): void {
  const scope = reviewScope(card.source.section);
  const { exercise, question } = describe(card, saved);
  for (const key of [...kept.keys()]) if (key.startsWith(`${card.id}/`)) kept.delete(key);
  if (question) drafts.set(draftKeys.answer(scope, question.id), "");
  if (!exercise) return;
  drafts.set(draftKeys.work(scope, exercise.id), "");
  drafts.set(draftKeys.answer(scope, exercise.id), "");
  if (isFamily(exercise)) exercise.stages.forEach((_, i) => drafts.set(draftKeys.work(scope, exercise.id, i), ""));
}

type SessionState = SessionAt;

/**
 * What of a review session outlives the review page: the session itself and
 * the small state of the card on screen. `App` keeps one for as long as the
 * page is open, so going to a lesson and back finds the session where it
 * was, with what was typed (typed work is in the draft store already).
 */
export interface ReviewMemory {
  session: SessionState | null;
  /** A quiz that is being answered. One that is still being written is not kept: leaving the page stops it. */
  quiz?: QuizAt | null;
  round: number;
  kept: Map<string, unknown>;
  /** The day the review cards go by, once they are known: what a snapshot of the session is dated with. */
  today?: Day;
  /** Where the page was in review before it was loaded again (after a reload) or republished. Taken up once the cards are known. */
  fromLast?: unknown;
  /** It was republished, and what was typed on the card came along. */
  handedOver?: boolean;
  /** How long the card or question on screen has been looked at. Left out where that is not known, as after a reload. */
  clock?: { ms: number; since: number | null };
}

/** State that is remembered under a key of the review memory, so a card drawn again starts where it was left. */
function useKept<T>(kept: Map<string, unknown>, key: string, initial: T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  const set = useCallback(
    (next: T) => {
      kept.set(key, next);
      setValue(next);
    },
    [kept, key],
  );
  return [value, set];
}

/** Where a quiz is: being written, not written (and the page says so), or being answered. */
type QuizState = { phase: "making" } | { phase: "failed" } | ({ phase: "on" } & QuizAt);

/**
 * `sample` is what writes a quiz. Without it (a plain browser, or a view where Claude cannot be asked) review is the cards themselves, as
 * it also is whenever the student chooses so.
 */
export function ReviewView({ cards, review, threads, progress, announce, memory, sample }: { cards: Cards; review: ReviewToday; threads: Threads; progress: Progress; announce: (text: string) => void; memory: ReviewMemory; sample: Sample | null }) {
  const [tab, setTab] = useState<"session" | "list">("session");
  const [session, setSessionState] = useState<SessionState | null>(memory.session);
  /** Every change is kept for a reload of the page, in this tab only. */
  const keep = () => keepPlace(placeToHot(memory.session, memory.quiz, cards.today, memory.round));
  const setSession = (next: SessionState | null) => {
    memory.session = next;
    keep();
    setSessionState(next);
  };
  const [quiz, setQuizState] = useState<QuizState | null>(memory.quiz ? { phase: "on", ...memory.quiz } : null);
  const setQuiz = (next: QuizState | null) => {
    memory.quiz = next?.phase === "on" ? { items: next.items, index: next.index, given: next.given } : null;
    keep();
    setQuizState(next);
  };
  /** Stops a quiz that is being written. */
  const writing = useRef<AbortController | null>(null);
  useEffect(() => () => writing.current?.abort(), []);
  const cardHead = useRef<HTMLHeadingElement | null>(null);
  const top = useRef<HTMLHeadingElement | null>(null);
  const after = useRef<HTMLParagraphElement | null>(null);
  const { today } = cards;
  const known = cards.threads;
  const lock = useExamLock();
  const ready = cards.ready === "yes";
  const saved = useMemo<Saved>(() => ({ threads: threads.all, known, units: progress.units }), [threads.all, known, progress.units]);

  // How long a card takes, not counting the time that the page is out of sight.
  useEffect(() => {
    const look = () => {
      const c = memory.clock;
      if (!c) return;
      const now = Date.now();
      if (c.since !== null) c.ms += now - c.since;
      c.since = document.visibilityState === "visible" ? now : null;
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      look();
      if (memory.clock) memory.clock.since = null;
    };
  }, [memory]);
  const startClock = () => (memory.clock = { ms: 0, since: Date.now() });
  const stopClock = (kind: string) => {
    const c = memory.clock;
    memory.clock = undefined;
    if (c) review.took(kind, (c.ms + (c.since === null ? 0 : Date.now() - c.since)) / 1000);
  };

  // A session the last version of the page was in is taken up where it was, once the cards are known.
  memory.today = today;
  useEffect(() => {
    if (!ready || memory.fromLast === undefined) return;
    const back = placeFromHot(memory.fromLast, cards.all, today);
    memory.fromLast = undefined;
    if (!back || memory.session || memory.quiz) return;
    memory.round = Math.max(memory.round, back.rounds);
    const at = back.session;
    // What was done on an answered card is gone with a reload: the session goes on with the next one.
    if (at && !memory.handedOver && at.index < at.cards.length && at.results[at.cards[at.index]!.id]) at.index += 1;
    if (at) setSession(at);
    if (back.quiz) setQuiz({ phase: "on", ...back.quiz });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  /** The cards of today's share that a quiz can ask about, with their text. One that a quiz question went wrong on today is not among them. */
  const quizzable = useMemo(() => {
    const out = new Map<string, QuizSource>();
    if (!sample || !ready) return out;
    for (const card of review.cards) {
      if (review.again.has(card.id)) continue;
      const info = describe(card, saved);
      const source = info.gone || info.waiting ? null : quizSource(card, info);
      if (source) out.set(card.id, source);
    }
    return out;
  }, [sample, ready, review.cards, review.again, saved]);
  const canQuiz = quizzable.size > 0;
  const inQuiz = Math.min(QUIZ_SIZE, quizzable.size);
  /** The cards of the share for a sitting, mixed, those to begin with first. */
  const sitting = (of: readonly Card[], round: number, cap?: number) => buildSession(of, today, round, cap, { heavy: isHeavy, first: review.easy });
  const quizPicks = (round: number): QuizSource[] =>
    sitting(
      review.cards.filter((c) => quizzable.has(c.id)),
      round,
      SESSION_CAP,
    )
      .cards.slice(0, QUIZ_SIZE)
      .map((c) => quizzable.get(c.id)!);

  const startQuiz = async () => {
    if (!ready || lock || !sample || writing.current) return;
    const round = memory.round;
    const sources = quizPicks(round);
    if (sources.length === 0) return;
    const control = new AbortController();
    writing.current = control;
    // A sitting with the cards themselves that has been finished gives way: one of the two is on the page.
    setSession(null);
    setQuiz({ phase: "making" });
    setTab("session");
    announce("Writing a short quiz from your cards.");
    try {
      const { text } = await sample(quizPrompt(course().title, sources), { modelTier: "default", cache: false, signal: control.signal });
      if (control.signal.aborted) return;
      const items = parseQuiz(text, sources, String(Date.now()));
      if (items.length === 0) throw new Error("no question in the reply");
      memory.round = round + 1;
      startClock();
      flushSync(() => setQuiz({ phase: "on", items, index: 0, given: {} }));
      announce(`Question 1 of ${items.length}.`);
      cardHead.current?.focus({ preventScroll: true });
    } catch {
      // Stopped by the student or by leaving the page: nothing to say. Anything else: the page says that there is no quiz this time.
      if (control.signal.aborted) return;
      setQuiz({ phase: "failed" });
      announce("The quiz could not be written this time.");
    } finally {
      if (writing.current === control) writing.current = null;
    }
  };
  const stopQuiz = () => {
    writing.current?.abort();
    writing.current = null;
    setQuiz(null);
    announce("Stopped.");
    top.current?.focus({ preventScroll: true });
  };
  const onQuiz = quiz?.phase === "on" ? quiz : null;
  const quizItem = onQuiz && onQuiz.index < onQuiz.items.length ? onQuiz.items[onQuiz.index]! : null;
  const quizCard = quizItem ? cards.all.find((c) => c.id === quizItem.cardId) : undefined;
  const giveQuiz = (given: QuizGiven) => onQuiz && quizItem && setQuiz({ ...onQuiz, given: { ...onQuiz.given, [quizItem.cardId]: given } });
  const focusAfter = () => setTimeout(() => after.current?.focus({ preventScroll: true }), 0);
  const recordQuiz = (r: CardResult) => {
    if (!onQuiz || !quizItem || onQuiz.given[quizItem.cardId]?.result || !ready) return;
    let given: QuizGiven = { ...onQuiz.given[quizItem.cardId], result: r };
    // The card may have been removed or reviewed in another tab while the quiz was open: the answer then counts for nothing.
    if (quizCard && quizOutcome(r) === "up" && isDue(quizCard, today)) {
      cards.answer(quizCard, "right");
      const box = Math.min(LAST_BOX, quizCard.box + 1);
      const kept = keptDays({ ...quizCard, box, history: [...quizCard.history, { at: Date.now(), result: "right" }] }, today);
      given = { ...given, box, ...(kept !== undefined ? { kept } : {}) };
    }
    if (quizCard && quizOutcome(r) === "meet-again") review.meetAgain(quizCard);
    stopClock("quiz");
    giveQuiz(given);
    announce(quizLine(given, quizCard));
    focusAfter();
  };
  const goQuiz = (at: QuizAt, index: number) => {
    startClock();
    flushSync(() => setQuiz({ phase: "on", ...at, index }));
    window.scrollTo(0, 0);
    if (index < at.items.length) {
      announce(`Question ${index + 1} of ${at.items.length}.`);
      cardHead.current?.focus({ preventScroll: true });
    } else {
      announce("That was the last question of this quiz.");
      top.current?.focus({ preventScroll: true });
    }
  };
  const nextQuiz = () => onQuiz && goQuiz(onQuiz, onQuiz.index + 1);
  /** Both leave the card as it was: still due, in the same box. */
  const skipQuiz = () => {
    if (!onQuiz || !quizItem) return;
    goQuiz({ ...onQuiz, given: { ...onQuiz.given, [quizItem.cardId]: { ...onQuiz.given[quizItem.cardId], result: "skipped" } } }, onQuiz.index + 1);
  };
  const doubtQuiz = () => {
    if (!onQuiz || !quizItem) return;
    const before = onQuiz.given[quizItem.cardId];
    const given: QuizGiven = { ...before, result: before?.result ?? "skipped", doubted: true };
    giveQuiz(given);
    announce(given.result === "right" ? "Noted. The question is listed at the end of the quiz." : quizLine(given, quizCard));
    focusAfter();
  };
  const quizDone = onQuiz && onQuiz.index >= onQuiz.items.length;
  const quizCount = (r: QuizGiven["result"]) => (onQuiz ? Object.values(onQuiz.given).filter((g) => g.result === r).length : 0);
  const quizRight = quizCount("right");
  const quizAnswered = quizRight + quizCount("wrong");
  const quizGiven = quizItem ? onQuiz!.given[quizItem.cardId] : undefined;
  const quizResult = quizGiven?.result;

  const start = (of: readonly Card[] = review.cards) => {
    if (!ready || lock) return;
    const round = memory.round;
    const next = sitting(of, round);
    if (next.cards.length === 0) return;
    resetCardWork(next.cards[0]!, saved, memory.kept);
    memory.round = round + 1;
    startClock();
    flushSync(() => {
      setQuiz(null);
      setSession({ ...next, index: 0, round, results: {} });
      setTab("session");
    });
    announce(`Card 1 of ${next.cards.length}.`);
    cardHead.current?.focus({ preventScroll: true });
  };

  const current = session && session.index < session.cards.length ? session.cards[session.index]! : null;
  const result = current && session ? session.results[current.id] : undefined;

  /** A card as it stands after its review: a session that was taken up again holds it as it is now, any other as it was. */
  const cardNow = (card: Card): Card => cards.all.find((c) => c.id === card.id) ?? card;

  const record = (card: Card, r: CardResult) => {
    if (!session || session.results[card.id] || !ready) return;
    cards.answer(card, r);
    stopClock(cardKind(card));
    setSession({ ...session, results: { ...session.results, [card.id]: r } });
    const box = r === "right" ? Math.min(LAST_BOX, card.box + 1) : 1;
    announce(outcomeLine(r, box));
    // An exercise puts the focus on its own verdict. Where the buttons just used are simply gone (a self-rating), the outcome takes it.
    setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) after.current?.focus({ preventScroll: true });
    }, 0);
  };
  const next = () => {
    if (!session) return;
    const index = session.index + 1;
    const upcoming = session.cards[index];
    if (upcoming) resetCardWork(upcoming, saved, memory.kept);
    startClock();
    flushSync(() => setSession({ ...session, index }));
    window.scrollTo(0, 0);
    if (index < session.cards.length) {
      announce(`Card ${index + 1} of ${session.cards.length}.`);
      cardHead.current?.focus({ preventScroll: true });
    } else {
      announce("That was the last card of this session.");
      top.current?.focus({ preventScroll: true });
    }
  };
  const skip = (card: Card) => {
    // A card whose source is gone is removed and passed over.
    cards.remove(card);
    next();
  };

  const finished = session && session.index >= session.cards.length;
  const right = session ? Object.values(session.results).filter((r) => r === "right").length : 0;
  const left = review.cards.length;
  const more = () => {
    const n = Math.min(3, review.waiting.length);
    flushSync(() => {
      review.more();
      setQuiz(null);
      setSession(null);
      setTab("session");
    });
    announce(`${cardsText(n)} more for today.`);
    top.current?.focus({ preventScroll: true });
  };
  /** After a quiz: the cards it went wrong on, and one or two that the page checks. */
  const follow = useMemo(() => [...review.cards.filter((c) => review.again.has(c.id)), ...review.cards.filter((c) => !review.again.has(c.id) && !quizzable.has(c.id)).slice(0, 2)], [review.cards, review.again, quizzable]);
  const ended = (list: readonly { card: Card; result: CardResult | undefined }[]) => {
    const [up, missed] = (["right", "wrong"] as const).map((r) => list.filter((x) => x.result === r).map((x) => ({ card: cardNow(x.card), info: describe(x.card, saved) })));
    return { up: up!, reread: missed!.find((x) => x.info.href && x.info.lesson)?.info };
  };
  const nextDue = useMemo(() => cards.all.map((c) => effectiveDue(c, today)).sort()[0], [cards.all, today]);

  return (
    <div className="review">
      <header className="map-head">
        <h1 tabIndex={-1} ref={top}>
          Review
        </h1>
        <p className="lede">
          Things you missed come back here after 1 day, then 3, 7 and 16 days, each time you get them right. Each day has a small share of
          them and an end. What you do not get to waits for you.
        </p>
        {cards.load === "off" && <p className="notice">Saving is not available in this view, so your review cards last only until you close the page.</p>}
        <div className="tabs" role="group" aria-label="Parts of review">
          <button type="button" className="btn tab" aria-pressed={tab === "session"} onClick={() => setTab("session")}>
            Today's session
          </button>
          <button type="button" className="btn tab" aria-pressed={tab === "list"} onClick={() => setTab("list")}>
            {ready ? `All cards (${cards.all.length})` : "All cards"}
          </button>
        </div>
      </header>

      {!ready ? (
        // The stored cards (or the progress that cards are made from) are not known: no card is shown and nothing can be done to one.
        <section className="review-panel" aria-label="Your review cards" data-cards={cards.ready}>
          {cards.ready === "loading" ? (
            <p className="margin-status">Looking for your review cards…</p>
          ) : (
            <>
              <p className="notice">Your saved review cards could not be loaded. Review opens once they are, so that nothing saved is overwritten.</p>
              <div className="exercise-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    cards.retry();
                    progress.retry();
                  }}
                >
                  Try loading again
                </button>
              </div>
            </>
          )}
        </section>
      ) : (
        <>
          {tab === "session" && lock && (
            <section className="review-panel" aria-label="Today's session">
              <ExamLockNotice lock={lock} what="Review is" />
            </section>
          )}

          {tab === "session" && !lock && quiz?.phase === "making" && (
            <section className="review-panel" aria-label="Today's session" data-quiz="making">
              <p className="review-count">
                <strong>Writing your quiz…</strong>
              </p>
              <p className="margin-status">New questions are being written from a few of your cards. This takes a moment.</p>
              <div className="exercise-actions">
                <button type="button" className="btn" onClick={stopQuiz}>
                  Stop
                </button>
              </div>
            </section>
          )}

          {tab === "session" && !lock && onQuiz && quizItem && (
            <section className="review-panel review-card review-quiz" aria-labelledby="review-card-title" data-card={quizItem.cardId} data-kind={quizItem.kind}>
              <ReviewQuiz
                key={`${onQuiz.index}/${quizItem.cardId}`}
                item={quizItem}
                position={`Question ${onQuiz.index + 1} of ${onQuiz.items.length}`}
                headRef={cardHead}
                given={onQuiz.given[quizItem.cardId] ?? {}}
                onGiven={giveQuiz}
                onResult={recordQuiz}
                onSkip={skipQuiz}
                onDoubt={doubtQuiz}
                announce={announce}
              />
              {quizResult && (
                <div className="review-after">
                  <p className="review-rule" data-outcome={quizResult} tabIndex={-1} ref={after}>
                    {quizLine(quizGiven!, quizCard)}
                    {quizGiven!.doubted && quizResult === "right" && " The question is listed at the end of the quiz."}
                  </p>
                  <div className="exercise-actions">
                    <button type="button" className="btn btn-primary" data-next="" onClick={nextQuiz}>
                      {onQuiz.index + 1 < onQuiz.items.length ? "Next question" : "Finish the quiz"}
                    </button>
                    {quizCard && describe(quizCard, saved).href && (
                      <a className="btn" href={describe(quizCard, saved).href} data-source="">
                        {quizCard.source.section === OFFICE_HOURS_ID ? "Open office hours" : "Open the lesson"}
                      </a>
                    )}
                    {!quizGiven!.doubted && <DoubtButton onDoubt={doubtQuiz} />}
                  </div>
                </div>
              )}
            </section>
          )}

          {tab === "session" && !lock && onQuiz && quizDone && (
            <section className="review-panel" aria-label="Quiz finished" data-quiz="done">
              <p className="review-count">
                <strong>
                  {quizAnswered > 0 ? `Quiz finished: ${quizRight} of ${quizAnswered} right.` : "Quiz finished."}
                </strong>
              </p>
              <Ended {...ended(onQuiz.items.flatMap((i) => cards.all.filter((c) => c.id === i.cardId).map((card) => ({ card, result: onQuiz.given[i.cardId]?.box !== undefined ? ("right" as const) : onQuiz.given[i.cardId]?.result === "wrong" ? ("wrong" as const) : undefined }))))} />
              {quizCount("skipped") > 0 && <p data-skipped="">{quizCount("skipped") === 1 ? "The question you passed over changed nothing for its card." : `The ${quizCount("skipped")} questions you passed over changed nothing for their cards.`}</p>}
              <Doubted items={onQuiz.items.filter((i) => onQuiz.given[i.cardId]?.doubted)} />
              {left > 0 ? (
                <>
                  <p data-left={left}>
                    {left === 1 ? "One card of today's is" : `${left} of today's cards are`} left. {follow.length > 0 && canQuiz ? "Some of them are done card by card." : ""}
                  </p>
                  <div className="exercise-actions">
                    {follow.length > 0 && (
                      <button type="button" className="btn btn-primary" data-follow={follow.length} onClick={() => start(follow)}>
                        Go on with {cardsText(follow.length)}, card by card
                      </button>
                    )}
                    {canQuiz && (
                      <button type="button" className={follow.length > 0 ? "btn" : "btn btn-primary"} onClick={() => void startQuiz()}>
                        Another short quiz
                      </button>
                    )}
                    <a className="btn" href={homeHref}>
                      Stop for today
                    </a>
                  </div>
                </>
              ) : (
                <DoneForToday review={review} onMore={more} />
              )}
            </section>
          )}

          {tab === "session" && !lock && !session && quiz?.phase !== "making" && !onQuiz && (
            <section className="review-panel" aria-label="Today's session">
              {cards.all.length === 0 ? (
                <>
                  <p className="review-count">
                    <strong>No cards yet.</strong>
                  </p>
                  <p>Cards are made for you from two things:</p>
                  <ul className="review-feeds">
                    <li>
                      <strong>What you miss.</strong> An exercise whose first check was wrong or that needed the third hint, a question you rated
                      "Partly" or "I missed it", and every question you get wrong in an exam.
                    </li>
                    <li>
                      <strong>Questions you asked the professor.</strong> Tap "Add to review" on any saved question, in a lesson's margin or in
                      office hours.
                    </li>
                  </ul>
                  <p>A new card is due the day after it is made.</p>
                </>
              ) : left === 0 && review.done === 0 && review.waiting.length === 0 ? (
                <>
                  <p className="review-count">
                    <strong>Nothing is due today.</strong>
                  </p>
                  <p>
                    You have {cards.all.length} {cards.all.length === 1 ? "card" : "cards"}. The next one is due {nextDue ? dayInWords(nextDue, today) : "later"}. To
                    practise one sooner, open "All cards" and choose "Review now".
                  </p>
                  <KnownWell n={review.known} />
                  <StudyNext review={review} primary />
                </>
              ) : left === 0 ? (
                <>
                  <DoneForToday review={review} onMore={more} />
                  <KnownWell n={review.known} />
                </>
              ) : (
                <>
                  <h2 data-advice={review.advice.kind}>{review.advice.title}</h2>
                  <p>{review.advice.reason}</p>
                  <p className="review-count" data-share={left}>
                    <strong>
                      {cardsText(left)} for today, {minutesText(review.minutes(review.cards))}.
                    </strong>
                  </p>
                  {review.waiting.length > 0 && !review.welcome && <Waiting n={review.waiting.length} />}
                  {quiz?.phase === "failed" && (
                    <p className="notice" data-quiz="failed">
                      The quiz could not be written this time. Try again in a moment, or go through the cards themselves.
                    </p>
                  )}
                  {canQuiz && (
                    <p data-in-quiz={inQuiz} data-not-in-quiz={left - quizzable.size}>
                      A short quiz covers {inQuiz === left ? (left === 1 ? "it" : left === 2 ? "both of them" : `all ${left} of them`) : `${inQuiz} of today's ${left} cards`} in new words, in{" "}
                      {minutesText(review.quizMinutes(inQuiz))}: multiple choice, or a sentence or two of writing.
                      {left > quizzable.size &&
                        ` ${cap(countWord(left - quizzable.size))} ${left - quizzable.size === 1 ? "is" : "are"} done ${review.cards.every((c) => quizzable.has(c.id) || (c.source.kind === "exercise" && !review.again.has(c.id))) ? "with the checker" : "card by card"} instead.`}
                      {quizzable.size > inQuiz && ` The other ${quizzable.size - inQuiz === 1 ? "one" : countWord(quizzable.size - inQuiz)} can wait for another quiz.`}
                    </p>
                  )}
                  <div className="exercise-actions">
                    {review.advice.first === "lesson" && <StudyNext review={review} primary bare />}
                    {canQuiz && (
                      <button type="button" className={review.advice.first === "lesson" ? "btn" : "btn btn-primary"} data-start-quiz="" onClick={() => void startQuiz()}>
                        {quiz?.phase === "failed" ? "Try the quiz again" : "Start a short quiz"}
                      </button>
                    )}
                    <button type="button" className={canQuiz || review.advice.first === "lesson" ? "btn" : "btn btn-primary"} data-start-cards="" onClick={() => start()}>
                      {canQuiz ? "Start review, card by card" : "Start review"}
                    </button>
                    {review.advice.second === "lesson" && review.advice.kind === "either" && <StudyNext review={review} bare />}
                  </div>
                  <KnownWell n={review.known} />
                </>
              )}
            </section>
          )}

          {tab === "session" && !lock && cards.all.length > 0 && !(quiz?.phase === "making") && !quizItem && !current && <LimitChooser review={review} announce={announce} />}

          {tab === "session" && !lock && !quiz && session && current && (
            <section className="review-panel review-card" aria-labelledby="review-card-title" data-card={current.id} data-kind={current.source.kind}>
              <ReviewCardView
                key={`${session.round}/${session.index}/${current.id}`}
                card={current}
                position={`Card ${session.index + 1} of ${session.cards.length}`}
                headRef={cardHead}
                saved={saved}
                today={today}
                kept={memory.kept}
                progress={progress}
                announce={announce}
                result={result}
                onResult={(r) => record(current, r)}
                onGone={() => skip(current)}
                onPass={next}
              />
              {result && (
                <div className="review-after">
                  <p className={`verdict ${result === "right" ? "verdict-ok" : "verdict-bad"}`} data-outcome={result} tabIndex={-1} ref={after}>
                    {outcomeLine(result, cardNow(current).box, result === "right" ? keptDays(cardNow(current), today) : undefined)}
                  </p>
                  <div className="exercise-actions">
                    <button type="button" className="btn btn-primary" data-next="" onClick={next}>
                      {session.index + 1 < session.cards.length ? "Next card" : "Finish the session"}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {tab === "session" && !lock && !quiz && session && finished && (
            <section className="review-panel" aria-label="Session finished">
              <p className="review-count">
                <strong>
                  Session finished: {right} of {Object.keys(session.results).length} right.
                </strong>
              </p>
              <Ended {...ended(session.cards.map((card) => ({ card, result: session.results[card.id] })))} />
              {left > 0 ? (
                <>
                  <p data-left={left}>
                    {left === 1 ? "One card of today's is" : `${left} of today's cards are`} left.
                  </p>
                  <div className="exercise-actions">
                    <button type="button" className="btn btn-primary" onClick={() => start()}>
                      Continue with more cards
                    </button>
                    {canQuiz && (
                      <button type="button" className="btn" onClick={() => void startQuiz()}>
                        A short quiz instead
                      </button>
                    )}
                    <a className="btn" href={homeHref}>
                      Stop for today
                    </a>
                  </div>
                </>
              ) : (
                <DoneForToday review={review} onMore={more} />
              )}
            </section>
          )}

          {tab === "list" && <CardList cards={cards} review={review} saved={saved} today={today} announce={announce} />}
        </>
      )}
    </div>
  );
}

// ---- Around a sitting ------------------------------------------------------------------

const WORDS = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const countWord = (n: number): string => WORDS[n] ?? String(n);
const cap = (s: string): string => s.slice(0, 1).toUpperCase() + s.slice(1);

/** What waits behind today's share, said once and without weight. */
const Waiting = ({ n }: { n: number }) => (
  <p className="margin-status" data-waiting={n}>
    {n} more {n === 1 ? "is waiting; it comes up on a later day." : "are waiting; they come up on later days."}
  </p>
);

const KnownWell = ({ n }: { n: number }) =>
  n > 0 ? (
    <p className="margin-status" data-known={n}>
      {n === 1 ? "One card has" : `${cardsText(n)} have`} reached the last box: you know {n === 1 ? "it" : "them"} well.
    </p>
  ) : null;

/** The way to the next lesson, where there is one. */
function StudyNext({ review, primary, bare }: { review: ReviewToday; primary?: boolean; bare?: boolean }) {
  if (!review.next) return null;
  const link = (
    <a className={primary ? "btn btn-primary" : "btn"} href={lessonHref(review.next.section.slug)} data-go="lesson">
      Study next: {review.next.section.title}
    </a>
  );
  return bare ? link : <div className="exercise-actions">{link}</div>;
}

/** Today's share is done. More is there for who wants it, and nobody has to. */
function DoneForToday({ review, onMore }: { review: ReviewToday; onMore: () => void }) {
  const n = review.waiting.length;
  return (
    <>
      <p className="review-count" data-done={review.done}>
        <strong>Done for today.</strong>
      </p>
      <p>{review.done > 0 ? `You reviewed ${cardsText(review.done)} today. ` : ""}Nothing more is asked of you.</p>
      {n > 0 && !review.welcome && <Waiting n={n} />}
      <div className="exercise-actions">
        <a className="btn btn-primary" href={homeHref}>
          Back to the course map
        </a>
        {n > 0 && (
          <button type="button" className="btn" data-more="" onClick={onMore}>
            A few more
          </button>
        )}
      </div>
    </>
  );
}

/** What a sitting has done: what moved up, and one lesson to look at again. */
function Ended({ up, reread }: { up: readonly { card: Card; info: CardInfo }[]; reread: CardInfo | undefined }) {
  const shown = up.slice(0, 5);
  return (
    <>
      {up.length > 0 && (
        <>
          <p>Moved up:</p>
          <ul className="review-moved" data-moved={up.length}>
            {shown.map(({ card, info }) => (
              <li key={card.id}>
                {info.title} <span className="review-rule">(box {card.box})</span>
              </li>
            ))}
            {up.length > shown.length && <li>and {countWord(up.length - shown.length)} more</li>}
          </ul>
        </>
      )}
      {reread && (
        <div className="exercise-actions" data-reread="">
          <span>Worth reading again:</span>
          <a className="btn" href={reread.href}>
            {reread.lesson}
          </a>
        </div>
      )}
    </>
  );
}

const DoubtButton = ({ onDoubt }: { onDoubt: () => void }) => (
  <button type="button" className="btn btn-quiet" data-doubt="" onClick={onDoubt}>
    This question seems wrong
  </button>
);

/** The questions of a quiz that the student says are wrong, to take to the professor. */
function Doubted({ items }: { items: readonly QuizItem[] }) {
  if (items.length === 0) return null;
  const ask = () => {
    const right = (i: QuizItem) => (i.kind === "choice" ? i.options[i.answer]! : i.model);
    const text = `${items.length === 1 ? "A quiz question seemed" : "Some quiz questions seemed"} wrong to me. Is that so?\n${items.map((i) => `\n${i.where}: “${i.prompt}” The quiz takes this as right: “${right(i)}”`).join("\n")}`;
    // What is in the box already stays.
    const there = drafts.get(OFFICE_DRAFT);
    if (!there.includes(text)) drafts.set(OFFICE_DRAFT, there.trim() ? `${there.trimEnd()}\n\n${text}` : text);
  };
  return (
    <div className="review-after" data-doubted={items.length}>
      <p>{items.length === 1 ? "You said that this question seems wrong:" : "You said that these questions seem wrong:"}</p>
      <ul className="review-moved">
        {items.map((i) => (
          <li key={i.cardId}>
            <Prose text={i.prompt} />
          </li>
        ))}
      </ul>
      <div className="exercise-actions">
        <a className="btn" href={officeHoursHref} onClick={ask} data-ask-doubted="">
          Ask the professor about {items.length === 1 ? "it" : "them"}
        </a>
      </div>
    </div>
  );
}

/** How many cards a day. It decides only how many are shown: no card changes with it. */
function LimitChooser({ review, announce }: { review: ReviewToday; announce: (text: string) => void }) {
  const words = (l: Limit) => (l === null ? "No limit" : String(l));
  const long = exerciseKinds().some((k) => k.heavy);
  return (
    <section className="review-panel review-limit" aria-labelledby="limit-title">
      <h2 id="limit-title">Cards a day</h2>
      <div className="tabs" role="group" aria-labelledby="limit-title">
        {limitChoices(reviewRules().dailyLimit).map((l) => (
          <button
            type="button"
            key={words(l)}
            className="btn tab"
            data-limit={l ?? "none"}
            aria-pressed={review.usual === l}
            onClick={() => {
              review.setLimit(l);
              announce(l === null ? "No limit on the cards of a day." : `${l} cards a day.`);
            }}
          >
            {words(l)}
          </button>
        ))}
      </div>
      <p className="review-rule">
        {long && "An exercise that takes long counts as two. "}
        {review.limit !== review.usual ? "Today is kept short, since you have been away. Choose a number to have that many." : "The oldest cards come first."}
      </p>
    </section>
  );
}

// ---- One card ----------------------------------------------------------------------

function ReviewCardView({
  card,
  position,
  headRef,
  saved,
  today,
  kept,
  progress,
  announce,
  result,
  onResult,
  onGone,
  onPass,
}: {
  card: Card;
  position: string;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  saved: Saved;
  today: Day;
  kept: Map<string, unknown>;
  /** Goes on to the next card without a result. */
  onPass: () => void;
  progress: Progress;
  announce: (text: string) => void;
  result: CardResult | undefined;
  onResult: (r: CardResult) => void;
  onGone: () => void;
}) {
  const info = describe(card, saved);
  return (
    <>
      <header className="review-card-head">
        <p className="section-tag">
          {position} · {info.kind} · Box {card.box} of {LAST_BOX}
        </p>
        <h2 id="review-card-title" tabIndex={-1} ref={headRef}>
          {heading(info, !!result)}
        </h2>
        <p className="practice-meta">
          <span>{info.where}</span>
          {info.href && result && <a href={info.href}>{card.source.section === OFFICE_HOURS_ID ? "Open office hours" : "Open the lesson"}</a>}
        </p>
      </header>
      {info.waiting ? (
        // Not "gone": the saved questions are not known yet, so the card is kept and nothing offers to remove it.
        <div className="exercise-actions" data-thread-waiting={info.waiting}>
          <p className="exercise-sum">
            {info.waiting === "loading"
              ? "Your saved questions are still loading, so this card cannot be shown yet. It stays in your queue."
              : "Your saved questions could not be loaded, so this card cannot be shown now. It stays in your queue."}
          </p>
          <button type="button" className="btn" onClick={onPass}>
            Go on without it
          </button>
        </div>
      ) : info.gone ? (
        <div className="exercise-actions">
          <p className="exercise-sum">What this card was made from is no longer there, so the card cannot be shown.</p>
          <button type="button" className="btn" onClick={onGone}>
            Remove this card and go on
          </button>
        </div>
      ) : info.exercise ? (
        <ReviewExercise card={card} ex={info.exercise} today={today} kept={kept} progress={progress} announce={announce} onResult={onResult} decided={!!result} />
      ) : info.question ? (
        <ReviewQuestion card={card} question={info.question} kept={kept} announce={announce} onResult={onResult} decided={!!result} />
      ) : info.thread ? (
        <ReviewThread card={card} thread={info.thread} kept={kept} announce={announce} onResult={onResult} decided={!!result} />
      ) : null}
    </>
  );
}

const NO_ASK: ExerciseEnv["ask"] = { button: () => null, provide: () => {} };

/**
 * An exercise met again: the same component as in the lesson, with fresh
 * work. What it reports (a checked attempt, a third hint, a self-rating) is
 * caught here and turned into the card's result; nothing of it goes into the
 * lesson's own progress. The first check decides: right with fewer than
 * three hints is right, anything else is not yet. A proof is decided by the
 * same rule as in a lesson (see `slipsAllowed`).
 */
function ReviewExercise({ card, ex, today, kept, progress, announce, onResult, decided }: { card: Card; ex: Exercise; today: Day; kept: Map<string, unknown>; progress: Progress; announce: (text: string) => void; onResult: (r: CardResult) => void; decided: boolean }) {
  const scope = reviewScope(card.source.section);
  // Of a family of stages there is only the one that is due (`dueExercise`), so it is the first and has none behind it.
  const stage = isFamily(ex) ? 0 : undefined;
  // A self-explanation shows the student's answer beside the model answer once it is rated.
  const [rated, setRated] = useKept<SectionProgress["questions"]>(kept, `${card.id}/rated`, {});
  // Coming back to a card that already has its result: nothing it reports counts again.
  const done = useRef(decided);
  const outcome = useRef<string | null>(null);
  const resultRef = useRef(onResult);
  resultRef.current = onResult;
  const env = useMemo<ExerciseEnv>(() => {
    const decide = (r: CardResult) => {
      if (done.current) return;
      done.current = true;
      // The exercise says its own verdict next; the card's outcome is said with it, so that neither is lost.
      const box = r === "right" ? Math.min(LAST_BOX, card.box + 1) : 1;
      outcome.current = outcomeLine(r, box, r === "right" ? keptDays({ ...card, box, history: [...card.history, { at: Date.now(), result: r }] }, today) : undefined);
      resultRef.current(r);
    };
    const say = (text: string) => {
      const after = outcome.current;
      outcome.current = null;
      announce(after ? `${text} ${after}` : text);
    };
    const mine = (s: number | undefined) => stage === undefined || s === undefined || s === stage;
    const saved: SectionProgress = { questions: rated, ...(stage !== undefined ? { stages: { [ex.id]: stage } } : {}) };
    const caught: Progress = {
      ...progress,
      units: {},
      opened: () => {},
      read: () => {},
      unread: () => {},
      keepOldMarks: () => {},
      staged: () => {},
      retry: () => {},
      attempted: (_u, _s, _e, attempt) => {
        // A note that part of the exercise was accepted (a step of a run, one term of a set) decides nothing yet.
        if (attempt.partial) return;
        if (mine(attempt.stage)) decide(attempt.correct && attempt.hintsUsed < 3 ? "right" : "wrong");
      },
      missed: (_u, miss) => {
        if (mine(miss.stage)) decide("wrong");
      },
      answered: (_u, _s, q, r) => {
        setRated({ [q]: r });
        decide(r.rating === "had-it" ? "right" : "wrong");
      },
    };
    // A card is worded as its exercise is in the lesson: with what that section has taught.
    const taught = taughtBy(homeOf(card.source.section, ex.id));
    return { unitId: card.source.unit, sectionId: scope, saved, progress: caught, announce: say, ask: NO_ASK, taught, once: true };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ex, stage, scope, announce, card.source.unit, rated, setRated]);
  return (
    <div className="exercise review-exercise" data-block={ex.id} data-kind={ex.kind}>
      {!decided && (
        <p className="review-rule">
          {kindOf(ex).reviewRule?.(ex, stage ?? 0) ?? "Your first check counts. Hints are allowed, but opening the third one counts as not yet."}
        </p>
      )}
      <PartBoundary name={`review:${ex.id}`}>
        <Body ex={ex} env={env} />
      </PartBoundary>
    </div>
  );
}

function ReviewQuestion({ card, question, kept, announce, onResult, decided }: { card: Card; question: Question; kept: Map<string, unknown>; announce: (text: string) => void; onResult: (r: CardResult) => void; decided: boolean }) {
  const scope = reviewScope(card.source.section);
  const [phase, setPhase] = useKept<QuestionPhase>(kept, `${card.id}/phase`, FRESH);
  const [rated, setRated] = useKept<{ answer: string; rating: Rating } | null>(kept, `${card.id}/rated`, null);
  return (
    <div className="exercise review-exercise" data-block={question.id}>
      {!decided && <p className="review-rule">Answer from memory, then compare and rate yourself. Only "I had it" counts as right.</p>}
      <RetrievalQuestion
        bare
        label=""
        sectionId={scope}
        question={question}
        number={0}
        phase={phase}
        saved={rated ? { ...rated, at: 0 } : undefined}
        // A card is answered once in a session, so there is no "Try again" here.
        once
        onPhase={(p) => {
          if (rated) return;
          if (p.revealed && !phase.revealed) announce("The model answer is showing below your answer.");
          setPhase(p);
        }}
        onRate={(answer, rating) => {
          setRated({ answer, rating });
          setPhase(FRESH);
          onResult(rating === "had-it" ? "right" : "wrong");
        }}
        askButton={null}
      />
    </div>
  );
}

/** A saved professor thread as a card: the question again, an answer in the student's own words, then the professor's answer and a self-rating. */
function ReviewThread({ card, thread, kept, announce, onResult, decided }: { card: Card; thread: Thread; kept: Map<string, unknown>; announce: (text: string) => void; onResult: (r: CardResult) => void; decided: boolean }) {
  const [mine, setMine] = useKept(kept, `${card.id}/mine`, "");
  const [shown, setShown] = useKept(kept, `${card.id}/shown`, false);
  const answer = useRef<HTMLDivElement | null>(null);
  const asked = thread.turns.filter((t) => t.role === "student").map((t) => t.text);
  const said = thread.turns.filter((t) => t.role === "professor").map((t) => t.text);
  return (
    <div className="exercise review-exercise review-thread">
      {thread.quote && (
        <>
          <p className="field-label">The passage you asked about</p>
          <blockquote className="note-quote">{thread.quote}</blockquote>
        </>
      )}
      <p className="field-label">You asked</p>
      {asked.map((q, i) => (
        <p className="turn-text review-asked" key={i}>
          {q}
        </p>
      ))}
      {!shown ? (
        <form
          className="question-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!mine.trim()) return;
            flushSync(() => setShown(true));
            announce("The professor's answer is showing below yours.");
            answer.current?.focus({ preventScroll: true });
          }}
        >
          <label htmlFor="review-thread-box">How would you answer it now, in your own words?</label>
          <textarea id="review-thread-box" rows={3} value={mine} onChange={(e) => setMine(e.target.value)} />
          <div className="ask-row">
            <span className="ask-hint">{mine.trim() ? "" : "Write your own answer first. Then you can see what the professor said."}</span>
            <button type="submit" className="btn btn-primary" disabled={!mine.trim()}>
              Show the professor's answer
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="answers">
            <div className="answer">
              <h3>Your answer now</h3>
              <p className="answer-text">{mine.trim()}</p>
            </div>
            <div className="answer answer-model" tabIndex={-1} ref={answer}>
              <h3>What the professor said</h3>
              {said.map((a, i) => (
                <p className="answer-text" key={i}>
                  {a}
                </p>
              ))}
            </div>
          </div>
          {!decided && (
            <div className="rate" role="group" aria-label="How did your answer compare?">
              <span className="rate-label">How did your answer compare?</span>
              {RATINGS.map((r) => (
                <button type="button" key={r} className="btn" onClick={() => onResult(r === "had-it" ? "right" : "wrong")}>
                  {RATING_LABEL[r]}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---- Every card ----------------------------------------------------------------------

const fmtDay = (day: Day) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

function CardList({ cards, review, saved, today, announce }: { cards: Cards; review: ReviewToday; saved: Saved; today: Day; announce: (text: string) => void }) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const list = useRef<HTMLElement | null>(null);
  const rows = useMemo(
    () =>
      cards.all
        .map((card) => ({ card, due: effectiveDue(card, today) }))
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.card.id < b.card.id ? -1 : 1)),
    [cards.all, today],
  );
  /** After a button that has just gone away: the focus goes to something in the same row, or to the heading when the row went too. */
  const focusIn = (cardId: string, selector: string) => {
    const row = [...(list.current?.querySelectorAll<HTMLElement>(".card-row") ?? [])].find((el) => el.dataset.card === cardId);
    (row?.querySelector<HTMLElement>(selector) ?? list.current?.querySelector<HTMLElement>("h2"))?.focus({ preventScroll: true });
  };
  return (
    <section className="review-panel" aria-labelledby="all-cards-title" ref={list}>
      <h2 id="all-cards-title" tabIndex={-1}>
        All cards
      </h2>
      {rows.length === 0 ? (
        <p>No cards yet. What you miss in exercises, questions and exams turns up here, and so does any saved question you add.</p>
      ) : (
        <ul className="card-list">
          {rows.map(({ card, due }) => {
            const info = describe(card, saved);
            const dueToday = isDue(card, today);
            // Due, and not in today's share: it can be asked for.
            const waits = dueToday && review.waiting.some((c) => c.id === card.id);
            return (
              <li key={card.id} className="card-row" data-card={card.id} data-box={card.box} data-due={due}>
                <div className="card-row-main">
                  <p className="card-row-title">{info.title}</p>
                  <p className="section-meta">
                    <span>{info.kind}</span>
                    <span>{info.where}</span>
                  </p>
                  <p className="section-meta">
                    <span className="card-box">
                      Box {card.box} of {LAST_BOX}
                    </span>
                    <span className={dueToday && !waits ? "card-due card-due-now" : "card-due"}>{waits ? "Waiting for a later day" : dueToday ? "Due today" : `Due ${dayInWords(due, today)} (${fmtDay(due)})`}</span>
                    {due > addDays(today, 1) && card.box > 1 && <span>comes back every {intervalOf(card.box)} days</span>}
                  </p>
                </div>
                <div className="note-actions">
                  {confirming === card.id ? (
                    <>
                      <span className="note-confirm" tabIndex={-1} data-confirm="">
                        Remove this card?
                      </span>
                      <button
                        type="button"
                        className="btn btn-small btn-danger"
                        onClick={() => {
                          flushSync(() => {
                            cards.remove(card);
                            setConfirming(null);
                          });
                          announce("Card removed.");
                          list.current?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
                        }}
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => {
                          flushSync(() => setConfirming(null));
                          focusIn(card.id, "[data-remove]");
                        }}
                      >
                        Keep
                      </button>
                    </>
                  ) : (
                    <>
                      {(!dueToday || waits) && (
                        <button
                          type="button"
                          className="btn btn-small"
                          onClick={() => {
                            flushSync(() => {
                              cards.reviewNow(card);
                              review.want(card);
                            });
                            announce("This card is now due today.");
                            focusIn(card.id, "[data-remove]");
                          }}
                        >
                          Review now
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-small btn-quiet"
                        data-remove=""
                        onClick={() => {
                          flushSync(() => setConfirming(card.id));
                          focusIn(card.id, "[data-confirm]");
                        }}
                      >
                        Remove card
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
