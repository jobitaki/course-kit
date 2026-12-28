// Better letters for a proof that is only going to be read.
//
// Where a proof brings in a new thing without a name for it, the checker gives
// it the letter that the statement uses, with a prime if that one is taken.
// Work that is saved depends on those names, so they stay. But in a printed
// proof two of them are hard to follow:
//  - "there is k with …. Take k + 1 for k": one letter for two things;
//  - the claim's `r` turns up as `w'`, and `r` then means another state.
// Here the letters are changed in the proof itself, and the checker goes
// through it again. If it does not accept every step, the old letters stay.
import { NAT, type Formula } from "./ast";
import { checkProof, node, type Problem, type ProofNode, type ProofReport, type Step } from "./check";
import { broughtIn } from "./moves";
import { showStatement } from "./print";

const NAME = /[\p{L}_][\p{L}\p{N}_]*'*/gu;
type Renaming = ReadonlyMap<string, string>;
const reletter = (text: string, to: Renaming): string => text.replace(NAME, (x) => to.get(x) ?? x);
/** The same change in everything a move was given. */
const inArgs = (x: unknown, to: Renaming): unknown => (typeof x === "string" ? reletter(x, to) : Array.isArray(x) ? x.map((y) => inArgs(y, to)) : x);
function inProof(n: ProofNode | null, to: Renaming): ProofNode | null {
  if (!n) return n;
  const args = n.args && Object.fromEntries(Object.entries(n.args).map(([k, v]) => [k, inArgs(v, to)]));
  return node(n.move, args, ...(n.sub ?? []).map((s) => inProof(s, to)));
}
const at = (n: ProofNode | null | undefined, path: readonly number[]): ProofNode | null => path.reduce<ProofNode | null>((x, i) => x?.sub?.[i] ?? null, n ?? null);
function put(n: ProofNode, path: readonly number[], next: ProofNode): ProofNode {
  if (!path.length) return next;
  const sub = [...(n.sub ?? [])];
  sub[path[0]!] = put(sub[path[0]!]!, path.slice(1), next);
  return { ...n, sub };
}

