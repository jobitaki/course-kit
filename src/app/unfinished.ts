// The proofs that a question must not get out of the professor: the written
// proofs that the student has not compared yet and the proof exercises that
// they have not finished (`open` of an exercise kind). A question from a paragraph of the lesson, or from
// office hours, could ask for one of them as if it were lesson text. Pure
// functions, no React.
import { kindOf } from "../course/kinds";
import { allSections } from "../course/lookup";
import type { Exercise, Section } from "../course/types";
import type { OpenProof } from "../professor/prompt";
import { drafts } from "./drafts";
import { lessonProgress, practiceProgress } from "./exercises/status";
import type { SectionProgress, UnitProgress } from "./progress";

type Draft = (key: string) => string;
const NOW: Draft = (key) => drafts.get(key);

const openStatements = (ex: Exercise, sectionId: string, saved: SectionProgress, draft: Draft): string[] => kindOf(ex).open?.(ex, { sectionId, saved, draft }) ?? [];

const openOf = (section: Section, unit: UnitProgress | undefined, draft: Draft): OpenProof[] => {
  const p = practiceProgress(section.id, unit);
  return section.exercises.flatMap((ex) => {
    const statements = openStatements(ex, section.id, p, draft);
    return statements.length ? [{ title: ex.title, statements }] : [];
  });
};

/** Those of one lesson, in its order. */
export const openProofsOf = (section: Section, unit: UnitProgress | undefined, draft: Draft = NOW): OpenProof[] => openOf(section, unit, draft);

const FILLER = new Set("the and for that this with are you your can what does why how about from into have has not any all every some there then give prove proof show please".split(" "));
const words = (s: string): Set<string> => new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2 && !FILLER.has(w)).map((w) => (w.length > 4 ? w.replace(/(ing|es|ed|s)$/, "") : w)));

/**
 * Those of every lesson that the student has opened, the ones that the question is most likely about first: by the words
 * (and signs) that it shares with the title, the prompt and the statement, and among equals the later lesson.
 */
export function openProofsFor(question: string, units: Readonly<Record<string, UnitProgress>>, draft: Draft = NOW): OpenProof[] {
  const asked = words(question);
  const signs = question.replace(/\s+/g, "");
  const found = allSections().flatMap(({ unit, section }) => {
    const u = Object.hasOwn(units, unit.id) ? units[unit.id]! : undefined;
    const lesson = lessonProgress(section.id, u);
    if (lesson.openedAt === undefined && lesson.readAt === undefined) return [];
    const prompts = new Map(section.exercises.map((ex) => [ex.title, "prompt" in ex ? String(ex.prompt) : ""]));
    return openOf(section, u, draft).map((o) => {
      const about = words([o.title, prompts.get(o.title) ?? "", ...o.statements].join(" "));
      const shared = [...asked].filter((w) => about.has(w)).length;
      // Its own statement in signs settles it, and the longest one that is there does: a short one may be a part of another.
      const inSigns = Math.max(0, ...o.statements.map((s) => s.split("To prove: ").at(-1)!.replace(/\s+/g, "")).filter((s) => signs.includes(s)).map((s) => s.length));
      return { o, score: shared + (inSigns > 3 ? 100 + inSigns : 0) };
    });
  });
  // Later lessons first, then by score: sorting keeps the order of equals.
  return found.reverse().sort((a, b) => b.score - a.score).map((x) => x.o);
}
