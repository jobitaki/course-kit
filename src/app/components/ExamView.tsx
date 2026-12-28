// A unit's exam: ten questions drawn from this unit and the ones before it,
// with no hints and no professor. Nothing is judged until the exam is handed
// in; then every answer is checked, a score is given, and each missed
// question becomes a card in the review queue.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { findSection } from "../../course/lookup";
import { examPoolFor, examPoolOf, examSources, findExercise } from "../../course/pool";
import type { Exercise, Unit } from "../../course/types";
import { useCourse } from "../../course/current";
import { allConcepts, isFamily, isSelfRated, kindOf } from "../../course/kinds";
import { missOf } from "../attempts";
import { anotherLook, answerNow, blankAnswer, EMPTY_EXAM, examReady, examStage, freshSeed, gradeItem, hasReview, isAnswered, itemCorrect, MAX_KEPT_ANSWER, mixText, optionalText, parseAnswer, selectExam, type ExamAnswer, type ExamAttempt, type ExamItemRef, type ExamResult, type ItemGrade, type ResultItem } from "../exams";
import { RATINGS, type Rating } from "../progress";
import { RATING_LABEL, summarize } from "../retrieval";
import { homeHref, lessonHref, reviewHref } from "../routing";
import type { Exams } from "../useExams";
import type { Progress } from "../useProgress";
import { ExamItem, examGivens, examPrompt, examSubject } from "./ExamItem";
import { Prose } from "./Prose";
import type { ExerciseEnv } from "./exercises/useWork";

interface Resolved {
  ref: ExamItemRef;
  exercise: Exercise;
  lessonTitle: string;
  lessonSlug: string;
}

/** A question as it is shown once the exam is over. */
interface Reviewed extends Resolved {
  n: number;
  grade: ItemGrade;
  rating: Rating | null;
}

function resolve(items: readonly ExamItemRef[]): (Resolved | null)[] {
  return items.map((ref) => {
    const found = findExercise(ref.section, ref.exerciseId);
    return found ? { ref, exercise: found.exercise, lessonTitle: found.located.section.title, lessonSlug: found.located.section.slug } : null;
  });
}

const readAnswer = (ex: Exercise, text: string): ExamAnswer => {
  if (!text) return blankAnswer(ex);
  try {
    return parseAnswer(ex, JSON.parse(text));
  } catch {
    return blankAnswer(ex);
  }
};

const savedAnswer = (a: ExamAttempt, ex: Exercise, n: number): string => answerNow(ex, a.answers[n] ?? "", a.answeredAt[n] ?? 0);

const fmtDate = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const NO_ASK: ExerciseEnv["ask"] = { button: () => null, provide: () => {} };
/** Whether the page itself puts the answers of this kind into sentences, with terms between backticks. */
const inWords = (ex: Exercise): boolean => !!kindOf(ex).exam?.inWords;

interface Finished {
  items: Reviewed[];
  score: number;
  total: number;
}

