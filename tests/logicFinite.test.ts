// Each move once more, over a theory made to be awkward: functions in the
// conclusions of rules, conclusions about particular shapes, definitions,
// variables with primes. All its worlds are finite, and truth in them is worked
// out here by hand, without model.ts, so a mistake there cannot hide one in the
// moves.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { applyMove, createTheory, MOVES, movesThatFit, parseStatement, wellScoped, type Formula, type Problem, type ProofState } from "../src/core/logic/index.ts";
import { all, and, atom, eq, ex, falsum, freeVars, iff, imp, not, or, substAll, v, type Tm } from "../src/core/logic/ast.ts";
import { closed, randomArgs, randomFormula, randomTerm, Rng, show, type Shape, type Vars } from "../testing/support/logicGen";

const FIN = createTheory({
  id: "finite",
  title: "Finite",
  sorts: [
    { name: "Thing", one: "thing", many: "things" },
    { name: "Light", one: "light", many: "lights", constructors: [{ name: "r" }, { name: "g" }] },
    { name: "Pair", one: "pair", many: "pairs", constructors: [{ name: "one", args: ["Light"] }, { name: "two", args: ["Light", "Light"] }] },
  ],
  metavariables: { x: "Thing", y: "Thing", z: "Thing", a: "Light", b: "Light", c: "Light", p: "Pair" },
  functions: [
    { name: "flip", args: ["Light"], result: "Light", equations: ["flip(r) = g", "flip(g) = r"] },
    { name: "left", args: ["Pair"], result: "Light", equations: ["left(one(a)) = a", "left(two(a, b)) = a"] },
    { name: "swap", args: ["Pair"], result: "Pair", equations: ["swap(one(a)) = one(flip(a))", "swap(two(a, b)) = two(b, a)"] },
    { name: "size", args: ["Pair"], result: "Nat", equations: ["size(one(a)) = 1", "size(two(a, b)) = 2"] },
  ],
  predicates: [
    { name: "E", args: ["Thing", "Thing"] },
    { name: "H", args: ["Light"] },
    { name: "R", args: ["Thing", "Thing"] },
    { name: "S", args: ["Pair", "Light"] },
    { name: "U", args: ["Pair"] },
    { name: "M", args: ["Pair"] },
    { name: "D", args: ["Light", "Light"] },
    { name: "K", args: ["Pair"] },
  ],
  defs: [
    { name: "d", statement: "D(a, b)", means: "H(a) ⇒ ∃c : Light. c = b ∧ H(c)" },
    { name: "k1", statement: "K(one(a))", means: "¬H(a)" },
    { name: "k2", statement: "K(two(a, b))", means: "D(a, b)" },
  ],
  rules: [
    { name: "R0", conclusion: "R(x, x)" },
    { name: "R1", premises: ["E(x, x')", "R(x', z)"], conclusion: "R(x, z)" },
    { name: "S1", conclusion: "S(two(a, a), r)" },
    { name: "S2", premises: ["S(two(b, a), c)", "H(c)"], conclusion: "S(two(a, b), flip(c))" },
    { name: "S3", premises: ["S(p, a)", "left(p) = a"], conclusion: "S(one(a), left(p))" },
    { name: "S4", premises: ["U(one(g))"], conclusion: "S(two(r, g), g)" },
    { name: "U1", premises: ["S(p, g)"], conclusion: "U(swap(p))" },
    { name: "U2", premises: ["M(p)"], conclusion: "U(p)" },
    { name: "M1", conclusion: "M(two(r, b))" },
  ],
});

