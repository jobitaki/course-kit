// A checked or half-written proof as ordinary English.
//
// Every step has a sentence of its own (`Step.say`, `Step.lead`), which the
// builder shows beside that step. In a text the sentences stand one after
// another, so here they are fitted together: what is wanted is said when a
// case or a part opens, the last sentence of a line of argument names what it
// shows, and a proof without cases ends with what it has proved.
import { not, type Formula } from "./ast";
import type { Problem, ProofReport, Step } from "./check";
import type { ProofState } from "./state";
import { chain, englishStatement, ifParts, ifsInWords, listed, showStatement } from "./print";
import type { Theory } from "./theory";

export interface Paragraph {
  /** The place in the proof where this paragraph starts. */
  path: number[];
  /** How many cases it is inside of. */
  level: number;
  text: string;
  /** The states this paragraph leaves open, if any. */
  open: boolean;
  /** What of the text says which step, in order. The closing sentence of the whole proof belongs to none. */
  said: { path: number[]; text: string }[];
}

const capital = (text: string): string => text.replace(/^[a-z]/, (c) => c.toUpperCase());
const signs = (t: Theory, f: Formula): string => `\`${showStatement(t, f)}\``;
const MUST_SHOW = / ?We must show `[^`]*`\./;
const LOOK = "We look for a contradiction.";
/** The moves that only take up what the claim begins with, or fill in a thing: what is wanted then follows from what was wanted. */
const TAKES_UP = new Set(["take", "assume", "setup", "witness"]);
const ENTERS = new Set(["take", "assume", "setup"]);
/** Words that go on to the end of the sentence and can be read in one way only. */
const inOneBreath = (words: string): boolean => !words.includes("(1)") && !/[∀∃⇒]/.test(words);

/** A statement in words. "A, or there is … such that …" is clear at the end of a sentence, where a numbered list inside another is not. */
function inText(t: Theory, f: Formula): string {
  const words = englishStatement(t, f);
  if (f.tag !== "or" || !words.includes("(1)")) return words;
  const items = chain("or", f).map((x) => englishStatement(t, x));
  const last = items.pop()!;
  return /^there (is|are) /.test(last) && !last.includes("(1)") && items.every((x) => !/ or |(^| )(if|for|there|it is not true) /.test(x.replace(/`[^`]*`/g, ""))) ? `${items.join(", ")}, or ${last}` : words;
}

/** What a straight proof has proved: the claim after its for-alls and if-parts, as they were taken up. */
function conclusionOf(root: Step): Formula {
  let now = root;
  while (now.status === "done" && ENTERS.has(now.move) && now.sub.length === 1) {
    const next = now.sub[0]!;
    if (next.state.goal.tag === "false" && now.state.goal.tag !== "false") {
      // "Not A" was taken up by assuming A. A claim that says ⊥ itself ends in ⊥.
      const { rest } = front(now.state.goal);
      const last = next.state.givens.at(-1);
      return rest.tag === "not" && last ? not(last.statement) : next.state.goal;
    }
    now = next;
  }
  return now.state.goal;
}
function front(f: Formula): { rest: Formula } {
  while (f.tag === "all" || f.tag === "imp") f = f.tag === "all" ? f.body : f.right;
  return { rest: f };
}

/** The last sentence of a proof without cases. */
function closing(t: Theory, conclusion: Formula, by: string): string {
  if (conclusion.tag === "false") return "";
  const words = inText(t, conclusion);
  const what = inOneBreath(words) ? words : /\(1\)/.test(words) ? "the claim holds" : words;
  return `${by ? `By ${by}, ` : "So "}${what}, as claimed.`;
}

/** New facts that begin with a for-all, said in words where words are clear: "IH: for every term `t`, …". */
function factsInWords(t: Theory, now: Step, text: string): string {
  const old = new Set(now.state.givens);
  const fresh = new Map(now.sub.flatMap((s) => s.state.givens).filter((g) => !old.has(g)).map((g) => [g.name, g.statement]));
  return inWords(t, fresh, text);
}
function inWords(t: Theory, facts: ReadonlyMap<string, Formula>, text: string): string {
  let out = text;
  for (const [name, f] of facts) {
    if (f.tag !== "all") continue;
    const at = `${name}: ${signs(t, f)}`;
    const words = englishStatement(t, f);
    // The strong hypothesis has been said in words just before.
    if (!inOneBreath(words) || out.includes(`: ${at}`)) continue;
    // What comes after goes on in the same sentence: a comma or an "and" would be read as a part of the fact.
    out = out.replace(`${at}, `, () => `${name}: ${words}; `).replace(`${at} and `, () => `${name}: ${words}; and `).replace(at, () => `${name}: ${words}`);
  }
  return out;
}

