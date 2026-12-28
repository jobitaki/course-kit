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

/** How many stages of a family have to be finished: all but the extra ones at its end. */
export function neededStages(ex: Pick<Family, "stages">): number {
  let n = ex.stages.length;
  while (n > 1 && ex.stages[n - 1]!.extra) n -= 1;
  return n;
}

/**
 * The stage of a family that a review card is about: the one that was missed. A card that does not say (an old one) is about the stage the
 * student is at (`finished` counts those behind them), or the last one once all are finished. A stage that is only there to be read
 * leaves nothing to answer: then it is the next one that does.
 */
export function reviewStage(ex: Pick<Family, "stages">, missed: number | undefined, finished: number): number {
  const last = neededStages(ex) - 1;
  const want = missed !== undefined && missed >= 0 && missed < ex.stages.length ? missed : Math.min(Math.max(0, finished), last);
  const toDo = (i: number) => ex.stages[i]!.blanks !== 0;
  for (let i = want; i < ex.stages.length; i++) if (toDo(i)) return i;
  for (let i = want - 1; i >= 0; i--) if (toDo(i)) return i;
  return last;
}

const single = new WeakMap<Exercise, Map<number, Exercise>>();
/** The exercise with this one stage and no other. The same object each time, since plug-ins keep what they work out by the exercise. */
export function onlyStage<T extends Exercise>(ex: T, stage: number): T {
  if (!isFamily(ex)) return ex;
  let of = single.get(ex);
  if (!of) single.set(ex, (of = new Map()));
  if (!of.has(stage)) of.set(stage, { ...ex, stages: [ex.stages[stage]!] } as unknown as Exercise);
  return of.get(stage) as T;
}

/** Whether a review quiz may ask about an exercise: its kind says so, or else an exam could ask it. */
export function quizzable(ex: Exercise): boolean {
  const { quiz, exam } = kindOf(ex);
  if (quiz === false || !exam || exam.eligible?.(ex) === false) return false;
  return quiz?.(ex) ?? true;
}

const blocks = perCourse((c) => new Map(c.plugins.flatMap((p) => p.blocks ?? []).map((b) => [b.kind as string, b as unknown as BlockKind])));
export const blockKind = (kind: string): BlockKind | undefined => blocks().get(kind);

export const toolSupport = (): ToolSupport | undefined => course().plugins.find((p) => p.tools)?.tools;
export const professorSupport = (): ProfessorSupport[] => course().plugins.flatMap((p) => p.professor ?? []);
/** Every idea that the exercises of the course may lean on. */
export const allConcepts = perCourse((c): ReadonlySet<Concept> => new Set(c.plugins.flatMap((p) => p.concepts ?? [])));
