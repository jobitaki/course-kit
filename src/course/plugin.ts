// What a plug-in gives the kit: kinds of exercise, kinds of blocks, and what
// it knows about tools. The centre of the kit (everything outside `logic/`,
// `calculi/` and `core/`) knows the kinds only through these types, so a
// course that does not register a plug-in does not ship it either.
import type { ComponentType } from "react";
import type { ExerciseContext } from "../professor/prompt";
import type { SectionProgress } from "../app/progress";
import type { ExerciseEnv } from "../app/components/exercises/useWork";
import type { BlockKindId, BlockKinds, Concept, CoreBlock, Exercise, ExerciseKindId, ExerciseKinds, Shape, Tool, Works } from "./types";

/**
 * What the student has put down for an exam question, by the kind of
 * exercise. Plain data, so it can be saved. A plug-in declares its own here.
 */
export interface ExamAnswers {
  explain: { kind: "explain"; text: string };
}
export type ExamAnswer = ExamAnswers[keyof ExamAnswers];
export type AnswerOf<K extends ExerciseKindId> = K extends keyof ExamAnswers ? ExamAnswers[K] : never;

export interface ItemGrade {
  /** The checker's verdict. Null for a self-explanation, which the student rates. */
  ok: boolean | null;
  /** What the checker said, for the student. */
  message: string;
  /** The student's answer as text. */
  given: string;
  /** A right answer, worked out by the checker (or the authored model answer of a self-explanation). */
  model: string;
}

export interface ExamItemProps<K extends ExerciseKindId = ExerciseKindId> {
  /** The question's place in the exam, from 0. */
  n: number;
  ex: ExerciseKinds[K];
  answer: AnswerOf<K>;
  set: (answer: AnswerOf<K>) => void;
  /** What an editor needs from its surroundings. It never asks and never records here. */
  env: ExerciseEnv;
}

/** How an exam asks one kind of exercise: nothing is said about an answer before the whole exam is handed in. */
export interface ExamSupport<K extends ExerciseKindId> {
  /** Whether an exam can ask this exercise at all. Every one when left out. */
  eligible?(ex: ExerciseKinds[K]): boolean;
  blank(ex: ExerciseKinds[K]): AnswerOf<K>;
  /** Reads a saved answer back. `blank` for anything that does not fit the question. */
  parse(ex: ExerciseKinds[K], data: Record<string, unknown>, blank: AnswerOf<K>): AnswerOf<K>;
  /** A saved answer (JSON text) as the question reads now, when the question has changed since. */
  now?(ex: ExerciseKinds[K], text: string, savedAt: number): string;
  /** Whether there is an answer. `ex` is left out where only the answer is known. */
  answered(answer: AnswerOf<K>, ex?: ExerciseKinds[K]): boolean;
  /** Judges an answer. With nothing to judge it says `none`: what to show as the student's answer, such as "(no answer)". */
  grade(ex: ExerciseKinds[K], answer: AnswerOf<K>): Omit<ItemGrade, "model"> | { none: string };
  /** A right answer as text. Shown only after the exam is handed in. */
  model(ex: ExerciseKinds[K]): string;
  /** True when answers are sentences with terms between backticks, and not plain text. */
  inWords?: true;
  /** What the exam asks, when it is not just the exercise's own prompt. */
  prompt(ex: ExerciseKinds[K]): string;
  /** The fixed part of the question as text, shown again beside the result. */
  subject?(ex: ExerciseKinds[K]): string;
  /** What the question lets the student start from. */
  givens?(ex: ExerciseKinds[K]): string[];
  View: ComponentType<ExamItemProps<K>>;
}

/** One kind of exercise: how it is called, shown, asked in an exam and reviewed. What checks it for its author is a `Validator` (testing/), which no page loads. */
export interface ExerciseKind<K extends ExerciseKindId = ExerciseKindId> {
  kind: K;
  /** What the page calls it: "Short answer". */
  label: string;
  /**
   * The exercise itself, with its checker behind it. It keeps its work with `useWork`, and tells the professor about itself with
   * `useAskSource`: the `ExerciseContext` it hands over there is what the prompt says of it.
   */
  Component: ComponentType<{ ex: ExerciseKinds[K]; env: ExerciseEnv }>;
  /** Nothing but the student judges it: an answer in words, rated after a look at another one. */
  selfRated?: true;
  /** It comes in stages (`stages`), each with its `blanks`: 0 for one to read. */
  family?: true;
  /** It offers the other version of work done in two places itself. */
  ownVersions?: true;
  /** What the lesson says over its exercises when all of them are of this kind (`alone`), or some (`beside`, after what the course says). */
  lede?: { alone: string; beside: string };
  /** What a review card of it says about when it counts as right. "Your first check counts…" when left out. */
  reviewRule?(ex: ExerciseKinds[K], stage: number): string;
  /**
   * Whether a review quiz, which Claude writes, may ask about it. `false` where the answer is something that is built and that only the
   * checker can judge (a proof, a term, a type): such a card is reviewed as itself. Left out: whatever an exam can ask, by the exam's words.
   */
  quiz?: false | ((ex: ExerciseKinds[K]) => boolean);
  /** It takes long and asks for much, like a proof. A day of review has few of these (app/share.ts). */
  heavy?: true;
  /** About how many minutes a review of one takes, until the student's own times are known. 2 when left out, 6 for a heavy one. */
  minutes?: number;
  /** How an exam asks it. Left out for a kind that no exam asks. */
  exam?: ExamSupport<K>;
  /** What of it the student has still to find by themselves, as statements: the professor is told not to give it away. What may be used for a statement goes before it, with "To prove: " between. */
  open?(ex: ExerciseKinds[K], at: { sectionId: string; saved: SectionProgress; draft: (key: string) => string }): string[];
}

