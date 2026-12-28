// A proof in the student's own words: the stored proof it is compared with,
// when there is enough on the page to compare, and what the professor is told.
// Nothing here judges the student's text. Pure functions, no React.
import { easierLetters, NUMBERS, printTerm, proofText, type Formula, type ProofReport } from "../core/logic";
import { ticksNow } from "../course/moved";
import { symbolsIn } from "../core/logic/ast";
import type { Exercise } from "../course/types";
import type { ProofClaim } from "./types";
import { NOT_CHECKED, type ExerciseContext } from "../professor/prompt";
import { MAX_ANSWER_LENGTH, type QuestionResult } from "../app/progress";
import { RATING_LABEL, type QuestionMode } from "../app/retrieval";
import { reportOf, setUp, type Setup } from "./setup";
import { toCore } from "./tree";
import { show } from "./words";

export type WrittenEx = Extract<Exercise, { kind: "written" }>;

/** The longest text the box takes: what a saved answer can hold, so nothing is cut later. */
export const MAX_WRITTEN_TEXT = MAX_ANSWER_LENGTH;

export const claimOfWritten = (ex: WrittenEx): ProofClaim =>
  ex.claim ?? { goal: ex.statement, solution: ex.proof, ...(ex.vars ? { vars: ex.vars } : {}), ...(ex.givens ? { givens: ex.givens } : {}), ...(ex.lemmas ? { lemmas: ex.lemmas } : {}) };

const ready = new WeakMap<WrittenEx, Setup | string>();
/** The statement read and the stored proof checked. A message for the author when either does not hold: the page then shows no exercise at all. */
export function writtenSetup(ex: WrittenEx): Setup | string {
  let s = ready.get(ex);
  if (s === undefined) ready.set(ex, (s = setUp(ex, claimOfWritten(ex))));
  return s;
}
/** The longest hand-written model, all its paragraphs together. */
export const MAX_MODEL = 2500;
/** The hand-written model of an exercise in paragraphs, or none. */
export const modelParagraphs = (ex: Pick<WrittenEx, "model">): string[] => [ex.model ?? []].flat().flatMap((x) => x.split(/\n\s*\n/)).map((x) => x.trim()).filter(Boolean);
const read = new WeakMap<Setup, ProofReport>();
/** The stored proof as it is printed for reading: checked like any other, with letters that are easier to follow. */
export function checkedReport(s: Setup): ProofReport {
  let r = read.get(s);
  if (!r) read.set(s, (r = s.solution ? easierLetters(s.problem, toCore(s.solution)!) : reportOf(s.problem, s.solution)));
  return r;
}
/** The stored proof in English, printed from the checker's own report of it. */
export const checkedProof = (s: Setup): string => proofText(s.problem, checkedReport(s));

const LEAST_WORDS = 4;
const LEAST_LENGTH = 20;
/** Why there is nothing to compare yet, or "" when there is: at least a sentence has to be there before the checked proof is shown. */
export function notEnough(text: string): string {
  const t = text.trim();
  if (!t) return "Write your own proof first. One sentence is enough to begin with.";
  return t.length < LEAST_LENGTH || t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length < LEAST_WORDS ? "Write at least a whole sentence of your proof first. Then you can compare." : "";
}

/** What of an exercise in progress is kept beside the text itself. */
export interface WrittenWork {
  /** The checked proof is on the page. */
  compared: boolean;
  /** The ids of what the student has ticked. */
  ticks: readonly string[];
}
export const FRESH_WRITTEN: WrittenWork = { compared: false, ticks: [] };
/** Reads saved work back. A tick for something that is no longer asked is left out. */
export function parseWritten(ex: WrittenEx, data: unknown): WrittenWork | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (typeof d.compared !== "boolean" || !Array.isArray(d.ticks)) return null;
  return { compared: d.compared, ticks: tidyTicks(ex, d.ticks) };
}
/** Each tick once, in the order of the list. */
export const tidyTicks = (ex: WrittenEx, ticks: readonly unknown[]): string[] => ex.rubric.map((r) => r.id).filter((id) => ticks.includes(id));

export interface TheoryLine {
  name: string;
  /** In signs, ready to show: "Γ ⊢ t : Bool and ... give ...". */
  premises: string[];
  says: string;
  summary: string;
}
/**
 * The rules, definitions and equations behind the words of the statement, and behind the words of those. What every theory has about
 * numbers is left out. For looking things up while writing.
 */