// ---- its worlds, by hand
const LIGHTS = ["r", "g"];
const PAIRS = ["one(r)", "one(g)", "two(r,r)", "two(r,g)", "two(g,r)", "two(g,g)"];
const DO: Record<string, (...args: string[]) => string> = {
  r: () => "r",
  g: () => "g",
  one: (a) => `one(${a})`,
  two: (a, b) => `two(${a},${b})`,
  flip: (a) => (a === "r" ? "g" : "r"),
  left: (p) => p![4]!,
  0: () => "0",
  "+1": (n) => String(Number(n) + 1),
  "+": (n, m) => String(Number(n) + Number(m)),
  "*": (n, m) => String(Number(n) * Number(m)),
  max: (n, m) => String(Math.max(Number(n), Number(m))),
  size: (p) => (p!.startsWith("one") ? "1" : "2"),
  swap: (p) => (p!.startsWith("one") ? `one(${DO.flip!(p![4]!)})` : `two(${p![6]},${p![4]})`),
};
interface Finite {
  things: Record<string, string[]>;
  holds: Record<string, (...args: string[]) => boolean>;
}
function finite(size: number, bits: number): Finite {
  const T = ["a", "b"].slice(0, size);
  let k = 0;
  const bit = () => ((bits >> k++) & 1) === 1;
  const E = new Set(T.flatMap((x) => T.map((y) => `${x} ${y}`)).filter(bit));
  const H = new Set(LIGHTS.filter(bit));
  const R = new Set(T.map((x) => `${x} ${x}`));
  const M = new Set(["two(r,r)", "two(r,g)"]);
  const S = new Set(["two(r,r) r", "two(g,g) r"]);
  const U = new Set(M);
  for (let before = -1; before !== R.size + S.size + U.size; ) {
    before = R.size + S.size + U.size;
    for (const x of T) for (const y of T) for (const z of T) if (E.has(`${x} ${y}`) && R.has(`${y} ${z}`)) R.add(`${x} ${z}`);
    for (const a of LIGHTS) for (const b of LIGHTS) for (const c of LIGHTS) if (S.has(`two(${b},${a}) ${c}`) && H.has(c)) S.add(`two(${a},${b}) ${DO.flip!(c)}`);
    for (const p of PAIRS) for (const a of LIGHTS) if (S.has(`${p} ${a}`) && DO.left!(p) === a) S.add(`one(${a}) ${a}`);
    if (U.has("one(g)")) S.add("two(r,g) g");
    for (const p of PAIRS) if (S.has(`${p} g`)) U.add(DO.swap!(p));
  }
  const D = (a: string, b: string) => !H.has(a) || H.has(b);
  const has = (s: Set<string>) => (...args: string[]) => s.has(args.join(" "));
  return { things: { Thing: T, Light: LIGHTS, Pair: PAIRS, Nat: ["0"] }, holds: { E: has(E), H: has(H), R: has(R), S: has(S), U: has(U), M: has(M), "<": (a, b) => Number(a) < Number(b), "≤": (a, b) => Number(a) <= Number(b), D, K: (p) => (p!.startsWith("one") ? !H.has(p![4]!) : D(p![4]!, p![6]!)) } };
}
const WORLDS = [...Array.from({ length: 8 }, (_, b) => finite(1, b)), ...Array.from({ length: 32 }, (_, b) => finite(2, b * 2 + (b % 2)))];

type Env = Record<string, string>;
const thing = (t: Tm, env: Env): string => (t.tag === "fn" ? DO[t.name]!(...t.args.map((a) => thing(a, env))) : (env[t.name] ?? expect.fail(`no value for ${t.name}`)));
/** Random statements have many for-alls about nothing; going through those would take most of the time. */
const spoken = new WeakMap<Formula, ReadonlySet<string>>();
const speaksOf = (f: Formula, x: string): boolean => {
  if (!spoken.has(f)) spoken.set(f, freeVars(f));
  return spoken.get(f)!.has(x);
};
function holds(w: Finite, f: Formula, env: Env = {}): boolean {
  switch (f.tag) {
    case "atom":
      return w.holds[f.pred]!(...f.args.map((t) => thing(t, env)));
    case "eq":
      return thing(f.left, env) === thing(f.right, env);
    case "false":
      return false;
    case "not":
      return !holds(w, f.body, env);
    case "and":
      return holds(w, f.left, env) && holds(w, f.right, env);
    case "or":
      return holds(w, f.left, env) || holds(w, f.right, env);
    case "imp":
      return !holds(w, f.left, env) || holds(w, f.right, env);
    case "iff":
      return holds(w, f.left, env) === holds(w, f.right, env);
    case "all":
      if (!speaksOf(f.body, f.v)) return holds(w, f.body, env);
      return w.things[f.sort]!.every((x) => holds(w, f.body, { ...env, [f.v]: x }));
    case "ex":
      if (!speaksOf(f.body, f.v)) return holds(w, f.body, env);
      return w.things[f.sort]!.some((x) => holds(w, f.body, { ...env, [f.v]: x }));
  }
}

const read = (text: string): Formula => {
  const r = parseStatement(FIN, text);
  if (!r.ok) throw new Error(`${text}: ${r.message}`);
  return r.value;
};
const LEMMAS = new Map(
  Object.entries({
    l1: "∀x, y : Thing. E(x, y) ⇒ R(x, y)",
    l2: "∀a : Light. S(one(r), a) ⇒ a = r",
    l3: "∀p : Pair. ¬(M(p) ∧ ∃a : Light. p = one(a))",
    l4: "∀a, b : Light. two(a, b) = swap(two(b, a))",
    l5: "∀a, b : Light. a = b ⇒ S(two(a, b), r)",
  }).map(([name, text]) => [name, { name, statement: read(text), summary: "" }]),
);
const SHAPE: Shape = { theory: FIN, sorts: ["Thing", "Light", "Pair"], preds: ["E", "H", "R", "S", "U", "M", "D", "K", "R", "S", "U"], equalities: ["Thing", "Light", "Pair"] };
const POOL: Vars = ([["x'", "Thing"], ["y", "Thing"], ["z", "Light"], ["w", "Pair"], ["p", "Pair"], ["p'", "Pair"], ["a", "Light"], ["c", "Light"]] as const).map(([name, sort]) => ({ name, sort }));
const TRIED = [...MOVES.keys()].filter((m) => !["arith", "claim", "either"].includes(m));
/** These need the right arguments, so they get more tries. */
const HARD = ["derivation", "equal", "rewrite", "rule", "witness", "enough", "contradiction", "use", "apart", "inversion", "exact", "strong"];
/** These end a place because of what is given, so that a state where they work is true already. What they must not do is work on others. */
const ENDS = ["contradiction", "distinct", "exact", "equal"];

