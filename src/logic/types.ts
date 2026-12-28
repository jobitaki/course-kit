// What the logic plug-in adds to the words a course is written in: the kinds of
// exercise that prove, refute and write proofs, and the shapes its tools go by.
import type { ProofNode } from "../core/logic";
import type { ExerciseBase, Hints } from "../course/types";

/** What a statement, or a place of a proof, can be like, as far as the choice of a tool goes. `tools.ts` says what counts as which. */
type LogicShape =
  /** The outermost sign. `all` is any for-all. */
  | "and" | "or" | "imp" | "iff" | "not" | "ex" | "all"
  /** A for-all, among those at the front, over numbers, or over things that a set of rules builds (terms, graphs). */
  | "all-numbers" | "all-built"
  /** The same over things that no rules build but that have a number, such as a rank, where an induction on a number is on offer. */
  | "all-measured"
  /** A for-all with an if-part, among those at the front, that rules conclude from facts of its own kind: `a ⇝+ b ⇒ …`. And one about every run, or every reachable state. */
  | "all-derived" | "all-runs"
  /** `≤`, `<` or `=` between numbers, or something about numbers put together from them. */
  | "number"
  /** That two names of variables differ: `y ≠ x`. */
  | "names-differ"
  /** An equality of any things; of two sets. */
  | "equality" | "set-equality"
  | "subset"
  /** That a thing is in a set that is built with a sign or written out. */
  | "member"
  /** A fact about a relation that is given by rules: `a ⇝* b`, `succ t is a numeric value`. */
  | "by-rules"
  /** About a system of parties: a step from one state to another, a run, and that a state is reachable. */
  | "step" | "run" | "reachable"
  /** A word, or a sign such as `⊆`, that has a definition. */
  | "defined"
  /** A function that is defined by equations stands in it: `size(succ t1)`. */
  | "function"
  /** Known: there is a number, or a thing that rules build, about which no fact says anything. */
  | "a-number" | "a-built-thing"
  /** Wanted: a plain fact, with nothing to take apart. */
  | "plain"
  /** Wanted: one of the facts that are known. */
  | "known"
  /** Wanted: anything, in an exercise that names "Prove a helper fact first" among its moves. */
  | "helper"
  /** Wanted: anything, in a case with an earlier one beside it. */
  | "earlier-case"
  /** Known: some result proved before may be cited. */
  | "earlier-result"
  /** A statement to be judged true or false. */
  | "to-judge";

/** What a proof exercise asks for, with one proof of it. Statements are in the notation of the exercise's theory. */
export interface ProofClaim {
  goal: string;
  /** Things that are already there when the proof starts, with their sorts: `{ t: "Term" }`. */
  vars?: Readonly<Record<string, string>>;
  givens?: readonly { name: string; statement: string }[];
  /** Results proved before this one that may be cited. The facts of the theory are always there. */
  /** `from` is the id of the theory a result was proved in, when that is another one: such as `runs`, for a result about any system. */
  lemmas?: readonly { name: string; statement: string; from?: string }[];
  /**
   * Results that this exercise gave in an earlier version and no longer gives. Work on it that cites one is left out, with a word;
   * an answer in an exam that does is judged as it was then. They are never offered.
   */
  retired?: ProofClaim["lemmas"];
  /**
   * A finished proof, built with `node(...)` from `core/logic`. The worked
   * stage shows it, the fading stages leave out its last moves, and hints are
   * made from it. The student may prove the claim in another way: only the
   * checker judges. Never shown before the student is done.
   */
  solution: ProofNode;
}

/** An attempt that a lesson invites and that cannot work (`deadEnd` of a proof exercise). */
export interface DeadEnd extends DeadEndWay {
  /** Other ways a student is likely to go about the same attempt and be refused before it gets stuck: free too. `then` is all that is said there, so it says what is wrong as well. */
  also?: readonly DeadEndWay[];
}
export interface DeadEndWay {
  move: string;
  refusals: readonly string[];
  then: string;
}

/** One stage of a proof family. */
export interface ProofStage {
  /** Extra practice: marked as such, and the exercise counts as done without it. Only for the last stage or stages. */
  extra?: true;
  /** `false` when an exam should not ask this stage: it then asks the last one that it may, such as the longer proof before a short corollary. */
  exam?: false;
  /**
   * How many moves are left to the student, counted from the end of the proof
   * as it is read. 0 is the fully worked proof, shown one move at a time;
   * "all" gives only the statement.
   */
  blanks: number | "all";
  /**
   * The cases that are left to the student, when they are not the last ones: the place of each in the proof, by the number of
   * the case at every step from the first (from 0), such as `[[0, 1]]` for the second case after the second step. Everything
   * else is there. `blanks` is then the number of moves in those cases together.
   */
  open?: readonly (readonly number[])[];
  /** Another claim for this stage, so that the student does not just copy the stage before. The exercise's own when left out. */
  claim?: ProofClaim;
  /** For the worked stage: a sentence for each move, in reading order. Generated when left out. */
  notes?: readonly string[];
  /** Generated from the first open or wrong step when left out. */
  hints?: Hints;
}

