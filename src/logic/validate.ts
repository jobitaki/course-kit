// What is wrong with a proof or counterexample exercise, said to its author.
// The page trusts what an exercise says; this is where it is checked, by the
// content tests, over every registered exercise. The app does not import it.
import { checkProof, findCounterexample, findWorldAgainst, MOVES, openProblem, parseStatement, printStatement, SIMILAR, SIMILAR_MOVE, World, type Formula, type ProofNode, type Theory } from "../core/logic";
import { theoryOf } from "./options";
import type { Validator } from "../../testing";
import type { Exercise } from "../course/types";
import type { ProofClaim, ProofStage, RubricItem } from "./types";
import { countMoves, type PNode } from "./tree";
import { counterSetup, forEveryWorld, gradeCounter, type CounterEx, type CounterSetup } from "./counter";
import { claimOfWritten, MAX_MODEL, modelParagraphs, writtenSetup, type WrittenEx } from "./written";
import { claimOf, earlier, setUp, setupOf, type ProofFamily } from "./setup";

const quoted = (xs: Iterable<string>): string => [...xs].map((x) => `\`${x}\``).join(", ");
const isText = (x: unknown): x is string => typeof x === "string" && x.trim() !== "";

/** Everything wrong with an exercise, one sentence each. Empty for one that is well made, and for the other kinds of exercise. Never throws. */
export function exerciseProblems(ex: Exercise): string[] {
  if (ex.kind !== "proof" && ex.kind !== "counterexample" && ex.kind !== "written") return [];
  const out: string[] = [];
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(ex.id)) out.push(`The id \`${ex.id}\` may only have letters, digits, dots and dashes.`);
  if (!isText(ex.title)) out.push("The title is blank.");
  try {
    out.push(...(ex.kind === "proof" ? familyProblems(ex) : ex.kind === "written" ? writtenProblems(ex) : counterProblems(ex)));
  } catch (e) {
    out.push(`It cannot be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  return [...new Set(out)];
}

function hintProblems(hints: readonly string[] | undefined, where: string): string[] {
  if (!Array.isArray(hints)) return [`${where} has no hints.`];
  if (hints.length !== 3) return [`${where} has ${hints.length} ${hints.length === 1 ? "hint" : "hints"} and needs three.`];
  return hints.flatMap((h, i) => (isText(h) ? [] : [`${where}: hint ${i + 1} is blank.`]));
}

// ---- proofs

/** The names of arguments a move takes, or null when there is no such move. */
function argNames(move: string): ReadonlySet<string> | null {
  const m = move === SIMILAR ? SIMILAR_MOVE : MOVES.get(move);
  return m ? new Set([...m.fields.map((f) => f.name), ...("pins" in m && m.pins ? ["names"] : [])]) : null;
}
/** The checker reads past an argument it does not know, so a misspelt one would silently do nothing. */
function argProblems(n: ProofNode | null | undefined, where: string, at: number[] = []): string[] {
  if (!n) return [];
  const place = `${where}, at ${at.length ? at.map((i) => i + 1).join(".") : "the first step"}`;
  const known = argNames(n.move);
  const own = !known
    ? [`${place}: there is no move called \`${n.move}\`.`]
    : Object.keys(n.args ?? {}).flatMap((k) => (known.has(k) ? [] : [`${place}: the move \`${n.move}\` has no argument \`${k}\`. ${known.size ? `It takes ${quoted(known)}.` : "It takes none."}`]));
  return [...own, ...(n.sub ?? []).flatMap((x, i) => argProblems(x, where, [...at, i]))];
}

function claimProblems(claim: ProofClaim, theory: Theory, where: string): string[] {
  return [
    ...argProblems(claim.solution, `${where}'s proof`),
    // What is cited is taken on trust, so at least it must not be false.
    ...(claim.lemmas ?? []).flatMap((l) => {
      const f = parseStatement(theory, l.statement);
      if (!f.ok) return [`${where}: the earlier result \`${l.name}\` does not read: ${f.message}`];
      const against = caseAgainst(theory, f.value);
      return against.case ? [`${where}: the earlier result \`${l.name}\` is false. ${against.case}`] : [];
    }),
  ];
}

