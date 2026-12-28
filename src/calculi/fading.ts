// Fading: a derivation exercise starts fully worked and loses one more piece
// at each stage, until only the bottom line is given. The solution is never
// authored: it is the derivation the core itself builds for the stage's term.
// No React.
import type { DerivationStage } from "./types";
import type { Exercise, Hints } from "../course/types";
import { judgmentOps, ruleOf, type AnyDeriv, type JudgmentOps } from "./lang";
import { allPaths, getNode, nodeName, setRule, setText, type EditNode, type Path, type TreeVerdict } from "./tree";

export type DerivationExercise = Extract<Exercise, { kind: "derivation" }>;

/** The finished derivation as text: what every node of the tree should hold. */
export interface SolutionNode {
  rule: string;
  text: string;
  premises: SolutionNode[];
}

export function solutionOf(d: AnyDeriv, j: JudgmentOps): SolutionNode {
  return { rule: d.rule, text: j.print(d.conclusion), premises: d.premises.map((p) => solutionOf(p, j)) };
}

/** The core's own derivation for a stage, or null when the stage is not well made (a test rules that out). */
export function stageSolution(ex: Pick<DerivationExercise, "lang" | "judgment">, stage: DerivationStage): SolutionNode | null {
  const j = judgmentOps(ex.lang, ex.judgment);
  const d = j?.solve(stage.term, { store: stage.store, ctx: stage.ctx });
  return j && d ? solutionOf(d, j) : null;
}

/** One blank: a node's rule name or its statement. */
export interface Blank {
  path: number[];
  part: "rule" | "text";
}

/**
 * The fading levels of a solution, each a list of the parts that go blank at
 * that level. Level 1 is the rule name of the last node (the top of the
 * rightmost branch), level 2 that node's statement, and every level after
 * that one more whole node, working back towards the bottom line. The bottom
 * line's own statement is never blank: it is the question.
 */
export function fadeLevels(sol: SolutionNode): Blank[][] {
  const paths = allPaths(sol);
  const last = paths[paths.length - 1]!;
  const levels: Blank[][] = [[{ path: last, part: "rule" }]];
  if (paths.length === 1) return levels;
  levels.push([{ path: last, part: "text" }]);
  for (let i = paths.length - 2; i >= 0; i--) {
    const path = paths[i]!;
    levels.push(i === 0 ? [{ path, part: "rule" }] : [{ path, part: "rule" }, { path, part: "text" }]);
  }
  return levels;
}

export const maxBlanks = (sol: SolutionNode): number => fadeLevels(sol).length;

/** How many levels a stage leaves blank, as a number. */
export function blankCount(sol: SolutionNode, blanks: number | "all"): number {
  const max = maxBlanks(sol);
  return blanks === "all" ? max : Math.max(0, Math.min(max, Math.floor(blanks)));
}

/** The blanks of a stage, bottom line first, in the order a student meets them. */
export function blanksOf(sol: SolutionNode, blanks: number | "all"): Blank[] {
  const set = fadeLevels(sol).slice(0, blankCount(sol, blanks)).flat();
  const order = allPaths(sol).map((p) => p.join("."));
  const rank = (b: Blank) => order.indexOf(b.path.join(".")) * 2 + (b.part === "text" ? 0 : 1);
  return set.sort((a, b) => rank(a) - rank(b));
}

/**
 * The tree a stage starts from: the solution with the stage's blanks taken
 * out. A node whose rule is blank has no premise slots yet; they appear when
 * the student chooses a rule.
 */
export function stageTree(sol: SolutionNode, blanks: number | "all"): EditNode {
  const blank = new Set(blanksOf(sol, blanks).map((b) => `${b.path.join(".")}/${b.part}`));
  const build = (n: SolutionNode, path: number[]): EditNode => {
    const noRule = blank.has(`${path.join(".")}/rule`);
    const noText = blank.has(`${path.join(".")}/text`);
    const given = { ...(noRule ? {} : { rule: true }), ...(noText ? {} : { text: true }) };
    return {
      rule: noRule ? "" : n.rule,
      text: noText ? "" : n.text,
      premises: noRule ? [] : n.premises.map((p, i) => build(p, [...path, i])),
      ...(noRule && noText ? {} : { given }),
    };
  };
  return build(sol, []);
}

