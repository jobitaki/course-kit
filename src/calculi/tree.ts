// The derivation a student is building: a tree of nodes, each with the
// statement as typed, the rule chosen, and one slot per premise of that rule.
// Everything here is a pure function of the tree; the core's derivation
// checker does all the judging. No React.
import type { Verdict } from "../core/derivation";
import type { AnyDeriv, JudgmentOps } from "./lang";
import { ruleOf } from "./lang";

export interface EditNode {
  /** The name of the rule chosen, or "" when none is chosen yet. */
  rule: string;
  /** The statement below the line, as typed. */
  text: string;
  /** One slot per premise of the rule chosen. */
  premises: EditNode[];
  /** Premises set aside when a rule with fewer premises was chosen, so that changing back loses nothing. */
  spare?: EditNode[];
  /** The parts that the exercise gives and the student cannot change. */
  given?: { rule?: boolean; text?: boolean };
}

/** Child indexes from the root; [] is the root. */
export type Path = readonly number[];
export const pathKey = (path: Path): string => path.join(".");
export const parsePathKey = (key: string): number[] | null => {
  if (key === "") return [];
  const parts = key.split(".").map(Number);
  return parts.every((n) => Number.isInteger(n) && n >= 0 && n < 64) && parts.length <= 64 ? parts : null;
};

export const blankNode = (): EditNode => ({ rule: "", text: "", premises: [] });

export function getNode(tree: EditNode, path: Path): EditNode | null {
  let n: EditNode | undefined = tree;
  for (const i of path) n = n?.premises[i];
  return n ?? null;
}

function updateNode(tree: EditNode, path: Path, f: (n: EditNode) => EditNode): EditNode {
  if (path.length === 0) return f(tree);
  const [i, ...rest] = path as [number, ...number[]];
  const child = tree.premises[i];
  if (!child) return tree;
  const next = updateNode(child, rest, f);
  if (next === child) return tree;
  const premises = tree.premises.slice();
  premises[i] = next;
  return { ...tree, premises };
}

/** Types into a node's statement. A given statement cannot be changed. */
export function setText(tree: EditNode, path: Path, text: string): EditNode {
  return updateNode(tree, path, (n) => (n.given?.text || n.text === text ? n : { ...n, text }));
}

/**
 * Chooses a node's rule and gives the node one slot per premise of that rule.
 * Slots already there are kept; ones that are no longer needed are set aside
 * and come back if a rule that needs them is chosen again.
 */
export function setRule(tree: EditNode, path: Path, rule: string, premiseCount: number): EditNode {
  return updateNode(tree, path, (n) => {
    if (n.given?.rule) return n;
    const all = [...n.premises, ...(n.spare ?? [])];
    const premises = all.slice(0, premiseCount);
    while (premises.length < premiseCount) premises.push(blankNode());
    const spare = all.slice(premiseCount).filter((p) => p.rule || p.text.trim() || p.premises.length);
    const next: EditNode = { ...n, rule, premises };
    if (spare.length) next.spare = spare;
    else delete next.spare;
    return next;
  });
}

export function countNodes(tree: EditNode): number {
  return 1 + tree.premises.reduce((n, p) => n + countNodes(p), 0);
}

/** Every node's path, the bottom line first, then its premises left to right, each followed by its own. */
export function allPaths(tree: { premises: readonly unknown[] }, path: number[] = []): number[][] {
  return [path, ...tree.premises.flatMap((p, i) => allPaths(p as { premises: readonly unknown[] }, [...path, i]))];
}

/** True when nothing is left for the student to fill in or change. */
export function fullyGiven(tree: EditNode): boolean {
  return !!tree.given?.rule && !!tree.given.text && tree.premises.every(fullyGiven);
}

// ---- Checking -----------------------------------------------------------------

export type TreeVerdict =
  | { ok: true; nodes: number }
  | {
      ok: false;
      /** The line whose rule the checker could not accept. */
      path: number[];
      rule: string;
      condition: string;
      message: string;
      /**
       * When the trouble is that a premise does not agree with the line it is a
       * premise of: that premise. It is where the student most likely has to
       * change something, so the page marks it and puts the cursor there.
       */
      slot?: number[];
    };

/** True when a check found nothing to judge yet: a blank, a rule not chosen, text that does not read. Such a check is not a wrong attempt. */
export const isPending = (v: TreeVerdict): boolean => !v.ok && (v.condition === "incomplete" || v.condition === "does-not-read" || v.condition === "too-large");

/** How a checked tree counts for the record of attempts. */
export const treeOutcome = (v: TreeVerdict): "right" | "wrong" | "pending" => (v.ok ? "right" : isPending(v) ? "pending" : "wrong");

