import { useEffect, useRef, type ReactNode, type Ref } from "react";
import type { RetrievalQuestion as Question } from "../../course/types";
import { oldAnswerKey, useAnswerDraft } from "../answerDrafts";
import { draftKeys } from "../drafts";
import { OtherVersions } from "./exercises/OtherVersions";
import { MAX_ANSWER_LENGTH, RATINGS, type QuestionResult, type Rating } from "../progress";
import { answerParts, FRESH, LONG_ANSWER, questionMode, RATING_LABEL, type QuestionPhase } from "../retrieval";
import { Prose } from "./Prose";

/**
 * One retrieval question. The student has to write an answer before the model
 * answer can be shown; then they rate themself, and may try again later.
 */
export function RetrievalQuestion({
  sectionId,
  question,
  number,
  phase,
  saved,
  onPhase,
  onRate,
  askButton,
  bare,
  label,
  boxLabel = "Your answer, from memory",
  extra,
  once,
  long,
}: {
  sectionId: string;
  question: Pick<Question, "id" | "prompt" | "answer">;
  number: number;
  phase: QuestionPhase;
  /** Their last rated attempt, if there is one. */
  saved: QuestionResult | undefined;
  onPhase: (next: QuestionPhase) => void;
  onRate: (answer: string, rating: Rating) => void;
  askButton: ReactNode;
  /** Inside an exercise card, which has its own frame, heading and "?": only the prompt and the answering parts are drawn. */
  bare?: boolean;
  /** What goes in front of the prompt instead of "Question N.". */
  label?: string;
  boxLabel?: string;
  /** Shown under the answer box while answering: an exercise's hints. */
  extra?: ReactNode;
  /** The question is answered once here (a review card): a rated answer offers no "Try again". */
  once?: boolean;
  /** The answer is a longer piece of the student's own work, which is gone on with later. */
  long?: boolean;
}) {
  const [typed, setTyped] = useAnswerDraft(sectionId, question.id);
  const mode = questionMode(phase, !!saved);
  // Once the student is in the answer box, a saved attempt that turns up late must not swap the box
  // for the model answer. Say so in the phase, where the professor's context reads it too.
  const begin = () => {
    if (!phase.started) onPhase({ ...phase, started: true });
  };
  const left = MAX_ANSWER_LENGTH - typed.length;
  const boxId = `answer-${question.id}`;

  // When the question changes state, move focus to the new content so a
  // keyboard or screen-reader user is not left on a control that has gone.
  const root = useRef<HTMLElement | null>(null);
  const lastMode = useRef(mode);
  useEffect(() => {
    if (lastMode.current === mode) return;
    const cameFromSavedByLoad = lastMode.current === "answering" && mode === "saved" && !root.current?.contains(document.activeElement);
    lastMode.current = mode;
    if (!cameFromSavedByLoad) root.current?.querySelector<HTMLElement>("[data-focus]")?.focus({ preventScroll: true });
  }, [mode]);

  const answers = (mine: string) => (
    <div className={question.answer.length > LONG_ANSWER ? "answers answers-long" : "answers"} data-select>
      <div className="answer">
        <h3>Your answer</h3>
        <p className="answer-text">{mine.trim() || "(left blank)"}</p>
      </div>
      <div className="answer answer-model" tabIndex={-1} data-focus={mode === "revealed" ? "" : undefined}>
        <h3>Model answer</h3>
        {answerParts(question.answer).map((part, i) => (
          <p key={i}>
            <Prose text={part} />
          </p>
        ))}
      </div>
    </div>
  );

  const Frame = bare ? "div" : "li";
  return (
    <Frame className={bare ? "question-bare" : "question"} ref={root as Ref<HTMLLIElement & HTMLDivElement>} data-block={bare ? undefined : question.id}>
      <div className="question-head">
        <p className="question-prompt" data-select>
          {(label ?? `Question ${number}.`) && <span className="question-number">{label ?? `Question ${number}.`}</span>} <Prose text={question.prompt} />
        </p>
        {askButton}
      </div>

      {mode === "answering" && (
        <form
          className="question-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) onPhase({ ...phase, revealed: true });
          }}
        >
          <OtherVersions base={draftKeys.answer(sectionId, question.id)} before={oldAnswerKey(sectionId, question.id) ?? undefined} />
          <label htmlFor={boxId}>{boxLabel}</label>
          <textarea
            id={boxId}
            rows={long ? 12 : 3}
            value={typed}
            // What is typed is kept whole when it is saved: the box stops where the saved answer would.
            maxLength={long ? MAX_ANSWER_LENGTH : undefined}
            data-focus=""
            onFocus={begin}
            onChange={(e) => {
              begin();
              setTyped(e.target.value);
            }}
          />
          <div className="ask-row">
            <span className="ask-hint">
              {saved && !phase.retrying
                ? "You answered this question before. Your earlier answer is kept."
                : typed.trim()
                  ? long && left <= 300
                    ? left < 0
                      ? `This is ${-left} characters too long to be saved whole.`
                      : `${left} characters left.`
                    : ""
                  : "Write your own answer first. Then you can see the model answer."}
            </span>
            <span className="question-buttons">
              {saved && (
                <button type="button" className="btn" onClick={() => onPhase(FRESH)}>
                  Back to my last answer
                </button>
              )}
              <button type="submit" className="btn btn-primary" disabled={!typed.trim()}>
                Show answer
              </button>
            </span>
          </div>
        </form>
      )}
      {mode === "answering" && extra}

      {mode === "revealed" && (
        <>
          {answers(typed)}
          <div className="rate" role="group" aria-label="How did your answer compare?">
            <span className="rate-label">How did your answer compare?</span>
            {RATINGS.map((r) => (
              <button type="button" key={r} className="btn" onClick={() => onRate(typed, r)}>
                {RATING_LABEL[r]}
              </button>
            ))}
          </div>
        </>
      )}

      {mode === "saved" && saved && (
        <>
          {answers(saved.answer)}
          <div className="rate">
            <span className="rate-label" tabIndex={once ? -1 : undefined} data-focus={once ? "" : undefined}>
              You rated this: <strong>{RATING_LABEL[saved.rating]}</strong>
            </span>
            {!once && (
              <button type="button" className="btn" data-focus="" onClick={() => onPhase({ ...FRESH, retrying: true })}>
                {long ? "Go on with it" : "Try again"}
              </button>
            )}
          </div>
        </>
      )}
    </Frame>
  );
}
