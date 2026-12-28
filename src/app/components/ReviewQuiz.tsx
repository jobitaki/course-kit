// One question of a review quiz (quiz.ts): multiple choice, checked here, or a sentence or two of writing, compared with a model answer and
// rated by the student. What is typed and chosen is kept by the review page, so a question left and come back to is as it was.
import { useRef } from "react";
import { flushSync } from "react-dom";
import { RATINGS } from "../progress";
import { MAX_WRITTEN, type QuizGiven, type QuizItem } from "../quiz";
import { RATING_LABEL } from "../retrieval";
import type { CardResult } from "../review";
import { Prose } from "./Prose";

export function ReviewQuiz({
  item,
  position,
  headRef,
  given,
  onGiven,
  onResult,
  onSkip,
  onDoubt,
  announce,
}: {
  item: QuizItem;
  position: string;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  given: QuizGiven;
  onGiven: (next: QuizGiven) => void;
  onResult: (r: CardResult) => void;
  /** Go on without an answer. */
  onSkip: () => void;
  onDoubt: () => void;
  announce: (text: string) => void;
}) {
  const answer = useRef<HTMLDivElement | null>(null);
  const decided = given.result !== undefined;
  const mine = given.text ?? "";
  return (
    <>
      <header className="review-card-head">
        <p className="section-tag">{item.where}</p>
        <h2 id="review-card-title" tabIndex={-1} ref={headRef}>
          {position}
        </h2>
      </header>
      <p className="quiz-prompt">
        <Prose text={item.prompt} />
      </p>
      {item.kind === "choice" ? (
        <>
          <div className="choices quiz-choices" role="group" aria-label="Answers">
            {item.options.map((option, i) => (
              <button
                type="button"
                key={i}
                className="btn choice"
                aria-pressed={given.picked === i}
                // Once checked, the options are there to read: the one chosen and the right one are marked.
                disabled={decided}
                data-right={decided && i === item.answer ? "" : undefined}
                onClick={() => onGiven({ ...given, picked: i })}
              >
                <span>
                  <Prose text={option} />
                </span>
              </button>
            ))}
          </div>
          {!decided && (
            <div className="exercise-actions">
              <button type="button" className="btn btn-primary" disabled={given.picked === undefined} onClick={() => onResult(given.picked === item.answer ? "right" : "wrong")}>
                Check
              </button>
              {given.picked === undefined && <span className="ask-hint">Choose one answer.</span>}
            </div>
          )}
          {decided && (
            <p className={`verdict ${given.result === "right" ? "verdict-ok" : given.result === "wrong" ? "verdict-bad" : "verdict-pending"}`}>
              {given.result !== "skipped" && <strong className="verdict-word">{given.result === "right" ? "Right." : "Not this one."}</strong>}{" "}
              {given.result !== "right" && (
                <>
                  {given.result === "wrong" ? "The right answer is" : "The quiz takes this as right:"} “<Prose text={item.options[item.answer]!} />”.{" "}
                </>
              )}
              <Prose text={item.why} />
            </p>
          )}
        </>
      ) : !given.shown && !decided ? (
        <form
          className="question-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!mine.trim()) return;
            flushSync(() => onGiven({ ...given, shown: true }));
            announce("A model answer is showing below yours.");
            answer.current?.focus({ preventScroll: true });
          }}
        >
          <label htmlFor="review-quiz-box">Your answer, in a sentence or two</label>
          <textarea id="review-quiz-box" rows={3} value={mine} maxLength={MAX_WRITTEN} onChange={(e) => onGiven({ ...given, text: e.target.value })} />
          <div className="ask-row">
            <span className="ask-hint">{mine.trim() ? "" : "Write your own answer first. Then you can see a model answer."}</span>
            <button type="submit" className="btn btn-primary" disabled={!mine.trim()}>
              Show a model answer
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="answers">
            {mine.trim() && (
              <div className="answer">
                <h3>Your answer</h3>
                <p className="answer-text">{mine.trim()}</p>
              </div>
            )}
            <div className="answer answer-model" tabIndex={-1} ref={answer}>
              <h3>A model answer</h3>
              <p className="answer-text">
                <Prose text={item.model} />
              </p>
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
      {!decided && (
        <div className="exercise-actions quiz-aside">
          <button type="button" className="btn btn-quiet" data-skip="" onClick={onSkip}>
            Skip
          </button>
          <button type="button" className="btn btn-quiet" data-doubt="" onClick={onDoubt}>
            This question seems wrong
          </button>
        </div>
      )}
    </>
  );
}
