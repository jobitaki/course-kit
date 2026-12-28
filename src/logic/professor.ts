// What the professor is told about proofs. No React.
import type { ProfessorSupport } from "../course/plugin";
import { clip, MAX_STATE, quoteBlock } from "../professor/prompt";

declare module "../professor/prompt" {
  interface ExerciseContext {
    /**
     * For a proof the student writes in their own words. `finished` says whether they have compared it with the checked proof; only
     * then do `checked` and `rubric` go along, and the rule that does changes with it.
     */
    written?: WrittenProof;
    /** True for a proof (or a counterexample): one more rule goes along, on how to help with proofs. */
    proof?: true;
  }
}

export interface WrittenProof {
  /** The statement in symbols, with what may be used for it. */
  statement: string;
  /** What the student has written, in full. */
  text: string;
  /** The stored proof in English. The checker accepted it. */
  checked?: string;
  /** The same proof as the course's author would write it, when there is one. Nothing checked it. */
  model?: string;
  /** What a good proof of the statement does, and what of it the student ticked in their own text. */
  rubric?: readonly { text: string; ticked: boolean }[];
}

/** A proof in the student's own words, and the checked one in English (a test holds every written exercise of the course to it). */
export const MAX_WRITTEN = 4000;
export const MAX_CHECKED_PROOF = 9000;

/** Goes after the standing rules when the question is about a proof exercise, and only then. */
const proofRule = (last: string) => [
  "10. This exercise is about proving statements, and the student has no background in",
  "   logic. On the page a proof is built by choosing moves by name; the checker judges",
  "   each one. While the exercise is UNFINISHED, ask what the shape of the wanted",
  "   statement, or of one known fact, suggests. You may name one move, by the title the",
  "   page gives it, but never say what to fill into it, never list the moves that follow,",
  "   and never give a case that breaks a statement. A step the checker accepted is right",
  "   even if you would have gone another way; one it refused is not a step." + last,
].join("\n");
export const PROOF_RULE = proofRule("");
/** With a passage of the book, rule 1 asks for a rule and a section, which most steps of a proof do not rest on. */
export const PROOF_RULE_IN_BOOK = proofRule(" Rule 1 holds\n   only where a rule of the book is involved; otherwise name the move or the idea.");
/** Goes after the standing rules where the student writes a proof in their own words and has not compared it yet. */
export const WRITTEN_RULE = [
  "10. This exercise is a WRITTEN PROOF: the student proves the statement in their own words,",
  "   as on paper. They have not compared it with the checked proof yet, so it is UNFINISHED",
  "   and rule 2 holds. You are not given the checked proof. Do not write a proof of the",
  "   statement or any part of one, and do not say what comes next. Ask what the shape of the",
  "   statement, or of one fact they have, suggests, or point at one sentence of theirs and",
  "   ask what it rests on. Nothing has checked their text: never say that it is right or",
  "   complete. An earlier conversation below may be from after they compared an earlier",
  "   text: do not repeat steps of the proof from it.",
].join("\n");
/** The same once the checked proof is on the page. */
export const WRITTEN_COMPARED_RULE = [
  "10. This exercise is a WRITTEN PROOF: the student has proved the statement in their own",
  "   words and has compared it with the checked proof, which is given below and which they",
  "   have read. Be direct. Go through their text beside the checked proof and report only",
  "   its gaps, each in a sentence or two: a step that does not follow from what stands before it, a case that is left",
  "   out, a hypothesis that is used and not named. Quote the unclear words and give one",
  "   sentence that mends them. A proof that goes another way than the checked one can",
  "   be good: say then which step you could not follow. The checker's verdict is about the",
  "   checked proof only; nothing but you has read the student's text. Say plainly in your",
  "   answer that your reading is not a check. Never call the student's proof correct, valid",
  "   or complete: if you find no gap, say that you found none and that this proves nothing.",
  "   What they ticked is their own opinion; say so where their text does not bear it out.",
].join("\n");
/** Goes with a question that is not about an exercise, when there are proofs the student has yet to find. */
export const OPEN_PROOFS_RULE = [
  "The student has NOT finished the proofs listed next. If they ask for a proof of one of these statements, of a part of it, or of the",
  "same statement in other words, or with other letters, treat the question as one about an UNFINISHED exercise: rule 2 holds, and not",
  "rule 3. Do not give the proof or its next step, also when it is asked for as an example. Say which exercise it is and help with",
  "one question. Everything else about the lesson, and other examples, may be explained directly.",
].join("\n");

export const professor: ProfessorSupport = {
  rule: (ctx, inBook) => (ctx.written ? (ctx.finished ? WRITTEN_COMPARED_RULE : WRITTEN_RULE) : ctx.proof ? (inBook ? PROOF_RULE_IN_BOOK : PROOF_RULE) : null),
  work: ({ written }) => (written ? ["The statement to prove:", quoteBlock(clip(written.statement, MAX_STATE)), "The student's proof in their own words:", quoteBlock(clip(written.text.trim() || "(nothing written yet)", MAX_WRITTEN))] : []),
  finished: ({ written }) => [
    ...(written?.checked ? ["The checked proof (the checker accepted this one; the student has read it):", quoteBlock(clip(written.checked, MAX_CHECKED_PROOF))] : []),
    ...(written?.model ? ["How a person might write it (by the author of the course, not checked by the checker; the student has read it):", quoteBlock(clip(written.model, MAX_WRITTEN))] : []),
    ...(written?.rubric ? ["What a good written proof of this does (the ticks are the student's own judgement of their text):", quoteBlock(written.rubric.map((r) => `[${r.ticked ? "ticked" : "not ticked"}] ${r.text}`).join("\n"))] : []),
  ],
  openRule: OPEN_PROOFS_RULE,
};
