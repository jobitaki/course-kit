// The calculi plug-in: derivations, steps and types in small languages, each
// with a parser, an evaluator and a checker of its own. A course registers `calculi()`.
import { defineKind, type SubjectPlugin } from "../course/plugin";
import { ExampleDerivation, ruleBlock } from "./components/blocks";
import { DerivationExercise } from "./components/DerivationExercise";
import { BreakExercise, ClassifyExercise, ShortExercise, TypeExercise } from "./components/SimpleExercises";
import { StepExercise } from "./components/StepExercise";
import { breakExam, classifyExam, derivationExam, shortExam, stepExam, typeExam } from "./exam";

export type * from "./types";
export type { Feature } from "../core/simple/features";

export const calculi = (): SubjectPlugin => ({
  id: "calculi",
  // Terms, types, runs and derivations are built, and only the checker can judge one: a quiz that Claude writes asks about none of them.
  // To say what a term is (a value, stuck) is a choice between three words, which a question can ask for.
  kinds: [
    defineKind({ kind: "derivation", label: "Build a derivation", Component: DerivationExercise, family: true, quiz: false, heavy: true, minutes: 5, exam: derivationExam }),
    defineKind({ kind: "step", label: "Step a term", Component: StepExercise, quiz: false, minutes: 3, exam: stepExam }),
    defineKind({ kind: "classify", label: "Classify", Component: ClassifyExercise, exam: classifyExam }),
    defineKind({ kind: "type", label: "Type it", Component: TypeExercise, quiz: false, exam: typeExam }),
    defineKind({ kind: "break", label: "Break the rule", Component: BreakExercise, quiz: false, minutes: 3, exam: breakExam }),
    defineKind({ kind: "short", label: "Short answer", Component: ShortExercise, quiz: false, exam: shortExam }),
  ],
  blocks: [ruleBlock],
  ExampleExtra: ExampleDerivation,
  concepts: ["value", "numeric-value", "normal-form", "stuck", "derivation"],
});