/** How a line of argument ends. `stated`: what is wanted stands in the sentence just before. `just`: so does the fact that is named. */
function ending(t: Theory, now: Step, before: string, inCase: boolean): string {
  const goal = signs(t, now.state.goal);
  const stated = before.includes(goal);
  const say = now.say;
  const exact = /^This is exactly (.+)\.$/.exec(say);
  if (now.state.goal.tag === "false") {
    if (exact) return `That is the contradiction, by ${exact[1]}.`;
    if (/so this (case )?cannot happen/i.test(say)) return `${say.replace(/, so this (case )?cannot happen/, "").replace(/ So this cannot happen\./, "")} This is the contradiction we looked for.`;
    return say;
  }
  if (/so this (case )?cannot happen/i.test(say)) return inCase ? say : say.replace("so this case cannot happen", "so this cannot happen");
  if (exact) return before.endsWith(`${exact[1]!.split(" ").at(-1)}: ${goal}.`) ? "That is what we want." : `This is what ${exact[1]} says.`;
  if (stated) return say;
  const follows = /^This follows from (.+)\.$/.exec(say);
  if (follows) return `Then ${goal} follows from ${follows[1]}.`;
  if (say === "This is simple arithmetic.") return `Then ${goal} holds by simple arithmetic.`;
  if (say === "Both sides are the same.") return `Here ${goal} holds, because both sides are the same.`;
  return say;
}

/**
 * The proof in paragraphs. A new one starts at each case; the moves of one
 * case run on. A place that is still open says what remains to be shown.
 * `end` is false where the page may not tell yet that the proof is complete.
 */
