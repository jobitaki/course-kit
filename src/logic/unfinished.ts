// What of a proof exercise the student has still to find: statements that the
// professor must not prove for them. Pure functions, no React.
import { answerDraft } from "../app/answerDrafts";
import { draftKeys } from "../app/drafts";
import { decodeSession } from "../app/exercises/session";
import { stageOf } from "../app/progress";
import { oldHomeOf } from "../course/moved";
import type { ExerciseKind } from "../course/plugin";
import type { ExerciseOf } from "../course/types";
import { claimOfWritten, FRESH_WRITTEN, notEnough, parseWritten } from "./written";

type Open<K extends "proof" | "written"> = NonNullable<ExerciseKind<K>["open"]>;

/** A claim as the author wrote it, on one line. Nothing is checked for this: a whole course of proofs would take seconds. */
const inOneLine = (c: { goal: string; givens?: readonly { statement: string }[] }): string => (c.givens?.length ? `${c.givens.map((g) => g.statement).join("; ")}. To prove: ${c.goal}` : c.goal);

/** A written proof that has not been compared yet. */
export const openWritten: Open<"written"> = (ex: ExerciseOf<"written">, { sectionId, saved, draft }) => {
  if (Object.hasOwn(saved.questions, ex.id)) return [];
  const from = oldHomeOf(sectionId, ex.id);
  const text = draft(draftKeys.work(sectionId, ex.id)) || (from ? draft(draftKeys.work(from, ex.id)) : "");
  // As on the page: compared, and there is still something that it was compared with.
  const compared = !!text && decodeSession(text, FRESH_WRITTEN, (d) => parseWritten(ex, d)).work.compared && !notEnough(answerDraft(sectionId, ex.id, draft));
  return compared ? [] : [inOneLine(claimOfWritten(ex))];
};

/** The stages of a proof that are not finished. */
export const openStages: Open<"proof"> = (ex, { saved }) => [...new Set(ex.stages.slice(stageOf(saved, ex.id)).map((s) => inOneLine(s.claim ?? ex)))];