export function ExamView({ unit, exams, progress, announce }: { unit: Unit; exams: Exams; progress: Progress; announce: (text: string) => void }) {
  const { units: UNITS } = useCourse();
  const unitIndex = UNITS.findIndex((u) => u.id === unit.id);
  // An optional lesson that the student has not marked as read is not asked about: opening one to skim it does not bring it into the exam.
  const { pool, optional } = useMemo(() => {
    const isRead = (u: string, s: string) => summarize(findSection(s)!.section, progress.units[u]).state === "read";
    const whole = examPoolOf(unit);
    const mine = examPoolFor(whole, isRead, (p) => examReady(p, unitIndex));
    const from = new Set(whole.map((p) => p.unit));
    const rows = UNITS.filter((u) => from.has(u.id)).flatMap((u) => {
      const lessons = u.chapters.flatMap((c) => c.sections.filter((s) => s.optional));
      return lessons.length ? [{ unit: u.id === unit.id ? "This unit" : `Unit ${u.number}`, lessons: lessons.length, read: progress.load === "loaded" || progress.load === "off" ? lessons.filter((s) => isRead(u.id, s.id)).length : null }] : [];
    });
    // The pool is whole though something was left out of it: too little was left.
    const all = mine.length === whole.length && rows.some((r) => r.read !== r.lessons);
    return { pool: mine, optional: optionalText(rows, all ? "all" : "read") };
  }, [unit, unitIndex, progress.units, progress.load]);
  const ready = examReady(pool, unitIndex);
  // Whether a stored attempt exists is only known once the stored exams have been read. Until then this is not "no attempt".
  const doc = Object.hasOwn(exams.byUnit, unit.id) ? exams.byUnit[unit.id]! : EMPTY_EXAM;
  const current = doc.current;
  const known = exams.known;
  // The attempt just finished, kept on screen so each answer can be read with its verdict.
  const [last, setLast] = useState<Finished | null>(null);
  const [starting, setStarting] = useState(false);
  const [startNote, setStartNote] = useState("");
  const top = useRef<HTMLHeadingElement | null>(null);
  const score = useRef<HTMLElement | null>(null);

  // The score appears at the top of the page, where the student is not: go there and put the focus on it.
  const onFinished = useCallback((result: Finished | null) => {
    flushSync(() => setLast(result));
    window.scrollTo(0, 0);
    (score.current ?? top.current)?.focus({ preventScroll: true });
  }, []);

  const mix = useMemo(() => mixText(pool, unitIndex, (i) => `Unit ${UNITS[i]?.number ?? i}`), [pool, unitIndex]);
  // The latest result, question by question, as it was: worked out again from the answers kept with it, so it is still there after a reload.
  const latest = doc.results[doc.results.length - 1];
  const stored = useMemo(() => (!last && !current && hasReview(latest) ? reviewResult(latest) : null), [last, current, latest]);
  const title = `Unit ${unit.number} exam`;
  const another = anotherLook(unit.chapters.reduce((n, c) => n + c.sections.length, 0), doc.results.length);

  if (!ready) {
    return (
      <div className="exam">
        <header className="map-head">
          <p className="section-tag">Unit {unit.number}</p>
          <h1 tabIndex={-1}>{title}</h1>
          <p className="lede">This exam comes with the unit's lessons, in a later version. It will have ten questions, from this unit{examSources(unit).length > 0 ? " and the units before it" : ""}.</p>
          <a className="btn" href={homeHref}>
            Back to the course map
          </a>
        </header>
      </div>
    );
  }

  const begin = async () => {
    if (starting) return;
    setStarting(true);
    setStartNote("");
    let count = 0;
    const outcome = await exams.start(unit.id, (stored) => {
      const lastResult = stored.results[stored.results.length - 1];
      const seed = freshSeed(pool, unitIndex, lastResult?.items.map((i) => ({ unit: unit.id, section: i.section, exerciseId: i.exerciseId })));
      const picked = selectExam(pool, unitIndex, seed);
      count = picked.length;
      return { seed, items: picked.map((p) => ({ unit: p.unit, section: p.section, exerciseId: p.exercise.id })) };
    });
    flushSync(() => {
      setStarting(false);
      if (outcome === "started") setLast(null);
      if (outcome === "unknown") setStartNote("Your saved work could not be reached just now, so the exam was not started: an attempt may be in progress on another device. Try again in a moment.");
    });
    if (outcome === "unknown") {
      announce("The exam was not started: your saved work could not be reached.");
      return;
    }
    window.scrollTo(0, 0);
    top.current?.focus({ preventScroll: true });
    announce(outcome === "started" ? `The exam has started: ${count} questions. Nothing is checked until you hand it in.` : "An attempt at this exam was already in progress. It is shown here.");
  };

  return (
    <div className="exam">
      <header className="map-head">
        <p className="section-tag">Unit {unit.number}</p>
        <h1 tabIndex={-1} ref={top}>
          {title}
        </h1>
        {exams.load === "off" && <p className="notice">Saving is not available in this view, so an exam in progress and its result last only until you close the page.</p>}
      </header>
      {current && current.submittedAt === undefined ? (
        <InProgress key={current.startedAt} unit={unit} attempt={current} exams={exams} progress={progress} announce={announce} top={top} onFinished={onFinished} />
      ) : current ? (
        <Rating_ key={current.startedAt} unit={unit} attempt={current} exams={exams} progress={progress} announce={announce} onFinished={onFinished} />
      ) : known !== "yes" && !last ? (
        // Not known yet whether an attempt is in progress: starting one now could put a blank attempt in its place.
        <section className="review-panel" aria-label="About this exam" data-exam-state={known}>
          {known === "loading" ? (
            <p className="margin-status">Looking for your saved exams…</p>
          ) : (
            <>
              <p className="notice">Your saved exams could not be loaded, so it is not known whether you have an attempt in progress. The exam can be started once they are.</p>
              <div className="exercise-actions">
                <button type="button" className="btn btn-primary" onClick={exams.retry}>
                  Try loading again
                </button>
                <a className="btn" href={homeHref}>
                  Back to the course map
                </a>
              </div>
            </>
          )}
        </section>
      ) : (
        <>
          {last && <Results items={last.items} score={last.score} total={last.total} boxRef={score} />}
          <section className="review-panel" aria-label="About this exam">
            {!last && (
              <>
                <p data-exam-mix="">
                  <strong>{mix}</strong>
                </p>
                {optional && <p data-exam-optional="">{optional}</p>}
                <ul className="review-feeds">
                  <li>No hints, and the professor cannot be asked while an exam is in progress.</li>
                  <li>
                    The exercises, the recall questions and review are closed until you hand in or give up, because they would check your answers for you. The
                    lessons stay open to read. The exam is meant to show what you can do without them, so look only if you are truly lost.
                  </li>
                  <li>Nothing is checked until you hand the whole exam in. Then you get a score, the checker's verdict on each answer, and a right answer for each question.</li>
                  <li>Your answers are saved as you go, so you can leave and come back.</li>
                  <li>Every question you miss becomes a card in your review queue. A self-explanation left blank counts as missed.</li>
                </ul>
              </>
            )}
            {another && <p data-second-attempt="">{another}</p>}
            {known !== "yes" && <p className="notice">Your saved exams cannot be reached just now, so another attempt cannot be started yet.</p>}
            {startNote && <p className="notice" data-start-note="">{startNote}</p>}
            <div className="exercise-actions">
              {known === "yes" && (
                <button type="button" className="btn btn-primary" data-start-exam="" disabled={starting} onClick={() => void begin()}>
                  {starting ? "Starting…" : doc.results.length > 0 ? "Take the exam again, with a different mix of questions" : "Start the exam"}
                </button>
              )}
              {last && (
                <a className="btn" href={reviewHref}>
                  Go to review
                </a>
              )}
              <a className="btn" href={homeHref}>
                Back to the course map
              </a>
            </div>
          </section>
          {doc.results.length > 0 && (
            <section className="review-panel" aria-labelledby="past-results">
              <h2 id="past-results">Your results so far</h2>
              <ul className="card-list">
                {[...doc.results].reverse().map((r) => (
                  <li key={r.startedAt} className="card-row" data-result="">
                    <div className="card-row-main">
                      <p className="card-row-title">
                        {r.score} of {r.total}
                      </p>
                      <p className="section-meta">
                        <span>{fmtDate(r.at)}</span>
                        {r.items.some((i) => !i.correct) && (
                          <span>
                            Missed:{" "}
                            {r.items
                              .filter((i) => !i.correct)
                              .map((i) => findExercise(i.section, i.exerciseId)?.exercise.title ?? "a question no longer here")
                              .join("; ")}
                          </span>
                        )}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {stored && latest && (
            <>
              <section className="review-panel" aria-labelledby="latest-review" data-latest-review="">
                <h2 id="latest-review">Your latest attempt, question by question</h2>
                <p>
                  {fmtDate(latest.at)}: {latest.score} of {latest.total}. Each answer is shown as you handed it in, with the checker's verdict and a right answer.
                </p>
              </section>
              <ResultList items={stored} />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** A stored result as the list of its questions, each graded again from the answer kept with it. A question no longer in the course is left out. */
function reviewResult(result: ExamResult): Reviewed[] {
  return result.items.flatMap((item, n) => {
    const found = findExercise(item.section, item.exerciseId);
    if (!found) return [];
    const { exercise, located } = found;
    const grade = gradeItem(exercise, readAnswer(exercise, answerNow(exercise, item.answer ?? "", result.at)));
    const answerLost = item.answer === undefined;
    // What was recorded stands: the stored right or wrong is shown even if the checker has changed since, or the answer was too long to keep.
    const ok = grade.ok === null ? null : item.correct;
    const shown: ItemGrade = answerLost
      ? { ...grade, ok, given: "(your answer was not kept with this result)", message: item.correct ? "This answer was right." : "This answer was not right." }
      : ok !== grade.ok
        ? { ...grade, ok, message: item.correct ? "This answer was marked right." : "This answer was marked wrong." }
        : grade;
    const rating: Rating | null = item.rating ?? (grade.ok === null ? (item.correct ? "had-it" : "missed") : null);
    return [{ ref: { unit: located.unit.id, section: item.section, exerciseId: item.exerciseId }, exercise, lessonTitle: located.section.title, lessonSlug: located.section.slug, n, grade: shown, rating }];
  });
}

// ---- Answering ---------------------------------------------------------------------

interface PhaseProps {
  unit: Unit;
  attempt: ExamAttempt;
  exams: Exams;
  progress: Progress;
  announce: (text: string) => void;
  /** Null when the attempt turned out to be over already (finished or given up in another tab). */
  onFinished: (last: Finished | null) => void;
}

/** Grades every question of an attempt that can still be found. */
function review(attempt: ExamAttempt): Reviewed[] {
  return resolve(attempt.items).flatMap((r, n) => {
    if (!r) return [];
    const answer = readAnswer(r.exercise, savedAnswer(attempt, r.exercise, n));
    return [{ ...r, n, grade: gradeItem(r.exercise, answer), rating: attempt.ratings?.[n] ?? null }];
  });
}

/**
 * Records the result, and a miss for every question that was not right. One
 * attempt has one result: when it is already over (another tab recorded it,
 * or gave it up), nothing is recorded here, neither result nor misses.
 */
async function conclude(unit: Unit, attempt: ExamAttempt, items: Reviewed[], exams: Exams, progress: Progress): Promise<Finished | null> {
  const rows = items.map((i): ResultItem => {
    const row: ResultItem = { section: i.ref.section, exerciseId: i.ref.exerciseId, correct: itemCorrect(i.grade, i.rating) === true };
    // The answer goes with the result, so the question can be shown again with its verdict after a reload.
    const answer = savedAnswer(attempt, i.exercise, i.n);
    if (answer.length <= MAX_KEPT_ANSWER) row.answer = answer;
    if (i.rating) row.rating = i.rating;
    return row;
  });
  if (!(await exams.finish(unit.id, attempt.startedAt, rows))) return null;
  const at = Date.now();
  for (const i of items) {
    if (itemCorrect(i.grade, i.rating) === true) continue;
    const reason = isSelfRated(i.exercise) ? (i.rating === "partly" ? "self-rated-partly" : "self-rated-missed") : "wrong-first-check";
    progress.missed(i.ref.unit, missOf("exercise", i.ref.unit, i.ref.section, i.ref.exerciseId, reason, at, isFamily(i.exercise) ? examStage(i.exercise) : undefined));
  }
  return { items, score: rows.filter((r) => r.correct).length, total: rows.length };
}

function InProgress({ unit, attempt, exams, announce, top, progress }: PhaseProps & { top: React.RefObject<HTMLHeadingElement | null> }) {
  const resolved = useMemo(() => resolve(attempt.items), [attempt.items]);
  // Each answer is read back from its saved text once, so a question is only drawn again when its own answer changes.
  const cache = useRef(new Map<number, { text: string; answer: ExamAnswer }>());
  const answers = resolved.map((r, n) => {
    if (!r) return null;
    const text = savedAnswer(attempt, r.exercise, n);
    const hit = cache.current.get(n);
    if (hit && hit.text === text) return hit.answer;
    const answer = readAnswer(r.exercise, text);
    cache.current.set(n, { text, answer });
    return answer;
  });
  const [confirming, setConfirming] = useState<"hand-in" | "give-up" | null>(null);
  const [handing, setHanding] = useState(false);
  const { answer: saveAnswer } = exams;
  const onChange = useCallback(
    (n: number, a: ExamAnswer) => {
      saveAnswer(unit.id, n, a);
    },
    [saveAnswer, unit.id],
  );
  const env = useMemo<ExerciseEnv>(() => ({ unitId: unit.id, sectionId: `exam~${unit.id}`, saved: { questions: {} }, progress, announce, ask: NO_ASK, // An exam comes after the whole unit, so nothing in it is ahead of the lessons.
    taught: allConcepts() }), [unit.id, progress, announce]);

  const total = resolved.filter(Boolean).length;
  const done = answers.filter((a, n) => a && isAnswered(a, resolved[n]?.exercise)).length;
  const foot = useRef<HTMLDivElement | null>(null);
  /** Asking "for good?" swaps the buttons: the focus goes to the question, and back to the button that asked when it is taken back. */
  const ask = (what: "hand-in" | "give-up" | null, back?: string) => {
    flushSync(() => setConfirming(what));
    foot.current?.querySelector<HTMLElement>(what ? "[data-confirm]" : (back ?? "[data-hand-in]"))?.focus({ preventScroll: true });
  };

  const handIn = async () => {
    if (handing) return;
    setHanding(true);
    // From here the attempt is handed in, in every tab; this part of the page gives way to the ratings or the result.
    const handed = await exams.submit(unit.id);
    const toRate = handed ? review(handed).filter((g) => g.grade.ok === null).length : 0;
    if (toRate > 0) announce(`Handed in. Rate your ${toRate === 1 ? "explanation" : `${toRate} explanations`} to see your score.`);
    window.scrollTo(0, 0);
    top.current?.focus({ preventScroll: true });
  };

  return (
    <>
      <p className="exam-rules">
        Nothing is checked until you hand in. There are no hints, and the professor cannot be asked while the exam is in progress, here or anywhere
        else on the page. The exercises, recall questions and review are closed too; the lessons stay open to read. Your answers are saved as you go.
      </p>
      <ol className="exercise-list exam-list">
        {resolved.map((r, n) =>
          r && answers[n] ? (
            <ExamItem key={n} n={n} ex={r.exercise} answer={answers[n]} onChange={onChange} env={env} />
          ) : (
            <li key={n} className="exercise exam-item">
              <p className="notice">Question {n + 1} is no longer in the course. It is left out of the score.</p>
            </li>
          ),
        )}
      </ol>
      <div className="review-panel exam-foot" ref={foot}>
        <p className="review-count" data-answered={done}>
          <strong>
            {done} of {total} answered.
          </strong>
        </p>
        {confirming === "hand-in" ? (
          <div className="exercise-actions" role="group" aria-label="Hand in for good?" tabIndex={-1} data-confirm="">
            <span className="note-confirm">
              {done < total ? `${total - done} ${total - done === 1 ? "question has" : "questions have"} no answer and will count as missed. ` : ""}Hand in for good? You cannot change an answer afterwards.
            </span>
            <button type="button" className="btn btn-primary" data-confirm-hand-in="" disabled={handing} onClick={() => void handIn()}>
              {handing ? "Handing in…" : "Hand in"}
            </button>
            <button type="button" className="btn" disabled={handing} onClick={() => ask(null, "[data-hand-in]")}>
              Keep working
            </button>
          </div>
        ) : confirming === "give-up" ? (
          <div className="exercise-actions" role="group" aria-label="Give this attempt up?" tabIndex={-1} data-confirm="">
            <span className="note-confirm">Give this attempt up? Your answers are thrown away and nothing is recorded.</span>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                exams.abandon(unit.id);
                announce("The attempt is given up. Nothing was recorded.");
                top.current?.focus({ preventScroll: true });
              }}
            >
              Give up
            </button>
            <button type="button" className="btn" onClick={() => ask(null, "[data-give-up]")}>
              Keep working
            </button>
          </div>
        ) : (
          <div className="exercise-actions">
            <button type="button" className="btn btn-primary" data-hand-in="" onClick={() => ask("hand-in")}>
              Hand in the exam
            </button>
            <button type="button" className="btn btn-quiet" data-give-up="" onClick={() => ask("give-up")}>
              Give up this attempt
            </button>
          </div>
        )}
      </div>
    </>
  );
}

/** Handed in, with self-explanations still to rate: every checked answer is shown, and the score follows the last rating. */
function Rating_({ unit, attempt, exams, progress, announce, onFinished }: PhaseProps) {
  const graded = useMemo(() => review(attempt), [attempt]);
  const unrated = graded.filter((g) => g.grade.ok === null && !g.rating);
  const list = useRef<HTMLDivElement | null>(null);
  const busy = useRef(false);
  const latest = useRef({ graded, attempt, onFinished });
  latest.current = { graded, attempt, onFinished };
  const left = unrated.length;
  // Nothing left to rate (there was nothing to rate, or the last rating has just been given): the result is recorded, once.
  useEffect(() => {
    if (left > 0 || busy.current) return;
    busy.current = true;
    const now = latest.current;
    void conclude(unit, now.attempt, now.graded, exams, progress).then((result) => {
      announce(result ? `You scored ${result.score} of ${result.total}. Each answer is shown below with the checker's verdict.` : "This attempt was already finished in another tab. Its result is in your results below.");
      latest.current.onFinished(result);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);
  const rate = (n: number, rating: Rating) => {
    flushSync(() => exams.rate(unit.id, n, rating));
    // The buttons just used are gone: go on to the next explanation still to rate. After the last one the score takes the focus.
    const next = list.current?.querySelector<HTMLElement>("[data-correct=unrated] .exercise-title");
    if (next) {
      announce("Rating noted.");
      next.focus();
    }
  };
  return (
    <>
      <section className="review-panel" aria-label="Handed in">
        <p className="review-count">
          <strong>Handed in.</strong>{" "}
          {left > 0
            ? `Compare your ${left === 1 ? "explanation" : `${left} explanations`} below with the model answer and rate ${left === 1 ? "it" : "each"}. Your score follows. The professor can be asked again once that is done.`
            : "Recording your result…"}
        </p>
      </section>
      <div ref={list}>
        <ResultList items={graded} onRate={rate} />
      </div>
    </>
  );
}

// ---- Results ----------------------------------------------------------------------------

function Results({ items, score, total, boxRef }: { items: Reviewed[]; score: number; total: number; boxRef: React.RefObject<HTMLElement | null> }) {
  const missed = total - score;
  return (
    <>
      <section className="review-panel exam-score" aria-label="Your result" tabIndex={-1} ref={boxRef}>
        <p className="exam-score-line" data-score={score} data-total={total}>
          You scored <strong>{score}</strong> of <strong>{total}</strong>.
        </p>
        <p>
          {missed === 0
            ? "Every answer was right."
            : `${missed} ${missed === 1 ? "question was" : "questions were"} missed. ${missed === 1 ? "It is" : "They are"} now in your review queue and due tomorrow.`}
        </p>
      </section>
      <ResultList items={items} />
    </>
  );
}

function ResultList({ items, onRate }: { items: Reviewed[]; onRate?: (n: number, rating: Rating) => void }) {
  return (
    <ol className="exercise-list exam-list">
      {items.map((i) => {
        const correct = itemCorrect(i.grade, i.rating);
        const subject = examSubject(i.exercise);
        return (
          <li key={i.n} className="exercise exam-item" data-question={i.n + 1} data-correct={correct === null ? "unrated" : String(correct)}>
            <div className="exercise-heading">
              <h2 className="exercise-title" tabIndex={-1}>
                <span className="exercise-number">Question {i.n + 1}.</span> {i.exercise.title}
              </h2>
              <p className="exercise-meta">
                <span className={`exercise-mark ${correct ? "exercise-done" : ""}`}>{correct === null ? "To rate" : correct ? "Right" : "Missed"}</span>
                <a href={lessonHref(i.lessonSlug)}>From the lesson “{i.lessonTitle}”</a>
              </p>
            </div>
            <p className="exercise-prompt">
              <Prose text={examPrompt(i.exercise)} />
            </p>
            {examGivens(i.exercise).length > 0 && (
              <p className="exam-givens">
                If you know <Prose text={examGivens(i.exercise).map((g) => `\`${g}\``).join(", ")} />, show:
              </p>
            )}
            {subject && (
              <p className="step-start">
                <code className="code-long">{subject}</code>
              </p>
            )}
            <div className="answers">
              <div className="answer">
                <h3>Your answer</h3>
                <p className="answer-text exam-answer">{inWords(i.exercise) ? <Prose text={i.grade.given} /> : i.grade.given}</p>
              </div>
              <div className="answer answer-model">
                <h3>{isSelfRated(i.exercise) ? "Model answer" : "A right answer"}</h3>
                <p className="answer-text exam-answer">{isSelfRated(i.exercise) || inWords(i.exercise) ? <Prose text={i.grade.model} /> : i.grade.model}</p>
              </div>
            </div>
            {i.grade.ok !== null ? (
              <p className={`verdict ${i.grade.ok ? "verdict-ok" : "verdict-bad"}`} data-verdict={i.grade.ok ? "ok" : "bad"}>
                <strong className="verdict-word">{i.grade.ok ? "Correct." : "Not right."}</strong>{" "}
                <span className="exam-message">
                  <Prose text={i.grade.message} />
                </span>
              </p>
            ) : i.rating ? (
              <p className={`verdict ${i.rating === "had-it" ? "verdict-ok" : "verdict-bad"}`}>
                You rated this: <strong>{RATING_LABEL[i.rating]}</strong>
              </p>
            ) : (
              <div className="rate" role="group" aria-label={`Question ${i.n + 1}: how did your answer compare?`}>
                <span className="rate-label">How did your answer compare?</span>
                {RATINGS.map((r) => (
                  <button type="button" key={r} className="btn" onClick={() => onRate?.(i.n, r)}>
                    {RATING_LABEL[r]}
                  </button>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