export function theoryLines(s: Setup): TheoryLine[] {
  const p = s.problem;
  const t = p.theory;
  const own = (x: string) => !NUMBERS.fns.has(x) && !NUMBERS.preds.has(x);
  const about = new Set<string>();
  const add = (f: Formula) => symbolsIn(f).forEach((x) => own(x) && about.add(x));
  [p.state.goal, ...p.state.givens.map((g) => g.statement)].forEach(add);
  s.claim.lemmas?.forEach((l) => p.lemmas.has(l.name) && add(p.lemmas.get(l.name)!.statement));
  // A set grows while it is gone through, so this follows each word to the words that explain it.
  for (const x of about) {
    for (const d of t.defs) if (d.about === x) add(d.right);
    for (const name of t.preds.get(x)?.rules ?? []) [...t.rules.get(name)!.premises, t.rules.get(name)!.conclusion].forEach(add);
    for (const e of t.fns.get(x)?.equations ?? []) [e.right, ...(e.when ?? [])].forEach((y) => symbolsIn(y).forEach((z) => own(z) && about.add(z)));
  }
  const defs = t.defs.filter((d) => about.has(d.about)).map((d) => ({ name: d.name, premises: [], says: `${show(p, d.left)} means ${show(p, d.right)}`, summary: d.summary }));
  const rules = [...t.rules.values()].filter((r) => about.has(r.conclusion.pred)).map((r) => ({ name: r.name, premises: r.premises.map((x) => show(p, x)), says: show(p, r.conclusion), summary: r.summary }));
  const equations = [...t.fns.values()].filter((f) => about.has(f.name)).flatMap((f) => f.equations.map((e) => ({ name: f.name, premises: (e.when ?? []).map((x) => show(p, x)), says: `${printTerm(t, e.left)} = ${printTerm(t, e.right)}`, summary: "" })));
  return [...defs, ...rules, ...equations];
}

export interface WrittenView {
  mode: QuestionMode;
  typed: string;
  ticks: readonly string[];
  saved?: QuestionResult;
}

/** What the statement rests on, in lines: what is known, what may be cited, and what is to be proved. */
export function statementText(s: Setup): string {
  const p = s.problem;
  const cited = [...p.lemmas.values()].filter((l) => s.claim.lemmas?.some((x) => x.name === l.name));
  return [
    ...p.state.givens.map((g) => `Known (${g.name}): ${show(p, g.statement)}`),
    ...cited.map((l) => `Earlier result (${l.name}): ${show(p, l.statement)}`),
    `To prove: ${show(p, p.state.goal)}`,
  ].join("\n");
}

/**
 * The professor's view. Until the student has compared, neither the checked
 * proof, nor the model, nor the list of what a good one does is passed on at all.
 */
export function writtenContext(ex: WrittenEx, s: Setup, v: WrittenView): ExerciseContext {
  const head = `Written proof "${ex.title}": ${ex.prompt}`;
  if (v.mode === "answering")
    return {
      finished: false,
      state: `${head}\nThe student has not compared their text with the checked proof yet.`,
      verdict: `${NOT_CHECKED}. Nothing on the page can check a proof in words.`,
      written: { statement: statementText(s), text: v.typed },
    };
  const own = v.mode === "saved" ? v.saved : undefined;
  const ticks = own ? ticksNow(ex.id, own.ticks ?? [], own.at) : v.ticks;
  return {
    finished: true,
    state: `${head}\nThe student has compared their text with the checked proof. ${own ? `They rated it: "${RATING_LABEL[own.rating]}".` : "They have not rated it yet."}`,
    verdict: "The checked proof below is PROVED: the checker accepts every step of it. That says nothing about the student's text, which is not checked and which nothing on the page can check.",
    written: { statement: statementText(s), text: own ? own.answer : v.typed, checked: checkedProof(s), ...(ex.model ? { model: modelParagraphs(ex).join("\n\n") } : {}), rubric: ex.rubric.map((r) => ({ text: r.text, ticked: ticks.includes(r.id) })) },
  };
}

/** What "Ask the professor to read it" asks. */
export const READ_IT = "Please read my proof beside the checked one. Where does it have a gap, and which step is unclear?";