/** The solution written into a stage's tree with the editing operations a student uses. */
export function fillFromSolution(tree: EditNode, sol: SolutionNode, j: JudgmentOps): EditNode {
  let out = tree;
  for (const path of allPaths(sol)) {
    const want = getSolution(sol, path)!;
    const have = getNode(out, path);
    if (!have) continue;
    if (!have.given?.text) out = setText(out, path, want.text);
    if (!have.given?.rule) out = setRule(out, path, want.rule, ruleOf(j.rules, want.rule)?.premises ?? want.premises.length);
  }
  return out;
}

export function getSolution(sol: SolutionNode, path: Path): SolutionNode | null {
  let n: SolutionNode | undefined = sol;
  for (const i of path) n = n?.premises[i];
  return n ?? null;
}

export function printSolution(sol: SolutionNode, depth = 0): string {
  return [`${"  ".repeat(depth)}${sol.text}   by ${sol.rule}`, ...sol.premises.map((p) => printSolution(p, depth + 1))].join("\n");
}

// ---- Words ------------------------------------------------------------------------

/** A few words on what a stage asks for, for its label. */
export function stageLabel(sol: SolutionNode, blanks: number | "all"): string {
  const n = blankCount(sol, blanks);
  const max = maxBlanks(sol);
  if (n === 0) return "worked example to read";
  if (n === max) return "only the bottom line is given";
  if (n === 1) return "one rule name is missing";
  if (n === 2) return "one step is missing";
  return `${n - 1} steps are missing`;
}

/**
 * The sentence shown with each node of the worked stage, bottom line first.
 * The words fit the stack on the page, where a line's premises are listed
 * under it: a premise "is asked for by" a rule, never "above its line".
 */
export function workedNotes(sol: SolutionNode, j: JudgmentOps, authored?: readonly string[]): string[] {
  return allPaths(sol).map((path, i) => {
    if (authored?.[i]) return authored[i]!;
    const n = getSolution(sol, path)!;
    const rule = ruleOf(j.rules, n.rule);
    const count = rule?.premises ?? 0;
    const parent = path.length ? getSolution(sol, path.slice(0, -1)) : null;
    const lead =
      path.length === 0
        ? j.kind === "eval"
          ? "This is the step to justify."
          : "This is the statement to justify."
        : `This is ${parent && (ruleOf(j.rules, parent.rule)?.premises ?? 1) > 1 ? `premise ${path[path.length - 1]! + 1}` : "the premise"} that ${parent?.rule ?? "the rule"} asks for.`;
    const more =
      count === 0
        ? `${n.rule} has no premise, so this branch is finished.`
        : `${n.rule} has ${count === 1 ? "one premise" : `${count} premises`}, so there is more to justify.`;
    return `${lead} The rule that fits is ${n.rule}. ${rule?.summary ?? ""} ${more}`.replace(/\s+/g, " ").trim();
  });
}

/** Where a student is with a stage: the tree as it stands, and the last check when it still applies to that tree. */
export interface StageProgress {
  tree: EditNode;
  verdict?: TreeVerdict | null;
}

const parsedOf = (j: JudgmentOps, text: string): unknown => {
  const r = j.parse(text);
  return r.ok ? r.value : null;
};

/** Whether a blank holds what the solution holds there. */
function filled(b: Blank, sol: SolutionNode, tree: EditNode, j: JudgmentOps): boolean {
  const [want, have] = [getSolution(sol, b.path), getNode(tree, b.path)];
  if (!want || !have) return false;
  if (b.part === "rule") return have.rule === want.rule;
  const p = parsedOf(j, have.text);
  return p != null && j.print(p) === want.text;
}

/**
 * The blank the hints are about: the one the last check stopped at when there
 * is one, else the first blank, working up from the bottom line, that is
 * still open or does not hold what the solution holds. Null when every blank
 * is filled in as the solution has it.
 */
export function hintTarget(sol: SolutionNode, blanks: number | "all", j: JudgmentOps, at?: StageProgress): Blank | null {
  const all = blanksOf(sol, blanks);
  if (!at) return all[0] ?? null;
  const open = all.filter((b) => !filled(b, sol, at.tree, j));
  const v = at.verdict;
  if (v && !v.ok) {
    for (const where of [v.slot, v.path]) {
      const here = where && open.find((b) => b.path.join(".") === where.join("."));
      if (here) return here;
    }
  }
  return open[0] ?? null;
}

