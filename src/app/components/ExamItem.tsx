// One exam question: the same kinds as the practice exercises, but only the
// answer is taken down. Nothing is checked, no hint is offered and the
// professor cannot be asked until the whole exam has been handed in.
import { memo } from "react";
import { kindOf } from "../../course/kinds";
import type { Exercise } from "../../course/types";
import type { ExamAnswer } from "../exams";
import { PartBoundary } from "./PartBoundary";
import { Prose } from "./Prose";
import type { ExerciseEnv } from "./exercises/useWork";

/** What an exam asks of an exercise, when it has no prompt of its own that fits. */
export const examPrompt = (ex: Exercise): string => kindOf(ex).exam?.prompt(ex) ?? ("prompt" in ex ? (ex.prompt ?? "") : "");
/** The fixed part of a question as text: what it is about. Shown again beside the result. */
export const examSubject = (ex: Exercise): string => kindOf(ex).exam?.subject?.(ex) ?? "";
/** What a question lets the student start from. */
export const examGivens = (ex: Exercise): string[] => kindOf(ex).exam?.givens?.(ex) ?? [];

interface ItemProps {
  n: number;
  ex: Exercise;
  answer: ExamAnswer;
  onChange: (n: number, answer: ExamAnswer) => void;
  /** What an editor needs from its surroundings. It never asks and never records here. */
  env: ExerciseEnv;
}

export const ExamItem = memo(function ExamItem({ n, ex, answer, onChange, env }: ItemProps) {
  const set = (a: ExamAnswer) => onChange(n, a);
  const how = kindOf(ex).exam;
  return (
    <li className="exercise exam-item" data-question={n + 1} data-kind={ex.kind} data-exercise={ex.id}>
      <div className="exercise-heading">
        <h2 className="exercise-title">
          {/* An exercise's title often names the rule or the idea asked for, so an exam does not show it: the number and the kind only. */}
          <span className="exercise-number">Question {n + 1}.</span> {kindOf(ex).label}
        </h2>
      </div>
      <p className="exercise-prompt">
        <Prose text={examPrompt(ex)} />
      </p>
      <PartBoundary name={`exam:${n + 1}`}>
        {how && answer.kind === ex.kind && <how.View n={n} ex={ex} answer={answer} set={set} env={env} />}
      </PartBoundary>
    </li>
  );
});