/** A kind as the centre sees it, which does not know which kind it is: looked up by an exercise's `kind`, it is only ever given exercises of that kind. */
export interface AnyExerciseKind extends Omit<ExerciseKind, "Component" | "reviewRule" | "quiz" | "exam" | "open"> {
  Component: ComponentType<{ ex: Exercise; env: ExerciseEnv }>;
  reviewRule?(ex: Exercise, stage: number): string;
  quiz?: false | ((ex: Exercise) => boolean);
  exam?: AnyExamSupport;
  open?(ex: Exercise, at: { sectionId: string; saved: SectionProgress; draft: (key: string) => string }): string[];
}
export interface AnyExamSupport {
  eligible?(ex: Exercise): boolean;
  blank(ex: Exercise): ExamAnswer;
  parse(ex: Exercise, data: Record<string, unknown>, blank: ExamAnswer): ExamAnswer;
  now?(ex: Exercise, text: string, savedAt: number): string;
  answered(answer: ExamAnswer, ex?: Exercise): boolean;
  grade(ex: Exercise, answer: ExamAnswer): Omit<ItemGrade, "model"> | { none: string };
  model(ex: Exercise): string;
  inWords?: true;
  prompt(ex: Exercise): string;
  subject?(ex: Exercise): string;
  givens?(ex: Exercise): string[];
  View: ComponentType<{ n: number; ex: Exercise; answer: ExamAnswer; set: (answer: ExamAnswer) => void; env: ExerciseEnv }>;
}

/** One kind of block that a plug-in draws. */
export interface BlockKind<K extends BlockKindId = BlockKindId> {
  kind: K;
  View: ComponentType<{ block: BlockKinds[K] }>;
  /** The block as plain text: what the professor is shown, and what a "?" question quotes. */
  text(block: BlockKinds[K]): string;
  /** What it is called on its "?" button, after its `kind`: "rule E-If". */
  name(block: BlockKinds[K]): string;
}

/** What a plug-in knows about the course's tools, when they are moves of something it has. */
export interface ToolSupport {
  /** The title of the tool's move as the page shows it, or "" when the tool is not a move. */
  moveTitle(tool: Pick<Tool, "move" | "name">): string;
  /** What the tool works on, or null for a way of working. */
  works(tool: Pick<Tool, "move" | "name" | "side">): Works | null;
  /** The rows of the table at the top of the Toolkit. One with `later` is there only once a tool for it is open. */
  shapes: readonly { shape: Shape; name: string; sign: string; later?: true }[];
}

/** What a plug-in adds to what the professor is told. */
export interface ProfessorSupport {
  /** A rule for this exercise, after the standing ones. `inBook`: the passage is one of the book's. */
  rule?(ctx: ExerciseContext, inBook: boolean): string | null;
  /** Lines about the student's work, before the checker's verdict. */
  work?(ctx: ExerciseContext): string[];
  /** Lines that go along once the exercise is finished. */
  finished?(ctx: ExerciseContext): string[];
  /** What stands before the list of what the student has yet to find (`ExerciseKind.open`). */
  openRule?: string;
}

export interface SubjectPlugin {
  /** Stable name, unique among the plug-ins of a course: "logic". */
  id: string;
  kinds?: readonly PluginKind[];
  blocks?: readonly PluginBlock[];
  /** Drawn under the text of an example, when the example has something for it. */
  ExampleExtra?: ComponentType<{ block: Extract<CoreBlock, { kind: "example" }> }>;
  /** Every idea its exercises may lean on. An exam comes after the lessons, so there all of them count as taught. */
  concepts?: readonly Concept[];
  tools?: ToolSupport;
  professor?: ProfessorSupport;
  /** The plug-in's own settings for this course, which it reads back with `pluginOptions(id)`. */
  options?: unknown;
}

/** A kind in a plug-in's list. Its own types are gone here; `defineKind` checked them. */
export type PluginKind = { readonly kind: ExerciseKindId; readonly label: string };
export type PluginBlock = { readonly kind: BlockKindId };
export const defineKind = <K extends ExerciseKindId>(kind: ExerciseKind<K>): ExerciseKind<K> => kind;
export const defineBlock = <K extends BlockKindId>(block: BlockKind<K>): BlockKind<K> => block;