/**
 * The three hints of a stage, made from the known solution. They are about
 * one blank (see `hintTarget`), so they move on as the student fills blanks
 * in. The first says where to look. The second gives the idea: what the rule
 * that fits does, without its name when the name is all that is missing
 * there. The third is nearly the move: the rule's name, or how the missing
 * statement begins. Opening the third counts as a miss, as it does everywhere.
 */
export function stageHints(sol: SolutionNode, blanks: number | "all", j: JudgmentOps, at?: StageProgress): Hints {
  const all = blanksOf(sol, blanks);
  if (all.length === 0)
    return [
      "Read the derivation from the bottom line up, one line at a time.",
      "For each line, find the rule's name in the lesson and match the rule's shape against the line.",
      "The top of every branch is a rule with no premise.",
    ];
  const target = hintTarget(sol, blanks, j, at);
  if (!target)
    return [
      "Every blank now holds something. Read your derivation from the bottom line up.",
      "For each line, ask whether its rule has the shape of that line, and whether each premise is about the part that the rule works on.",
      "Nothing more can be said without checking. Press Check and read what the checker says.",
    ];
  const node = getSolution(sol, target.path)!;
  const where = nodeName(target.path);
  const Where = where.charAt(0).toUpperCase() + where.slice(1);
  const rule = ruleOf(j.rules, node.rule);
  const item = j.kind === "eval" ? "step" : "statement";
  const leadOf = (text: string): string => {
    const p = parsedOf(j, text);
    return p == null ? text : j.lead(p);
  };
  if (target.part === "rule") {
    // The line's own statement: shown when it is there to see (given, or typed as the solution has it).
    const textThere = !all.some((b) => b.part === "text" && b.path.join(".") === target.path.join(".")) || (!!at && filled({ path: target.path, part: "text" }, sol, at.tree, j));
    // Is the name all that this stage asks for?
    const nameOnly = all.length === 1;
    const count = rule?.premises ?? 0;
    const child = node.premises[0];
    const after =
      count === 0
        ? `${node.rule} has no premise, so once it is chosen this branch is finished.`
        : child
          ? `Once ${node.rule} is chosen it asks for ${count === 1 ? "a premise" : `${count} premises`}. The ${count === 1 ? "premise" : "first one"} begins \`${leadOf(child.text)}\`.`
          : "";
    const look = `Look at ${where}${textThere ? `: \`${node.text}\`` : ""}. Its rule is missing. ${j.kind === "eval" ? "Which part of the term on the left is different on the right, and what shape does the left term have?" : "What shape does the term have? Each shape of term has its own typing rule."}`;
    const idea = `The rule that fits ${where} does this: ${rule?.summary ?? ""} It has ${count === 0 ? "no premise" : count === 1 ? "one premise" : `${count} premises`}.`.replace(/\s+/g, " ");
    if (nameOnly) return [look, `${idea} Find the rule in the lesson that says this.`, `The rule for ${where} is ${node.rule}. Choose it from the list.`];
    // More than the name is missing here, so the name is not the whole answer: the second hint may give it.
    return [look, `${idea} That rule is ${node.rule}.`, `Choose ${node.rule} for ${where}. ${after}`.trim()];
  }
  const parentPath = target.path.slice(0, -1);
  const parent = getSolution(sol, parentPath)!;
  const parentRule = ruleOf(j.rules, parent.rule);
  const ruleBlank = all.some((b) => b.part === "rule" && b.path.join(".") === target.path.join("."));
  return [
    `Look at ${nodeName(parentPath)} and its rule, ${parent.rule}. ${Where} is empty: it is the premise that ${parent.rule} asks for.`,
    `${parent.rule}: ${parentRule?.summary ?? ""} So ${where} is a ${item} about one part of \`${parent.text}\`: the part that ${parent.rule} works on.`.replace(/\s+/g, " "),
    `${Where} begins \`${leadOf(node.text)}\`. Work out the rest${ruleBlank ? ", then choose its rule" : ""}.`,
  ];
}

export const hintsFor = (ex: DerivationExercise, stage: DerivationStage, sol: SolutionNode, at?: StageProgress): Hints => stage.hints ?? stageHints(sol, stage.blanks, judgmentOps(ex.lang, ex.judgment)!, at);