/** The tree as the core's checker wants it: each statement parsed, or null where it is blank or does not read. */
export function toDeriv(tree: EditNode, j: JudgmentOps, errors?: Map<string, string>, path: number[] = []): AnyDeriv {
  const parsed = j.parse(tree.text);
  if (!parsed.ok && parsed.message) errors?.set(pathKey(path), parsed.message);
  return { rule: tree.rule, conclusion: parsed.ok ? parsed.value : null, premises: tree.premises.map((p, i) => toDeriv(p, j, errors, [...path, i])) };
}

/**
 * Runs the core's checker over the tree. The verdict is the checker's own,
 * with one addition: where the checker can only say "not filled in" about a
 * statement that was typed but does not read, the reader's message is given
 * instead, because it says what is wrong with the text.
 */
export function checkTree(tree: EditNode, j: JudgmentOps): TreeVerdict {
  const errors = new Map<string, string>();
  const v: Verdict = j.check(toDeriv(tree, j, errors));
  if (v.ok) return v;
  const typo = v.condition === "incomplete" ? errors.get(pathKey(v.path)) : undefined;
  const node = getNode(tree, v.path);
  // Without a rule the checker's own message ("no rule yet") is the one that helps; the text is looked at once a rule is chosen.
  if (typo && node?.rule) return { ...v, condition: "does-not-read", message: typo };
  const slot = premiseSlot(tree, v);
  return { ...v, message: stackWords(v.message, v.path, slot), ...(slot ? { slot } : {}) };
}

const ORDINALS = ["first", "second", "third", "fourth"];
/** The checker's conditions that say a premise and the line under it do not agree. */
const PREMISE_ABOUT_ITSELF = new Set(["premise-from", "premise-term", "premise-context", "premise-store-from", "premise-store-typing"]);
const PREMISE_DECIDES_LINE = new Set(["premise-to", "premise-store-to"]);

const editable = (n: EditNode | null): boolean => !!n && (!n.given?.text || !n.given.rule);

/**
 * The premise to point at when the checker says that a premise and its line
 * disagree. The checker always reports the line; but a premise that starts
 * from the wrong term is itself what has to change, and when the line is
 * given by the exercise, the premise is the only thing that can.
 */
function premiseSlot(tree: EditNode, v: Extract<Verdict, { ok: false }>): number[] | undefined {
  const about = PREMISE_ABOUT_ITSELF.has(v.condition);
  if (!about && !PREMISE_DECIDES_LINE.has(v.condition)) return undefined;
  const line = getNode(tree, v.path);
  if (!line || line.premises.length === 0) return undefined;
  const named = /^The (first|second|third|fourth) statement above the line/.exec(v.message);
  const i = named ? ORDINALS.indexOf(named[1]!) : 0;
  const slot = [...v.path, i];
  const premise = getNode(tree, slot);
  if (!premise || !editable(premise)) return undefined;
  // "The premise ends at X, so the line must end with X": the line is what is wrong, unless the line is given.
  if (!about && !line.given?.text) return undefined;
  return slot;
}

/**
 * The checker's message in the words of the page. The checker speaks of the
 * usual picture, with premises above a line; on the page a derivation is a
 * stack in which each line has its premises listed under it, so "above the
 * line" would point the wrong way. Lines are called what their labels say.
 */
export function stackWords(message: string, path: Path, slot?: Path): string {
  const line = nodeName(path);
  const up = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const premise = (i: number) => (slot && slot[slot.length - 1] === i ? nodeName(slot) : nodeName([...path, i]));
  return message
    .replace(/The (first|second|third|fourth) statement above the line/g, (_m, w: string) => up(premise(ORDINALS.indexOf(w))))
    .replace(/The (step|statement) above the line/g, () => up(premise(0)))
    .replace(/the (step|statement) above the line/g, () => premise(0))
    .replace(/, so below the line /g, `, so in ${line} `)
    .replace(/the right side below the line/g, `the right side of ${line}`)
    .replace(/as the step below it\b/g, `as ${line}`)
    .replace(/[Tt]he (step|statement) below the line/g, (m) => (m.startsWith("T") ? up(line) : line))
    .replace(/The term below the line is/g, "The term in this line is")
    .replace(/, going by the types above the line/g, ", going by the types in its premises")
    .replace(/has nothing above its line: it can be used with no conditions\. Remove the (step|statement)s? above it\./g, "has no premise: it can be used with no conditions. It should have nothing under it.")
    .replace(/ above its line \(its (premise|premises)\)/g, " as its $1")
    .replace(/it needs a step above its line/g, "it needs a premise");
}