/** A small made-up world, for a statement about abstract things and relations: what there is, and which facts hold. */
export interface SmallWorld {
  /** The things of each abstract sort: `{ Thing: ["ann", "bob"] }`. */
  things: Readonly<Record<string, readonly string[]>>;
  /** The facts that hold, `Likes(ann, bob)`. Every other fact about them does not. */
  holds: readonly string[];
}

/** Something a good written proof does, which the student looks for in their own text. */
export interface RubricItem {
  /** Letters, digits and dashes, unique in the exercise. Never renamed: a saved rating refers to it. */
  id: string;
  /** Finishes "My proof ...": "says what the induction is on". */
  text: string;
}

export type WrittenExercise = ExerciseBase & {
  kind: "written";
  /** The id of a theory that the plug-in was given (`logic({ theories })`). */
  theory: string;
  prompt: string;
  /** What is to be proved, in the notation of the theory. */
  statement: string;
  /** Three to six. */
  rubric: readonly RubricItem[];
  /**
   * How a person might write the proof: paragraphs in the notation of the prompt, as a list or parted by blank lines. Shown above
   * the printed proof after "Compare". Written by hand, so nothing checks it.
   */
  model?: string | readonly string[];
  hints: Hints;
} & (
    | ({
        /** One proof of the statement, built with `node(...)`, as `solution` is in a proof exercise. Shown in English after "Compare". */
        proof: ProofNode;
        claim?: undefined;
      } & Pick<ProofClaim, "vars" | "givens" | "lemmas">)
    /** A claim the unit has already (any `ProofClaim`), with its proof, its givens and the results it cites. Its `goal` has to be `statement`. */
    | { claim: ProofClaim; proof?: undefined; vars?: undefined; givens?: undefined; lemmas?: undefined }
  );

declare module "../course/types" {
  interface Shapes extends Record<LogicShape, true> {}
  interface ExerciseKinds {
    /** Prove a statement by moves the checker knows. A family of stages that starts fully worked and fades to the bare statement. */
    proof: ExerciseBase & {
      kind: "proof";
      /** The id of a theory that the plug-in was given (`logic({ theories })`). */
      theory: string;
      prompt: string;
      /** The ids of the moves on offer ("similar" is one). All of them when left out. */
      moves?: readonly string[];
      /**
       * The first move of an attempt that the lesson invites the student to make and that cannot work: an induction on a
       * statement too weak for it. Where simple arithmetic is refused after that move, the page says so and nothing is counted.
       * For an attempt that gets stuck elsewhere, `refusals` names the refusals that are free after it (their `condition`,
       * such as "not-the-goal" or "not-settled"), and `then` says in a sentence or two why it is stuck and how to begin instead.
       * `also` lists slips in setting the attempt up that are free as well.
       */
      deadEnd?: string | DeadEnd;
      /** Whether a place that has nothing left to show closes by itself (true when left out). */
      autoClose?: boolean;
      stages: readonly ProofStage[];
    } & ProofClaim;
    /** Say whether a statement is true, and if it is false give the case that breaks it. */
    counterexample: ExerciseBase & {
      kind: "counterexample";
      theory: string;
      prompt?: string;
      /** A for-all statement, or one about plain letters (P, Q), which the student then sets to true or false. */
      statement: string;
      world?: SmallWorld;
      /** Whether the statement is true. The checker cannot decide this in general, so the author says it; `exerciseProblems` (logic/validate.ts) checks it. */
      truth: boolean;
      /** For a false statement: one case that breaks it, by variable or letter. For a true one: left out. Never shown before the student is right. */
      breaks?: Readonly<Record<string, string>>;
      /**
       * For a true statement: a proof of it, and results it may cite. Needed when the search for a case against it cannot
       * settle the matter, which is so for most statements about endlessly many things. For authors' tests only, never shown.
       */
      proof?: Pick<ProofClaim, "solution" | "lemmas">;
      /** For a true statement: why, in a sentence or two. Shown once the student has it right. */
      why?: string;
      hints: Hints;
    };
    /**
     * Prove a statement in the student's own words, then compare with a checked proof printed in English, tick what the text
     * does (`rubric`) and rate it. Nothing judges the text; the checker's verdict is about the stored proof only. Never in an exam.
     */
    written: WrittenExercise;
  }
}
