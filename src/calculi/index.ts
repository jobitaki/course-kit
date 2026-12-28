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
  kinds: [
    defineKind({ kind: "derivation", label: "Build a derivation", Component: DerivationExercise, family: true, exam: derivationExam }),
    defineKind({ kind: "step", label: "Step a term", Component: StepExercise, exam: stepExam }),
    defineKind({ kind: "classify", label: "Classify", Component: ClassifyExercise, exam: classifyExam }),
    defineKind({ kind: "type", label: "Type it", Component: TypeExercise, exam: typeExam }),
    defineKind({ kind: "break", label: "Break the rule", Component: BreakExercise, exam: breakExam }),
    defineKind({ kind: "short", label: "Short answer", Component: ShortExercise, exam: shortExam }),
  ],
  blocks: [ruleBlock],
  ExampleExtra: ExampleDerivation,
  concepts: ["value", "numeric-value", "normal-form", "stuck", "derivation"],
});