// ---- Showing --------------------------------------------------------------------

const BLANK_TEXT = "____";

/** What a node is called in messages: "the bottom line", "premise 1", "premise 1 of premise 2". */
export function nodeName(path: Path): string {
  if (path.length === 0) return "the bottom line";
  return [...path]
    .reverse()
    .map((i) => `premise ${i + 1}`)
    .join(" of ");
}

/** The tree as plain text, one node per line, for the professor. Blanks show as `____`. */
export function printTree(tree: EditNode, depth = 0): string {
  const line = `${"  ".repeat(depth)}${tree.text.trim() || BLANK_TEXT}   by ${tree.rule || BLANK_TEXT}`;
  const above = tree.premises.map((p) => printTree(p, depth + 2));
  if (above.length === 0) return line;
  return [line, `${"  ".repeat(depth + 1)}${above.length === 1 ? "its premise:" : "its premises:"}`, ...above].join("\n");
}

export interface Picture {
  tex: string;
  /** The same content in words, for screen readers. */
  words: string;
}

/** The classic picture of the tree built so far: premises above a line, the rule's name beside it. */
export function treePicture(tree: EditNode, j: JudgmentOps): Picture {
  const hole = String.raw`\texttt{?}`;
  const draw = (n: EditNode): string => {
    const parsed = j.parse(n.text);
    const line = parsed.ok ? j.tex(parsed.value) : hole;
    if (!n.rule && n.premises.length === 0) return line;
    const label = String.raw`\;\;\scriptsize\textsf{${n.rule ? n.rule.replace(/[^A-Za-z0-9-]/g, "") : "?"}}`;
    const above = n.premises.map(draw).join(String.raw`\qquad `);
    return String.raw`\dfrac{${above}}{${line}}${label}`;
  };
  const say = (n: EditNode, path: number[]): string[] => [
    `${nodeName(path)}: ${n.text.trim() || "blank"}, by ${n.rule || "no rule yet"}`,
    ...n.premises.flatMap((p, i) => say(p, [...path, i])),
  ];
  return { tex: draw(tree), words: `The derivation so far. ${say(tree, []).join("; ")}.` };
}

// ---- Stored work ------------------------------------------------------------------

const MAX_DEPTH = 40;
const MAX_TEXT = 2000;

/** Reads a tree back from a draft. It crossed a page reload, so it is checked like any stored data. */
export function parseTree(data: unknown, depth = 0): EditNode | null {
  if (!data || typeof data !== "object" || depth > MAX_DEPTH) return null;
  const d = data as Record<string, unknown>;
  if (typeof d.rule !== "string" || typeof d.text !== "string" || !Array.isArray(d.premises)) return null;
  if (d.rule.length > 60 || d.text.length > MAX_TEXT || d.premises.length > 8) return null;
  const premises: EditNode[] = [];
  for (const p of d.premises) {
    const node = parseTree(p, depth + 1);
    if (!node) return null;
    premises.push(node);
  }
  const out: EditNode = { rule: d.rule, text: d.text, premises };
  if (Array.isArray(d.spare)) {
    const spare = d.spare.slice(0, 8).map((p) => parseTree(p, depth + 1));
    if (spare.every((p): p is EditNode => !!p) && spare.length) out.spare = spare;
  }
  if (d.given && typeof d.given === "object") {
    const g = d.given as Record<string, unknown>;
    out.given = { ...(g.rule === true ? { rule: true } : {}), ...(g.text === true ? { text: true } : {}) };
  }
  return out;
}

/**
 * Whether a tree read back from a draft still belongs to the stage it is
 * for: every given part of the stage is there, unchanged. A draft from an
 * older version of the exercise fails this and is dropped.
 */
export function fitsStage(work: EditNode, stage: EditNode): boolean {
  if (!!work.given?.rule !== !!stage.given?.rule || !!work.given?.text !== !!stage.given?.text) return false;
  if (stage.given?.rule && (work.rule !== stage.rule || work.premises.length !== stage.premises.length)) return false;
  if (stage.given?.text && work.text !== stage.text) return false;
  if (!stage.given?.rule) return work.premises.every((p) => noGivens(p));
  return stage.premises.every((p, i) => fitsStage(work.premises[i]!, p));
}
const noGivens = (n: EditNode): boolean => !n.given?.rule && !n.given?.text && n.premises.every(noGivens);

/** The premise count of a rule, 0 for a name that is not in the table. */
export const premisesOf = (j: JudgmentOps, rule: string): number => ruleOf(j.rules, rule)?.premises ?? 0;