/** A state in which `move` has something to do. */
function stateFor(r: Rng, move: string): ProofState {
  const vars: Vars = [{ name: "x", sort: "Thing" }, ...r.shuffle(POOL).slice(0, 1 + r.int(4))];
  const F = (depth: number) => randomFormula(r, SHAPE, vars, depth);
  const T = (sort: string) => randomTerm(r, FIN, sort, vars, 2);
  const fact = () => {
    const p = FIN.preds.get(r.pick(["R", "S", "U", "M", "S", "U", "K"]))!;
    return atom(p.name, ...p.args.map(T));
  };
  const same = () => ((sort) => eq(sort, T(sort), T(sort)))(r.pick(["Light", "Pair", "Pair", "Thing"]));
  const built = (sort: string) => ((c) => ({ tag: "fn" as const, name: c.name, args: c.args.map(T) }))(r.pick(FIN.sorts.get(sort)!.constructors!));
  const bind = (f: Formula) => ((x) => (r.chance(0.5) ? all : ex)(x.name, x.sort, f))(r.pick(vars));
  const some = (): Formula => {
    const k = r.int(9);
    if (k < 2) return fact();
    if (k === 2) return same();
    if (k === 3) return bind(fact());
    if (k === 4) return imp(fact(), bind(F(1)));
    if (k === 5) return bind(imp(fact(), F(1)));
    if (k === 6) return bind(bind(imp(r.chance(0.5) ? same() : F(0), fact())));
    if (k === 7) return not(fact());
    return F(2);
  };
  const givens = Array.from({ length: 1 + r.int(3) }, some);
  let goal = r.chance(0.3) ? or(bind(fact()), some()) : some();
  if (move === "rule" && r.chance(0.8)) {
    goal = fact();
    while (r.chance(0.6)) goal = ((x) => ex(x.name, x.sort, goal))(r.pick(vars));
    if (r.chance(0.5)) goal = r.chance(0.5) ? or(goal, F(1)) : or(F(1), goal);
  }
  if (move === "enough" && r.chance(0.6)) {
    let f = givens[0]!;
    while (f.tag === "all" || f.tag === "imp" || f.tag === "not" || f.tag === "iff") f = f.tag === "all" ? substAll(new Map([[f.v, T(f.sort)]]), f.body) : f.tag === "not" ? falsum : f.right;
    goal = f;
  }
  // These need two givens, or a given and the goal, that go together.
  if (move === "contradiction") givens.push(...((f) => [f, r.chance(0.8) ? not(f) : not(F(1))])(some()));
  if (move === "take" || move === "setup") goal = ((x) => all(x.name, x.sort, some()))(r.pick(vars));
  if (move === "assume" || move === "setup") goal = r.chance(0.7) ? imp(some(), goal) : not(some());
  if (move === "choose") goal = or(some(), goal);
  if (move === "witness") goal = ((x) => ex(x.name, x.sort, some()))(r.pick(vars));
  if (move === "apart") givens.push(r.chance(0.5) ? and(some(), some()) : ((x) => ex(x.name, x.sort, some()))(r.pick(vars)));
  if (move === "rewrite") givens.push(((sort) => eq(sort, v(r.pick(vars.filter((x) => x.sort === sort)).name), T(sort)))(r.pick(vars).sort));
  if (move === "equal") {
    const [x, by] = [r.pick(vars), T("Pair")];
    givens.push(eq(x.sort, v(x.name), T(x.sort)), eq("Pair", by, T("Pair")));
    goal = r.chance(0.5) ? eq(x.sort, T(x.sort), T(x.sort)) : fact();
  }
  if (move === "derivation" && r.chance(0.7)) {
    const [x, y] = r.chance(0.5) ? [vars.find((a) => a.sort === "Pair"), vars.find((a) => a.sort === "Light")] : [vars[0], vars.find((a) => a.sort === "Thing" && a.name !== "x")];
    if (x && y) {
      const about = atom(x.sort === "Pair" ? "S" : "R", v(x.name), v(y.name));
      return r.chance(0.5) ? { vars, givens: [{ name: "h1", statement: about, from: "given" }], goal } : { vars: [], givens: [], goal: vars.reduceRight((f, a) => all(a.name, a.sort, f), imp(about, goal)) };
    }
  }
  if (move === "split") goal = r.chance(0.5) ? and(goal, some()) : iff(goal, some());
  if (move === "cases") givens.push(or(some(), some()));
  if (move === "exact") goal = r.chance(0.8) ? r.pick(givens) : goal;
  if (move === "distinct") givens.push(((sort) => eq(sort, built(sort), r.chance(0.8) ? built(sort) : T(sort)))(r.pick(["Pair", "Pair", "Light"])));
  if (move === "injective") givens.push(((name) => ((side) => eq("Pair", side(), side()))(() => ({ tag: "fn" as const, name, args: FIN.fns.get(name)!.args.map(T) })))(r.pick(["one", "two", "two"])));
  if (move === "some") return { vars: vars.filter((x) => x.sort !== "Thing"), givens: [{ name: "h1", statement: all("y", "Thing", bindNo(r)), from: "given" }], goal: ex("x", "Thing", r.chance(0.5) ? bindNo(r) : not(bindNo(r))) };
  return { vars, givens: givens.map((statement, i) => ({ name: `h${i + 1}`, statement, from: "given" })), goal };
}
/** A statement about a thing called y or x only. */
const bindNo = (r: Rng): Formula => ex("x", "Thing", all("y", "Thing", atom(r.pick(["E", "R"]), v("x"), v("y"))));