export function proofParagraphs(p: Problem, r: ProofReport, end = true): Paragraph[] {
  const t = p.theory;
  const out: Paragraph[] = [];
  const add = (s: Step, level: number, cased: boolean) => {
    const para: Paragraph = { path: s.path, level, text: "", open: false, said: [] };
    out.push(para);
    const parts: string[] = [];
    let now = s;
    let alone = false;
    for (;;) {
      const mine: string[] = [];
      if (now.lead) {
        const lead = now.lead.replace(`We must show \`${showStatement(t, now.state.goal)}\`.`, (x) => (now.state.goal.tag === "false" ? LOOK : x));
        // One case that is the only one opens nothing: the text goes on.
        mine.push(alone ? lead.replace(/^Case (`[^`]*`|[^\s.]+)\. ?/, "").replace(now.state.goal.tag === "false" ? LOOK : MUST_SHOW, "").trim() : inWords(t, new Map(now.state.givens.map((g) => [g.name, g.statement])), lead));
      }
      const before = [...parts, ...mine].at(-1) ?? "";
      if (now.say && now.status === "done") {
        const say = now.sub.length === 0 && !now.like ? ending(t, now, before, cased) : now.move === "cases" ? sides(t, now) : TAKES_UP.has(now.move) ? now.say.replace(MUST_SHOW, "") : now.say;
        mine.push(factsInWords(t, now, say.trim()));
      } else if (now.say) mine.push(now.say);
      if (now.status !== "done") {
        para.open = true;
        mine.push(now.status === "wrong" ? `[This step does not work: ${now.problem!.message}]` : `[Still to show: ${englishStatement(t, now.state.goal)}.]`);
      }
      const said = mine.filter(Boolean).map(capital);
      if (said.length) para.said.push({ path: now.path, text: said.join(" ") });
      parts.push(...said);
      if (now.sub.length !== 1) break;
      alone = true;
      now = now.sub[0]!;
    }
    para.text = parts.join(" ");
    if (!para.text) out.pop();
    // After a claim is shown the proof goes on where it was; only the proof of the claim is a part by itself.
    const claim = now.move === "claim";
    const cases = !claim && now.sub.some((x) => !x.key?.startsWith("part "));
    now.sub.forEach((x, i) => add(x, claim && i === now.sub.length - 1 ? level : level + 1, cased || cases));
  };
  add(r.root, 0, false);
  if (end && r.status === "proved") {
    // Only where the proof as a whole split up, and not where a claim was shown on the way.
    let split = r.root;
    while (split.sub.length === 1 || (split.move === "claim" && split.sub.length)) split = split.sub.at(-1)!;
    if (split.sub.length) out.push({ path: [], level: 0, text: `Every ${split.sub.some((s) => s.key?.startsWith("part ")) ? "part is shown" : "case is covered"}, so the proof is complete.`, open: false, said: [] });
    else finish(t, r.root, split, out);
  }
  return out;
}

/** "By h, `x` is in `A` or `x` is in `B`, or both." */
function sides(t: Theory, now: Step): string {
  const by = /^By (.+) there are /.exec(now.say)?.[1];
  const g = now.state.givens.find((x) => by === x.name || by?.endsWith(` ${x.name}`));
  return by && g ? `By ${by}, ${inText(t, g.statement)}.` : now.say;
}

/** Gives a proof without cases its last sentence. It takes the place of the last step's own where that says no more. */
function finish(t: Theory, root: Step, last: Step, out: Paragraph[]): void {
  const conclusion = conclusionOf(root);
  const para = out.at(-1);
  if (!para) {
    // Nothing had to be done at all.
    out.push({ path: [], level: 0, text: capital(closing(t, conclusion, "")) || last.say, open: false, said: [{ path: last.path, text: last.say }] });
    return;
  }
  const own = para.said.at(-1);
  const same = showStatement(t, last.state.goal) === showStatement(t, conclusion);
  const exact = /^This is exactly (.+)\.$/.exec(last.say)?.[1];
  let end = closing(t, conclusion, "");
  const put = (text: string): void => {
    const lead = own!.text.slice(0, own!.text.length - lastOwn(own!.text).length);
    const next = `${lead}${text}`;
    para.text = para.text.slice(0, para.text.length - own!.text.length) + next;
    own!.text = next;
  };
  if (own && same && exact && end) {
    put(own.text.endsWith("That is what we want.") ? end : closing(t, conclusion, exact));
    return;
  }
  if (own && same && own.text.endsWith(", which is what we want.")) {
    const next = own.text.replace(/, which is what we want\.$/, ", as claimed.");
    para.text = para.text.slice(0, para.text.length - own.text.length) + next;
    own.text = next;
    return;
  }
  // A fact that cannot be: the claim holds because there is no such thing as it speaks about.
  if (last.state.goal.tag !== "false" && /cannot happen|is impossible/.test(own?.text ?? "")) end = "So there is nothing left to show, and the claim holds.";
  if (end) para.text += ` ${capital(end)}`;
}
const lastOwn = (text: string): string => /(?:That is what we want|This is what [^`]+ says)\.$/.exec(text)?.[0] ?? "";

/** The statement being proved, with what is given, as a sentence. */
export function claimInWords(p: Pick<Problem, "theory"> & { state: Pick<ProofState, "givens" | "goal"> }): string {
  const known: Formula[] = p.state.givens.map((g) => g.statement);
  let goal = p.state.goal;
  let any = "";
  // Under a for-all, if-parts that words cannot say after "if" leave the whole rest in signs. Then the things are named first.
  if (!known.length && goal.tag === "all" && /⇒/.test(englishStatement(p.theory, goal))) {
    const named: { sort: string; names: string[] }[] = [];
    let rest: Formula = goal;
    for (; rest.tag === "all"; rest = rest.body) {
      const last = named.at(-1);
      if (last?.sort === rest.sort) last.names.push(rest.v);
      else named.push({ sort: rest.sort, names: [rest.v] });
    }
    // The same letter twice would be two things with one name.
    const all = named.flatMap((x) => x.names);
    if (rest.tag === "imp" && new Set(all).size === all.length) {
      goal = rest;
      any = `Let ${listed(named.map(({ sort, names }) => `${listed(names.map((x) => `\`${x}\``))} be any ${(names.length === 1 ? p.theory.sorts.get(sort)?.one : p.theory.sorts.get(sort)?.many) ?? sort}`))}. `;
      known.push(...ifParts(goal).ifs);
      goal = ifParts(goal).rest;
    }
  }
  // If-parts that would not be clear after "if" are clear as numbered assumptions.
  const { ifs, rest } = ifParts(goal);
  if (ifs.length && !ifsInWords(p.theory, ifs)) {
    known.push(...ifs);
    goal = rest;
  }
  const said = known.map((f) => inText(p.theory, f));
  const then = inText(p.theory, goal);
  if (!said.length) return `${capital(then)}.`;
  const items = said.map((x, i) => `(${i + 1}) ${x}`);
  return `${any}Suppose that ${said.length === 1 ? said[0] : `${items.slice(0, -1).join("; ")}; and ${items.at(-1)}`}. Then ${then}.`;
}

/** The whole proof as one text: the claim, then the proof, cases indented. */
export function proofText(p: Problem, r: ProofReport): string {
  const body = proofParagraphs(p, r).map((x) => "  ".repeat(x.level) + x.text);
  return [`Claim. ${claimInWords(p)}`, `Proof. ${body[0]?.trimStart() ?? ""}`, ...body.slice(1)].join("\n");
}