function familyProblems(ex: ProofFamily): string[] {
  const out: string[] = [];
  const theory = theoryOf(ex.theory);
  if (!theory) return [`There is no theory called \`${ex.theory}\`.`];
  if (!isText(ex.prompt)) out.push("The prompt is blank.");
  const strange = (ex.moves ?? []).filter((m) => m !== SIMILAR && !MOVES.has(m));
  if (strange.length) out.push(`There is no move called ${quoted(strange)}.`);
  if (ex.deadEnd !== undefined) {
    const main = typeof ex.deadEnd === "string" ? { move: ex.deadEnd, refusals: ["not-by-arithmetic"], then: "-" } : ex.deadEnd;
    for (const { move, refusals, then } of [main, ...("also" in main ? (main.also ?? []) : [])]) {
      if (!MOVES.has(move) || (ex.moves && !ex.moves.includes(move))) out.push(`\`deadEnd\` is ${quoted([move])}, which is not one of its moves.`);
      if (!Array.isArray(refusals) || !refusals.length || !isText(then)) out.push("`deadEnd` must name the refusals that are free, and say how to begin instead.");
      if ([ex.solution, ...(ex.stages ?? []).map((s) => s.claim?.solution)].some((x) => x?.move === move)) out.push("The solution begins with the move that `deadEnd` says leads nowhere.");
    }
  }
  if (!Array.isArray(ex.stages) || !ex.stages.length) return [...out, "It has no stages."];
  out.push(...claimProblems(ex, theory, "The claim"));
  // Every stage may have a claim of its own, and the exercise's may then be used by none.
  const own = setUp(ex, ex);
  if (typeof own === "string") out.push(`The claim: ${own}`);
  if (ex.stages[0]!.extra || ex.stages.some((s, i) => s.extra && ex.stages[i + 1] && !ex.stages[i + 1]!.extra)) out.push("Only the last stages can be `extra`, and not all of them.");
  ex.stages.forEach((stage: ProofStage, i) => {
    const where = `Stage ${i + 1}`;
    const { blanks, notes, hints } = stage;
    if (stage.claim) out.push(...claimProblems(stage.claim, theory, where));
    const s = setUp(ex, claimOf(ex, i));
    if (typeof s === "string") {
      if (stage.claim) out.push(`${where}: ${s}`);
    } else {
      if (blanks !== "all" && (!Number.isInteger(blanks) || blanks < 0 || blanks > s.size)) out.push(`${where}: \`blanks\` is ${String(blanks)}, and has to be "all" or a whole number from 0 to ${s.size}, the number of steps${ex.autoClose === false ? "" : " the page does not make by itself"}.`);
      else if (stage.open) {
        const cut = stage.open.map((path) => path.reduce<PNode | null>((n, k) => n?.sub[k] ?? null, s.solution));
        const missing = cut.reduce((n, x) => n + countMoves(x), 0);
        const inside = stage.open.some((a, j) => stage.open!.some((b, k) => j !== k && a.every((x, m) => b[m] === x)));
        if (!stage.open.length || cut.includes(null)) out.push(`${where}: \`open\` names a case that the solution does not have.`);
        else if (inside) out.push(`${where}: \`open\` names a case inside another one that is open.`);
        else if (stage.open.some((x) => !x.length)) out.push(`${where}: \`open\` names the whole proof. Use \`blanks: "all"\` for that.`);
        else if (blanks !== missing) out.push(`${where}: \`blanks\` has to be ${missing}, the number of steps in the cases that \`open\` names.`);
        if (typeof setupOf(ex, i) === "string") out.push(`${where}: ${setupOf(ex, i) as string}`);
      } else {
        const start = setupOf(ex, i);
        if (typeof start === "string") out.push(`${where}: ${start}`);
      }
      if (notes) {
        if (blanks !== 0) out.push(`${where} has notes, which only a worked stage (\`blanks: 0\`) shows.`);
        if (notes.length !== s.size) out.push(`${where} has ${notes.length} ${notes.length === 1 ? "note" : "notes"} for ${s.size} steps. There has to be one for each, in reading order, without the steps the page makes by itself.`);
        notes.forEach((x: string, k: number) => isText(x) || out.push(`${where}: note ${k + 1} is blank.`));
      }
    }
    if (hints) {
      if (blanks === 0) out.push(`${where} is a worked stage and has hints, which it never shows.`);
      out.push(...hintProblems(hints, where));
    }
  });
  return out;
}

// ---- a proof in the student's own words