describe("moves over a finite theory, judged without model.ts", () => {
  const used = new Map<string, number>();
  const told = new Map<string, number>();
  it("the lemmas are true, and the worlds differ", () => {
    for (const l of LEMMAS.values()) for (const w of WORLDS) expect(holds(w, l.statement), l.name).toBe(true);
    const facts = ["S(two(r, g), g)", "S(two(g, r), g)", "U(one(r))", "U(two(g, r))", "S(one(r), r)", "K(one(r))"].map(read);
    expect(new Set(WORLDS.map((w) => facts.map((f) => holds(w, f)).join())).size).toBeGreaterThan(1);
  });

  it("if all that a move leaves is true in a world, so is what it started from", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 30 }), (seed) => {
        const r = new Rng(seed);
        const move = r.pick(r.chance(0.4) ? HARD : TRIED);
        const state = stateFor(r, move);
        const p: Problem = { theory: FIN, state, lemmas: LEMMAS, moves: null, autoClose: true };
        const claim = closed(state);
        let false_: Finite[] | null = null;
        const fits = movesThatFit(p, state).some((m) => m.id === move);
        for (let i = 0, worked = 0; i < 25 && worked < 3; i++) {
          const args = randomArgs(r, p, state, move);
          const pairs = state.vars.filter((x) => x.sort === "Pair").map((x) => x.name);
          if (move === "strong" && pairs.length && r.chance(0.5)) Object.assign(args, ((x) => ({ on: x, measure: `size(${x})${r.chance(0.3) ? ` + size(${r.pick(pairs)})` : ""}` }))(r.pick(pairs)));
          const a = applyMove(p, state, move, args);
          if ("condition" in a) {
            expect(a.condition, `${move} ${JSON.stringify(args)} on ${show(FIN, state)}`).not.toBe("internal-error");
            continue;
          }
          worked++;
          used.set(move, (used.get(move) ?? 0) + 1);
          // `use` is offered for the givens only, because `cite` is there for the rest; induction only where a part is of the same kind.
          if (move !== "use" && move !== "induction") expect(fits, `${move} works but is not offered: ${JSON.stringify(args)} on ${show(FIN, state)}`).toBe(true);
          for (const g of a.subgoals) expect(wellScoped(g.state), `${move} ${JSON.stringify(args)} on ${show(FIN, state)}`).toBe(true);
          false_ ??= r.shuffle(WORLDS).slice(0, 14).filter((w) => !holds(w, claim));
          if (!false_.length) break;
          told.set(move, (told.get(move) ?? 0) + 1);
          const rest = a.subgoals.map((g) => closed(g.state));
          if (false_.some((w) => rest.every((f) => holds(w, f)))) expect.fail(`${move} ${JSON.stringify(args)} is unsound.\nFrom: ${show(FIN, state)}\nLeaves: ${a.subgoals.map((g) => show(FIN, g.state)).join("\n        ")}`);
        }
      }),
      { numRuns: 5000 },
    );
  });

  it("every move was tried where it could have gone wrong", () => {
    for (const id of TRIED) {
      expect(used.get(id) ?? 0, id).toBeGreaterThan(20);
      if (!ENDS.includes(id)) expect(told.get(id) ?? 0, id).toBeGreaterThan(5);
    }
  });
});
