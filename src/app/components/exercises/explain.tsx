// The one kind of exercise that every course has: an answer in the student's
// own words, then a model answer and a rating of their own.
import { useState } from "react";
import { defineKind, type ExamItemProps } from "../../../course/plugin";
import type { ExerciseOf } from "../../../course/types";
import { answerDraft, clearAnswerDraft, setAnswerDraft } from "../../answerDrafts";
import { draftKeys } from "../../drafts";
import { answerText, MAX_ANSWER_TEXT } from "../../examText";
import type { Rating } from "../../progress";
import { FRESH as FRESH_PHASE, designContext, LONG_ANSWER, questionContext, type QuestionPhase } from "../../retrieval";
import { RetrievalQuestion } from "../RetrievalQuestion";
import { HintButton, HintList, useAskSource } from "./parts";
import { useWork, type ExerciseEnv } from "./useWork";

const EXPLAIN_LABEL = "Self-explanation exercise";

/** Write, then reveal a model answer and rate yourself: the retrieval question, with hints. */
export function ExplainExercise({ ex, env }: { ex: ExerciseOf<"explain">; env: ExerciseEnv }) {
  const [phase, setPhase] = useState<QuestionPhase>(FRESH_PHASE);
  // Only the hints opened are kept for this kind; the answer itself is a draft of its own.
  const w = useWork<number>(env, ex.id, draftKeys.work(env.sectionId, ex.id), 0, () => 0);
  const saved = Object.hasOwn(env.saved.questions, ex.id) ? env.saved.questions[ex.id] : undefined;

  useAskSource(env.ask, ex.id, () => ({ quote: `${ex.title}. ${ex.prompt}`, exercise: ex.openDesign ? designContext(ex, phase, saved, answerDraft(env.sectionId, ex.id)) : questionContext(ex, phase, saved, answerDraft(env.sectionId, ex.id), EXPLAIN_LABEL) }));

  const rate = (answer: string, rating: Rating) => {
    const at = Date.now();
    env.progress.answered(env.unitId, env.sectionId, ex.id, { answer, rating, at }, ex.openDesign ? "design" : "exercise");
    if (!ex.openDesign) env.progress.attempted(env.unitId, env.sectionId, ex.id, { at, correct: rating === "had-it", hintsUsed: w.run.hints });
    clearAnswerDraft(env.sectionId, ex.id, answer);
    w.reset();
    setPhase(FRESH_PHASE);
    env.announce("Your answer and rating are noted.");
  };
  return (
    <div className="exercise-body">
      <RetrievalQuestion
        bare
        label=""
        boxLabel={ex.openDesign ? "Your worksheet" : ex.answer.length > LONG_ANSWER ? "Your explanation" : "Your explanation, in a sentence or two"}
        long={ex.openDesign}
        sectionId={env.sectionId}
        question={ex}
        number={0}
        phase={phase}
        saved={saved}
        onPhase={(p) => {
          if (p.revealed && !phase.revealed) env.announce("The model answer is showing below your answer.");
          // A design is gone on with, not answered again from nothing.
          if (ex.openDesign && p.retrying && !phase.retrying && saved && !answerDraft(env.sectionId, ex.id)) setAnswerDraft(env.sectionId, ex.id, saved.answer);
          setPhase(p);
        }}
        onRate={rate}
        askButton={null}
        extra={
          <>
            <HintList hints={ex.hints} shown={w.run.hints} announce={env.announce} />
            <div className="exercise-actions">
              <HintButton shown={w.run.hints} onMore={() => w.hint()} />
            </div>
          </>
        }
      />
    </div>
  );
}

// ---- In an exam

function ExplainItem({ n, answer, set }: ExamItemProps<"explain">) {
  const id = `exam-explain-${n}`;
  const left = MAX_ANSWER_TEXT - answer.text.length;
  const near = left <= 200;
  return (
    <div className="question-form">
      <label className="field-label" htmlFor={id}>
        Your explanation, in a sentence or two. You rate it yourself after handing in.
      </label>
      <textarea id={id} rows={3} value={answer.text} maxLength={MAX_ANSWER_TEXT} aria-describedby={near ? `${id}-count` : undefined} onChange={(e) => set({ kind: "explain", text: e.target.value.slice(0, MAX_ANSWER_TEXT) })} />
      {/* The box stops at the limit, where everyone can see it: nothing is cut later without a word. */}
      {near && (
        <p className="field-count" id={`${id}-count`} data-count={left}>
          {left === 0 ? `This is the longest an explanation can be (${MAX_ANSWER_TEXT} characters).` : `${left} ${left === 1 ? "character" : "characters"} left.`}
        </p>
      )}
    </div>
  );
}

export const explainKind = defineKind({
  kind: "explain",
  label: "Explain in your own words",
  Component: ExplainExercise,
  selfRated: true,
  reviewRule: () => 'Answer, then compare and rate yourself. Only "I had it" counts as right.',
  exam: {
    eligible: (ex) => !ex.openDesign,
    blank: () => ({ kind: "explain", text: "" }),
    parse: (_, d) => ({ kind: "explain", text: answerText(d.text) }),
    answered: (a) => !!a.text.trim(),
    // Nothing written is nothing to compare with the model answer: it is missed, and no rating is asked for.
    grade: (_, a) => (a.text.trim() ? { ok: null, message: "Compare your answer with the model answer and rate it yourself.", given: a.text.trim() } : { none: "(left blank)" }),
    model: (ex) => ex.answer,
    prompt: (ex) => ex.prompt,
    View: ExplainItem,
  },
});
