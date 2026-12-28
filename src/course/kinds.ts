// The registry: what the plug-ins of the course, and the kit itself, say about
// each kind of exercise and block. Nothing else in the centre of the kit
// switches on a kind.
import { explainKind } from "../app/components/exercises/explain";
import { course, perCourse } from "./current";
import type { AnyExerciseKind, BlockKind, ProfessorSupport, ToolSupport } from "./plugin";
import type { Concept, Exercise } from "./types";

const kinds = perCourse((c) => new Map([explainKind, ...c.plugins.flatMap((p) => p.kinds ?? [])].map((k) => [k.kind as string, k as unknown as AnyExerciseKind])));
/** Every kind the course can use. */
export const exerciseKinds = (): AnyExerciseKind[] => [...kinds().values()];
/** How exercises of this kind are shown, asked and judged. */
export function kindOf(ex: { kind: Exercise["kind"] }): AnyExerciseKind {
  const k = kinds().get(ex.kind);
  if (!k) throw new Error(`No plug-in of this course has the exercise kind "${ex.kind}".`);
  return k;
}

/** The kinds that nothing but the student judges: an answer in words, rated after a look at another one. */
export const isSelfRated = (ex: Exercise): boolean => !!kindOf(ex).selfRated;

/** An exercise that comes in fading stages. */
export type Family = Exercise & { stages: readonly { blanks: number | "all"; extra?: true; exam?: false }[] };
export const isFamily = (ex: Exercise): ex is Family => !!kindOf(ex).family;

const blocks = perCourse((c) => new Map(c.plugins.flatMap((p) => p.blocks ?? []).map((b) => [b.kind as string, b as unknown as BlockKind])));
export const blockKind = (kind: string): BlockKind | undefined => blocks().get(kind);

export const toolSupport = (): ToolSupport | undefined => course().plugins.find((p) => p.tools)?.tools;
export const professorSupport = (): ProfessorSupport[] => course().plugins.flatMap((p) => p.professor ?? []);
/** Every idea that the exercises of the course may lean on. */
export const allConcepts = perCourse((c): ReadonlySet<Concept> => new Set(c.plugins.flatMap((p) => p.concepts ?? [])));
