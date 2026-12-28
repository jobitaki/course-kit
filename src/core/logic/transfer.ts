// When a result proved in one theory may be used in another. "Any system"
// (`runs`) says nothing about its step relation, so what is proved there holds
// of every system whose runs are built by the same rules. This file is what
// makes that more than a convention: `openProblem` asks it about each earlier
// result that says it comes from elsewhere.
//
// Why it is sound. A proof in `from` shows a statement for every reading of
// what `from` leaves open (a kind of thing without constructors, a relation or
// a function about which it says nothing), as long as everything else means
// what `from` says. So take the things of `to`. Whatever the statement rests
// on is either open in `from`, and then any meaning will do, or it is given in
// `to` by the very same constructors, equations, rules and definitions, over
// things of which the same is true. A relation given by the same rules over
// the same relations is the same relation: it is what those rules derive, also
// if `to` has rules for steps that ask for runs. So the statement holds there.
import { exactEq, symbolsIn, type Formula, type Tm } from "./ast";
import { parseStatement } from "./parse";
import type { LogicRule, Theory } from "./theory";

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Whether two lists have the same members, in any order. */
const alike = (a: readonly unknown[], b: readonly unknown[]): boolean => same(a.map((x) => JSON.stringify(x)).sort(), b.map((x) => JSON.stringify(x)).sort());

/** A rule with its letters replaced by numbers, in the order in which they first occur: a rule says the same with other letters, as long as they stand for the same kinds of things. */
function plainly(r: LogicRule): unknown {
  const seen = new Map<string, string>();
  let simple = !r.binders.length;
  const letter = (x: string): string => {
    if (!seen.has(x)) seen.set(x, `${seen.size}`);
    return seen.get(x)!;
  };
  const term = (t: Tm): unknown => (t.tag === "var" ? letter(t.name) : [t.name, t.args.map(term)]);
  const walk = (f: Formula): unknown => {
    if (f.tag === "atom") return [f.pred, f.args.map(term)];
    if (f.tag === "eq") return ["=", f.sort, term(f.left), term(f.right)];
    if (f.tag === "not") return ["not", walk(f.body)];
    simple = false;
    return null;
  };
  const said = [r.conclusion, ...r.premises].map(walk);
  // With a letter of its own, or put together from more, it is compared as it is written.
  if (!simple) return [r.premises, r.conclusion, r.vars, r.binders];
  return [said, r.vars.map(([x, sort]) => [letter(x), sort]).sort()];
}

/** The kinds of things that a statement ranges over. */
function sortsIn(f: Formula, out = new Set<string>()): Set<string> {
  if (f.tag === "all" || f.tag === "ex") out.add(f.sort);
  if ("body" in f) sortsIn(f.body, out);
  else if (f.tag !== "eq" && "left" in f) [f.left, f.right].forEach((g) => sortsIn(g, out));
  return out;
}

/** Why a result of `from` may not be used in `to`, for its author, or null if it may. */
export function whyNotIn(from: Theory, to: Theory, text: string): string | null {
  const [a, b] = [parseStatement(from, text), parseStatement(to, text)];
  if (!a.ok) return `It cannot be read in "${from.title}": ${a.message}`;
  if (!b.ok) return `It comes from "${from.title}" and cannot be read here: ${b.message}`;
  const no = (what: string): string => `It comes from "${from.title}", and ${what} does not mean the same here.`;
  // The same signs may be written for other relations here, or group in another way.
  if (!exactEq(a.value, b.value)) return no("something that it says");
  // What is taken as true without proof was looked at for that theory only.
  for (const f of from.facts.values()) if (!same(to.facts.get(f.name)?.statement, f.statement)) return `It comes from "${from.title}", which takes ${f.name} for true, and that is not so here.`;

  const seen = new Set<string>();
  const todo: { kind: "sort" | "symbol"; name: string }[] = [];
  const sort = (name: string) => todo.push({ kind: "sort", name });
  const about = (...fs: Formula[]) =>
    fs.forEach((f) => {
      symbolsIn(f).forEach((name) => todo.push({ kind: "symbol", name }));
      sortsIn(f).forEach(sort);
    });
  const defs = (t: Theory, name: string) => t.defs.filter((d) => d.about === name).map((d) => [d.left, d.right]);
  about(a.value);
  for (let x = todo.pop(); x; x = todo.pop()) {
    const key = `${x.kind} ${x.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (x.kind === "sort") {
      const [s, t] = [from.sorts.get(x.name)!, to.sorts.get(x.name)];
      if (!t) return no(`\`${x.name}\``);
      // Of names there is no end, and a set is no more than what is in it. A kind of thing of which nothing is said may be any.
      if (!!s.names !== !!t.names && s.names) return no(`\`${x.name}\``);
      if (s.setsOf) {
        if (s.setsOf !== t.setsOf) return no(`\`${x.name}\``);
        sort(s.setsOf);
      }
      if (!s.constructors) continue;
      const shape = (c: { name: string; args: string[]; binds?: unknown }) => [c.name, c.args, c.binds ?? null];
      if (!t.constructors || !alike(s.constructors.map(shape), t.constructors.map(shape))) return no(`what a ${s.one} can be`);
      s.constructors.forEach((c) => c.args.forEach(sort));
      continue;
    }
    if (x.name.startsWith("=")) {
      sort(x.name.slice(1));
      if (!alike(defs(from, x.name), defs(to, x.name))) return no(`\`=\` between two things of the kind \`${x.name.slice(1)}\``);
      from.defs.filter((d) => d.about === x.name).forEach((d) => about(d.right));
      continue;
    }
    const f = from.fns.get(x.name);
    if (f) {
      const g = to.fns.get(x.name);
      if (!g || !same([f.args, f.result], [g.args, g.result])) return no(`\`${x.name}\``);
      [...f.args, f.result].forEach(sort);
      if (f.constructor_ ? !g.constructor_ : (f.equations.length || f.compute) && (f.compute !== g.compute || !same(f.equations, g.equations))) return no(`\`${x.name}\``);
      for (const e of f.equations) about({ tag: "eq", sort: f.result, left: e.left, right: e.right }, ...(e.when ?? []));
      continue;
    }
    const [p, q] = [from.preds.get(x.name)!, to.preds.get(x.name)];
    if (!q || !same(p.args, q.args)) return no(`\`${x.name}\``);
    p.args.forEach(sort);
    const said = defs(from, p.name);
    // Nothing is said about it: then it may be any relation.
    if (!p.rules.length && !said.length && !p.decide) continue;
    const rules = (t: Theory, names: string[]) => names.map((n) => t.rules.get(n)!).map(plainly);
    if (p.decide !== q.decide || !alike(said, defs(to, p.name)) || !alike(rules(from, p.rules), rules(to, q.rules))) return no(`\`${q.notation.kind === "infix" ? q.notation.symbols[0] : q.notation.kind === "phrase" ? q.notation.text : p.name}\``);
    from.defs.filter((d) => d.about === p.name).forEach((d) => about(d.right));
    for (const r of p.rules) about(from.rules.get(r)!.conclusion, ...from.rules.get(r)!.premises);
  }
  return null;
}