function writtenProblems(ex: WrittenEx): string[] {
  const out = hintProblems(ex.hints, "The exercise");
  const theory = theoryOf(ex.theory);
  if (!isText(ex.prompt)) out.push("The prompt is blank.");
  const rubric: readonly RubricItem[] = Array.isArray(ex.rubric) ? ex.rubric : [];
  if (rubric.length < 3 || rubric.length > 6) out.push(`The rubric has ${rubric.length} items and needs three to six.`);
  rubric.forEach((r, i) => {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(r?.id ?? "")) out.push(`Rubric item ${i + 1}: the id has to be small letters, digits and dashes.`);
    if (!isText(r?.text)) out.push(`Rubric item ${i + 1} is blank.`);
    else if (/^[A-Z][a-z]/.test(r.text) || /\.$/.test(r.text.trim())) out.push(`Rubric item ${i + 1} has to finish "My proof ...": no capital at the start and no full stop.`);
  });
  if (new Set(rubric.map((r) => r?.id)).size !== rubric.length) out.push("Two rubric items have the same id.");
  if (ex.model !== undefined) {
    const parts = modelParagraphs(ex);
    if (!parts.length) out.push("The model is blank.");
    if (parts.join("").length > MAX_MODEL) out.push(`The model has ${parts.join("").length} characters, and may have ${MAX_MODEL}.`);
  }
  if (!theory) return [...out, `There is no theory called \`${ex.theory}\`.`];
  if (!!ex.claim === !!ex.proof) return [...out, "Give either `proof` or `claim`, and not both."];
  const stated = parseStatement(theory, ex.statement);
  if (!stated.ok) return [...out, `The statement does not read: ${stated.message}`];
  const claim = claimOfWritten(ex);
  const goal = parseStatement(theory, claim.goal);
  if (goal.ok && printStatement(theory, goal.value) !== printStatement(theory, stated.value)) out.push(`\`statement\` is not what \`claim\` proves, which is \`${claim.goal}\`.`);
  // The proof itself is checked in `writtenSetup`, which the page uses as well: no proof is ever shown that the checker has not accepted.
  const s = writtenSetup(ex);
  if (typeof s === "string") return [...out, `The claim: ${s}`];
  return [...out, ...claimProblems(claim, theory, "The claim")];
}

// ---- true or false

/** The search for a case against a statement: one that was found, in words, or whether it is certain that there is none. */
function caseAgainst(theory: Theory, f: Formula, world?: World): { case: string | null; settled: boolean } {
  if (world) {
    const r = findCounterexample(theory, f, world);
    if (r.found) return { case: `It fails when ${said(r.found.shown)}.`, settled: true };
    return { case: null, settled: r.all || world.truth(f) === true };
  }
  const used = usedIn(theory, f);
  if (!used.sorts && !used.relations && used.letters.length && used.letters.length <= MAX_LETTERS) {
    // Only letters: every way they can be true or false is looked at.
    let sure = true;
    for (let n = 0; n < 2 ** used.letters.length; n++) {
      const on = (i: number): boolean => Boolean((n >> i) & 1);
      const t = new World(theory, {}, new Map(used.letters.map((x, i) => [x, new Set(on(i) ? [""] : [])]))).truth(f);
      if (t === false) return { case: `It fails when ${said(Object.fromEntries(used.letters.map((x, i) => [x, String(on(i))])))}.`, settled: true };
      sure &&= t === true;
    }
    return { case: null, settled: sure };
  }
  if (used.abstract || used.letters.length || used.relations) {
    // What a relation or a kind of thing about which nothing is known may be is tried in small worlds. That proves nothing when all goes well.
    const r = findWorldAgainst(theory, { vars: [], givens: [], goal: f });
    return { case: r ? `It fails in a small world. ${r.message}` : null, settled: false };
  }
  const r = findCounterexample(theory, f);
  return r.found ? { case: `It fails when ${said(r.found.shown)}.`, settled: true } : { case: null, settled: r.all };
}
const MAX_LETTERS = 12;
const said = (values: Readonly<Record<string, string>>): string => Object.entries(values).map(([k, x]) => `\`${k}\` is \`${x}\``).join(" and ") || "it is worked out";