/** Every name that stands anywhere in the proof. */
function allNames(p: Problem, r: ProofReport, proof: ProofNode): Set<string> {
  const out = new Set<string>([...p.theory.fns.keys(), ...p.theory.preds.keys(), ...p.lemmas.keys()]);
  const read = (text: string) => (text.match(NAME) ?? []).forEach((x) => out.add(x));
  read(JSON.stringify(proof));
  for (const s of r.steps) {
    s.state.vars.forEach((x) => out.add(x.name));
    s.state.givens.forEach((g) => (out.add(g.name), read(showStatement(p.theory, g.statement))));
    read(showStatement(p.theory, s.state.goal));
  }
  return out;
}
function freshLetter(name: string, sort: string, taken: ReadonlySet<string>): string {
  const base = name.replace(/['\d]+$/, "");
  const tries = [...(sort === NAT ? ["j", "i", "l", "q"] : []), ...Array.from({ length: 50 }, (_, i) => `${base}${i + 1}`)];
  return tries.find((x) => !taken.has(x))!;
}

/** The names that the cases of a step bring in, as the move takes them, with some of them changed. */
function namesOf(s: Step, change: (name: string, i: number) => string): string[][] {
  return s.sub.map((c, i) => {
    const { vars, givens } = broughtIn(s.state, c.state);
    return [...vars.map((x) => change(x, i)), ...givens];
  });
}

/** "Take k + 1 for k": the step that brought the thing k in, to be called otherwise. */
function witnessClash(r: ProofReport, w: Step, terms: readonly string[]): { step: Step; name: string } | null {
  let f: Formula = w.state.goal;
  for (let i = 0; f.tag === "ex" && i < terms.length; i++, f = f.body) {
    const bound = f.v;
    if (!terms.some((t) => t.trim() !== bound && new Set<string>(t.match(NAME) ?? []).has(bound))) continue;
    // From the root down: the last step above that brought it in, if that was one that takes a fact apart.
    const above = r.steps.filter((s) => s.path.length < w.path.length && s.path.every((x, k) => w.path[k] === x));
    const step = above.reverse().find((s) => s.sub.some((c) => w.path.slice(0, c.path.length).join() === c.path.join() && broughtIn(s.state, c.state).vars.includes(bound)));
    if (step?.move === "apart") return { step, name: bound };
  }
  return null;
}

/** A rule's case of an induction, in which a thing of the claim has got a prime: that gets its letter back, and what the rule calls so a new one. */
function lostLetter(s: Step, i: number): { back: Map<string, string>; clash: string[] } | null {
  const lead = s.sub[i]?.lead ?? "";
  const claim = /^We use induction on how `(.+)` was derived/.exec(s.say)?.[1];
  const says = /The rule concludes `([^`]+)`/.exec(lead)?.[1];
  if (!claim || !says) return null;
  const a: string[] = claim.split(/\s+/);
  const b: string[] = says.split(/\s+/);
  if (a.length !== b.length) return null;
  const fresh = broughtIn(s.state, s.sub[i]!.state).vars;
  const back = new Map<string, string>();
  a.forEach((x, k) => {
    if (x !== b[k] && fresh.includes(b[k]!) && /'$/.test(b[k]!) && /^[\p{L}]\w*'*$/u.test(x)) back.set(b[k]!, x);
  });
  return back.size ? { back, clash: [...back.values()].filter((x) => fresh.includes(x)) } : null;
}

/** The report of the same proof, with letters that are easier to follow where that is possible. */
export function easierLetters(p: Problem, proof: ProofNode): ProofReport {
  let r = checkProof(p, proof);
  if (r.status !== "proved") return r;
  let tree = proof;
  const tried = new Set<string>();
  // Each round makes one change; a proof has few.
  for (let round = 0; round < 12; round++) {
    const next = change(p, r, tree, tried);
    if (!next) break;
    const seen = checkProof(p, next);
    if (seen.status === "proved" && seen.steps.length === r.steps.length && seen.steps.every((s, i) => s.move === r.steps[i]!.move)) [r, tree] = [seen, next];
  }
  return r;
}
function change(p: Problem, r: ProofReport, tree: ProofNode, tried: Set<string>): ProofNode | null {
  const sortAt = (s: Step, i: number, name: string) => s.sub[i]!.state.vars.find((x) => x.name === name)?.sort ?? "";
  for (const s of r.steps) {
    const n = at(tree, s.path);
    if (!n) continue;
    if (s.move === "derivation") {
      for (let i = 0; i < s.sub.length; i++) {
        const key = `${s.path.join(".")}/${i}`;
        const lost = tried.has(key) ? null : lostLetter(s, i);
        tried.add(key);
        if (!lost || !n.sub?.[i]) continue;
        const to = new Map(lost.back);
        const taken = allNames(p, r, tree);
        for (const c of lost.clash) {
          const other = freshLetter(c, sortAt(s, i, c), taken);
          taken.add(other);
          to.set(c, other);
        }
        const names = namesOf(s, (x, k) => (k === i ? (to.get(x) ?? x) : x));
        const sub = [...n.sub];
        sub[i] = inProof(sub[i]!, to);
        return put(tree, s.path, { ...n, args: { ...n.args, names }, sub });
      }
    }
    if (s.move === "witness") {
      const key = s.path.join(".");
      const clash = !tried.has(key) && witnessClash(r, s, [n.args?.terms ?? []].flat().map(String));
      tried.add(key);
      const from = clash && at(tree, clash.step.path);
      if (!clash || !from) continue;
      const other = freshLetter(clash.name, sortAt(clash.step, 0, clash.name), allNames(p, r, tree));
      // The names of a fact taken apart stand in the order of its parts, which is that of its sentence and not things first.
      const all = broughtIn(clash.step.state, clash.step.sub[0]!.state);
      const given = Array.isArray(from.args?.names) ? (from.args.names as unknown[]).map(String) : typeof from.args?.names === "string" ? from.args.names.split(/[\s,]+/) : [];
      const names = given.includes(clash.name) ? given.map((x) => (x === clash.name ? other : x)) : [...all.vars.map((x) => (x === clash.name ? other : x)), ...all.givens];
      const to = new Map([[clash.name, other]]);
      return put(tree, clash.step.path, { ...from, args: { ...from.args, names }, sub: (from.sub ?? []).map((x) => inProof(x, to)) });
    }
  }
  return null;
}