/** What a statement speaks about, as far as the search needs to know. */
function usedIn(theory: Theory, f: Formula): { letters: string[]; relations: boolean; abstract: boolean; sorts: boolean } {
  const letters = new Set<string>();
  const out = { relations: false, abstract: false, sorts: false };
  const sort = (s: string) => {
    out.sorts = true;
    const x = theory.sorts.get(s);
    const of = x?.setsOf ? theory.sorts.get(x.setsOf) : x;
    if (of && !of.constructors && !of.names && of.name !== "Nat") out.abstract = true;
  };
  const go = (g: Formula): void => {
    if (g.tag === "atom") {
      const p = theory.preds.get(g.pred);
      if (!p) return;
      p.args.forEach(sort);
      if (p.rules.length || p.decide || theory.defs.some((d) => d.about === g.pred)) return;
      if (p.args.length) out.relations = true;
      else letters.add(g.pred);
    } else if (g.tag === "eq") sort(g.sort);
    else if (g.tag === "all" || g.tag === "ex") {
      sort(g.sort);
      go(g.body);
    } else if (g.tag === "not") go(g.body);
    else if (g.tag !== "false") [g.left, g.right].forEach(go);
  };
  go(f);
  return { letters: [...letters].sort(), ...out };
}

function counterProblems(ex: CounterEx): string[] {
  const out = hintProblems(ex.hints, "The exercise");
  if (ex.prompt !== undefined && !isText(ex.prompt)) out.push("The prompt is blank. Leave it out to use the usual one.");
  if (typeof ex.truth !== "boolean") return [...out, "`truth` has to be true or false."];
  const s = counterSetup(ex);
  if (typeof s === "string") return [...out, s];
  return [...out, ...(ex.truth ? trueProblems(ex, s) : falseProblems(ex, s))];
}

function trueProblems(ex: CounterEx, s: CounterSetup): string[] {
  const out: string[] = [];
  if (ex.breaks) out.push("A true statement has no case that breaks it, so leave `breaks` out.");
  if (!isText(ex.why)) out.push("A true statement needs `why`: a sentence or two on why it is true.");
  // Where the student says what holds, "true" is a claim about every such world and not only one of this size.
  const every = s.asks.some((a) => a.fact);
  const against = caseAgainst(s.theory, every ? forEveryWorld(s) : s.statement, every ? undefined : s.world);
  if (against.case) return [...out, `The statement is said to be true, but it is false. ${against.case}`];
  if (ex.proof) return [...out, ...proofOf(ex.proof, printStatement(s.theory, forEveryWorld(s)), s.theory)];
  if (!against.settled) out.push("No case against the statement turned up, but the search cannot tell that there is none. Give a proof of it in `proof`.");
  return out;
}
function proofOf(proof: NonNullable<CounterEx["proof"]>, goal: string, theory: Theory): string[] {
  const lemmas = earlier(proof.lemmas);
  if (typeof lemmas === "string") return [`The proof: ${lemmas}`];
  const o = openProblem({ theory, goal, lemmas });
  if (!o.ok) return [`The proof: ${o.message}`];
  const r = checkProof(o.problem, proof.solution);
  return [
    ...claimProblems({ goal, ...proof }, theory, "The statement"),
    ...(r.status === "proved" ? [] : [`The proof of the statement is ${r.status}: ${r.problem?.message ?? ""}`]),
  ];
}

function falseProblems(ex: CounterEx, s: CounterSetup): string[] {
  const out: string[] = [];
  if (ex.why !== undefined) out.push("`why` is for a true statement. For a false one the case in `breaks` is the reason.");
  if (ex.proof) out.push("`proof` is for a true statement.");
  if (!ex.breaks) return [...out, "A false statement needs `breaks`: one case in which it is false."];
  const names = s.asks.map((a) => a.name);
  const strange = Object.keys(ex.breaks).filter((k) => !names.includes(k));
  const left = names.filter((n) => !isText(ex.breaks![n]));
  if (strange.length) out.push(`\`breaks\` names ${quoted(strange)}, which the student is not asked for. The statement asks for ${quoted(names)}.`);
  if (left.length) return [...out, `\`breaks\` does not say what ${quoted(left)} ${left.length === 1 ? "is" : "are"}.`];
  const g = gradeCounter(ex, { said: false, values: { ...ex.breaks } });
  if (!g.ok) out.push(`The case in \`breaks\` does not break the statement. ${g.message}`);
  return out;
}

/** For the contract tests of a course with proofs. */
export const logicValidator: Validator = { exercise: exerciseProblems };
