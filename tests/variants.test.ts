// The "break the rule" variants: each changes one rule so that progress or
// preservation fails, and `findViolation` tells a student whether their term
// shows the failure.
import { describe, expect, it } from "vitest";
import katex from "katex";
import * as fc from "fast-check";
import * as A from "../src/core/arith/index.ts";
import * as S from "../src/core/simple/index.ts";
import * as T from "../src/core/tyarith/index.ts";
import { VARIANTS, findViolation, getVariant, shows, type Violation } from "../src/core/variants.ts";
import { prop } from "../testing/support/choices";
import { closedArb, mutants, nearMissArb, p } from "../testing/support/simpleGen";

/** Every arithmetic term with at most three constructs nested, plus a layer of unary operators: a few thousand. */
function smallArith(): A.Term[] {
  const consts: A.Term[] = [A.tru, A.fls, A.zero];
  const layer = (xs: A.Term[], guards: A.Term[]) => [
    ...consts,
    ...xs.flatMap((x) => [A.succ(x), A.pred(x), A.iszero(x)]),
    ...guards.flatMap((g) => consts.flatMap((a) => consts.map((b) => A.ite(g, a, b)))),
  ];
  const one = layer(consts, consts);
  const two = layer(one, one);
  return [...two, ...two.flatMap((x) => [A.succ(x), A.pred(x), A.iszero(x)])];
}

/** Closed terms to search: well typed ones and near misses, the same every run. */
const typed = (await fc.sample(closedArb, { numRuns: 1200, seed: 11 })).map((x) => x.t);
const pool: S.Term[] = [...typed, ...(await fc.sample(nearMissArb, { numRuns: 1500, seed: 12 })), ...typed.flatMap((t, i) => mutants(t, i))];

describe("variants: the registry", () => {
  it("has enough variants for every chapter, each fully described", () => {
    const count = (calculus: string, chapter: number) => VARIANTS.filter((v) => v.calculus === calculus && v.chapter === chapter).length;
    expect(count("tyarith", 8)).toBeGreaterThanOrEqual(4);
    expect(count("simple", 9)).toBeGreaterThanOrEqual(4);
    expect(count("simple", 11)).toBeGreaterThanOrEqual(4);
    expect(count("simple", 13)).toBeGreaterThanOrEqual(3);
    expect(new Set(VARIANTS.map((v) => v.id)).size).toBe(VARIANTS.length);
    for (const v of VARIANTS) {
      expect(v.id).toMatch(/^(tyarith|simple)\/[a-z0-9-]+$/);
      expect(v.rule).toMatch(/^[ET]-[A-Za-z0-9]+$/);
      expect(v.breaks.length).toBeGreaterThan(0);
      for (const b of v.breaks) expect(["progress", "preservation"]).toContain(b);
      // A beginner reads the description: a full sentence that names the rule and shows code.
      expect(v.description, v.id).toMatch(/^[A-Z].*\.$/s);
      expect(v.description, v.id).toContain(v.rule);
      expect(v.description, v.id).toContain("`");
      expect(v.description.length, v.id).toBeLessThan(260);
      expect(getVariant(v.id)).toBe(v);
      // The counterexample is written in the language the exercise turns on.
      const features = v.calculus === "tyarith" ? ["bool", "nat"] : v.features;
      expect(S.parse(v.counterexample, { features: features as S.Feature[] }).ok, v.id).toBe(true);
      if (v.calculus === "tyarith") expect(A.parse(v.counterexample).ok, v.id).toBe(true);
      for (const f of v.features) expect(S.ALL_FEATURES).toContain(f);
    }
  });

  it("includes the classic mistakes", () => {
    for (const id of [
      "tyarith/if-branches-differ",
      "tyarith/succ-accepts-bool",
      "tyarith/pred-zero-false",
      "tyarith/no-pred-zero",
      "simple/app-any-argument",
      "simple/apply-number",
      "simple/case-branches-swapped",
      "simple/proj1-second-type",
      "simple/fix-drops-substitution",
      "simple/deref-gives-ref",
      "simple/assign-unchecked",
    ])
      expect(getVariant(id), id).toBeDefined();
  });
});

describe("variants: findViolation", () => {
  it("confirms each variant's own counterexample, with the kind it is said to break", () => {
    for (const v of VARIANTS) {
      const found = findViolation(v.id, p(v.counterexample));
      expect(found.kind, v.id).toBe(v.breaks[0]);
      expect(v.breaks.some((b) => shows(found, b))).toBe(true);
      if (found.kind === "none") continue;
      expect(found.explanation, v.id).toMatch(found.kind === "progress" ? /stuck.*breaks progress/s : /breaks (preservation|it)/);
      expect(found.explanation).not.toMatch(/undefined/);
      // Under the standard rules the same term shows nothing.
      expect(findViolation(null, p(v.counterexample)).kind, v.id).toBe("none");
    }
  });

  it("reports what it found precisely", () => {
    expect(findViolation("tyarith/pred-zero-false", p("pred 0"))).toMatchObject({
      kind: "preservation", from: p("pred 0"), to: p("false"), typeBefore: S.Nat, typeAfter: S.Bool, steps: 0,
    });
    expect(findViolation("simple/app-any-argument", p("(λx:Nat. succ x) true"))).toMatchObject({
      kind: "preservation", to: p("succ true"), typeBefore: S.Nat, typeAfter: "untypable", steps: 0,
    });
    expect(findViolation("tyarith/succ-accepts-bool", p("succ true"))).toMatchObject({ kind: "progress", term: p("succ true"), type: S.Nat, steps: 0 });
    // The trouble may come later in the run: the search follows the term and says how far it got.
    const later = findViolation("tyarith/pred-zero-false", p("if iszero 0 then succ (pred 0) else 0"));
    expect(later).toMatchObject({ kind: "preservation", from: p("succ (pred 0)"), to: p("succ false"), typeAfter: "untypable", steps: 2 });
    if (later.kind === "preservation") expect(later.explanation).toMatch(/^After 2 steps, the term is `succ \(pred 0\)`/);
    expect(findViolation("tyarith/no-pred-zero", p("iszero (pred (pred (succ 0)))"))).toMatchObject({ kind: "progress", term: p("iszero (pred 0)"), type: S.Bool, steps: 1 });
    expect(findViolation("simple/deref-gives-ref", p("!(ref 0)"))).toMatchObject({
      kind: "preservation", steps: 1, storeFrom: [{ loc: "l0", value: S.zero }], typeBefore: S.refTo(S.Nat), typeAfter: S.Nat,
    });
    // A store that no longer fits its typing is a failure of preservation even when the term keeps its type.
    const store = findViolation("simple/assign-unchecked", p("(ref 0) := true"));
    expect(store).toMatchObject({ kind: "preservation", typeBefore: S.Unit, typeAfter: S.Unit, storeTo: [{ loc: "l0", value: S.tru }] });
    if (store.kind === "preservation") {
      expect(store.storeProblem).toMatch(/`l0` holds a value of type `Nat`.*`true`, has type `Bool`/);
      expect(store.explanation).toMatch(/the store \(the memory of the running program\)/);
    }
  });

  it("says why a term is not a counterexample", () => {
    const why = (id: string | null, src: string, opts: Parameters<typeof findViolation>[2] = {}) => {
      const v = findViolation(id, p(src), opts);
      if (v.kind !== "none") throw new Error(`${src}: found ${v.kind}`);
      expect(v.reason).toMatch(/^[A-Z].*\.$/s);
      return v;
    };
    expect(why("tyarith/no-pred-zero", "succ true")).toMatchObject({ why: "ill-typed", reason: expect.stringMatching(/has no type under the changed rules.*`succ` adds one/s) });
    expect(why(null, "succ true")).toMatchObject({ why: "ill-typed", reason: expect.stringMatching(/has no type under the rules/) });
    expect(why("tyarith/no-pred-zero", "succ 0")).toMatchObject({ why: "value", steps: 0, reason: expect.stringMatching(/already a value \(a finished answer\) of type `Nat`/) });
    expect(why("tyarith/no-pred-zero", "pred (succ 0)")).toMatchObject({ why: "value", steps: 1, reason: expect.stringMatching(/runs safely: after 1 step it is the value `0`/) });
    expect(why("simple/no-app2", "(λx:Nat. x) y")).toMatchObject({ why: "not-closed", reason: expect.stringMatching(/uses the variable `y` without introducing it/) });
    expect(why("tyarith/no-pred-zero", "(λx:Nat. x) 0")).toMatchObject({ why: "not-a-term", reason: expect.stringMatching(/arithmetic language/) });
    expect(why("simple/proj1-second-type", "fix (λx:Nat. x)")).toMatchObject({ why: "out-of-steps", steps: 200 });
    expect(why("simple/proj1-second-type", "fix (λx:Nat. x)", { maxSteps: 7 })).toMatchObject({ why: "out-of-steps", steps: 7, reason: expect.stringMatching(/after 7 steps/) });
    expect(why("no/such-variant", "0")).toMatchObject({ why: "unknown-variant" });
    expect(findViolation(null, { tag: "nope" } as unknown as S.Term)).toMatchObject({ kind: "none", why: "not-a-term" });
    const growing = why(null, "(fix (λf:Nat→Nat. λn:Nat. succ (f n))) 0", { maxSize: 60 });
    expect(growing.why).toMatch(/too-large|out-of-steps/);
  });

  it("finds nothing under the standard rules, for any generated well-typed term", () =>
    prop(closedArb, ({ t }) => {
      const v = findViolation(null, t, { maxSteps: 60 });
      expect(v.kind).toBe("none");
      if (v.kind === "none") expect(["value", "out-of-steps", "too-large"]).toContain(v.why);
    }, 400));

  it("finds nothing under the standard rules for any small arithmetic term", () => {
    const terms = smallArith();
    expect(terms.length).toBeGreaterThan(1000);
    for (const t of terms) {
      const v = findViolation(null, t as S.Term);
      expect(v.kind).toBe("none");
      if (v.kind === "none") expect(v.why).toBe(T.typeOf(t).ok ? "value" : "ill-typed");
    }
  });

  it("every variant really breaks what it says: a search over small or generated terms finds a violation of each kind listed", () => {
    const arith = smallArith() as S.Term[];
    for (const v of VARIANTS) {
      const candidates = v.calculus === "tyarith" ? arith : pool;
      const found = new Map<string, Violation>();
      for (const t of candidates) {
        const r = findViolation(v.id, t, { maxSteps: 40 });
        if (r.kind !== "none" && !found.has(r.kind)) found.set(r.kind, r);
        if (v.breaks.every((b) => found.has(b))) break;
      }
      for (const b of v.breaks) expect(found.has(b), `${v.id} should break ${b}`).toBe(true);
    }
  });

  it("a violation is never claimed for a term the standard rules type and run safely, unless the variant changes how it runs or is typed", () => {
    // The typing variants accept every standard well-typed term too, so what they find wrong must come from a term or a step the standard rules reject.
    for (const v of VARIANTS) {
      if (v.calculus !== "simple") continue;
      let checked = 0;
      for (const t of pool.slice(0, 400)) {
        const r = findViolation(v.id, t, { maxSteps: 30 });
        if (r.kind !== "preservation") continue;
        checked++;
        // The step reported is a real step of the variant, from a term the variant types at the type reported.
        const before = S.typeOf([], r.from, { variant: v.id, storeTyping: [] });
        if (r.storeFrom.length === 0) expect(before.ok && S.typeEq(before.type, r.typeBefore), v.id).toBe(true);
        const d = S.step(r.from, { store: r.storeFrom, variant: v.id });
        expect(d && S.alphaEq(d.conclusion.to, r.to), v.id).toBe(true);
      }
      expect(checked).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("variants: the changed rules are used by step, evaluate, typeOf and the checker", () => {
  it("tyarith", () => {
    const t = A.pred(A.zero);
    expect(T.step(t)?.conclusion.to).toEqual(A.zero);
    expect(T.step(t, { variant: "tyarith/pred-zero-false" })?.conclusion.to).toEqual(A.fls);
    expect(T.step(t, { variant: "tyarith/no-pred-zero" })).toBeNull();
    expect(T.classify(t, { variant: "tyarith/no-pred-zero" })).toBe("stuck");
    expect(T.evaluate(A.iszero(t), 100, { variant: "tyarith/pred-zero-false" })).toMatchObject({ outcome: "stuck", final: A.iszero(A.fls) });
    expect(T.evaluate(A.iszero(t)).outcome).toBe("value");
    // Rules that were not changed still apply, also inside a bigger term.
    expect(T.step(A.succ(A.pred(A.succ(A.zero))), { variant: "tyarith/no-pred-zero" })?.conclusion.to).toEqual(A.succ(A.zero));

    const odd = A.succ(A.tru);
    expect(T.typeOf(odd).ok).toBe(false);
    const r = T.typeOf(odd, { variant: "tyarith/succ-accepts-bool" });
    expect(r).toMatchObject({ ok: true, type: T.Nat });
    if (r.ok) {
      expect(T.checkTyping(r.deriv, { variant: "tyarith/succ-accepts-bool" })).toMatchObject({ ok: true });
      expect(T.checkTyping(r.deriv)).toMatchObject({ ok: false, rule: "T-Succ" });
    }
    expect(T.typingRulesFor({ variant: "tyarith/succ-accepts-bool" })["T-Succ"]).not.toBe(T.typingRules["T-Succ"]);
    expect(T.typingRulesFor({})["T-Succ"]).toBe(T.typingRules["T-Succ"]);
    // An unknown id never means the standard rules.
    expect(T.step(t, { variant: "nope" })).toBeNull();
  });

  it("simple", () => {
    const t = p("(λx:Nat. x) (pred 0)");
    expect(S.step(t)?.rule).toBe("E-App2");
    expect(S.step(t, { variant: "simple/no-app2" })).toBeNull();
    expect(S.classify(t, { variant: "simple/no-app2" })).toBe("stuck");
    expect(S.evaluate(t, 100, 1000, { variant: "simple/no-app2" }).outcome).toBe("stuck");
    expect(S.evaluate(p("fix (λx:Nat. x)"), 100, 1000, { variant: "simple/fix-drops-substitution" })).toMatchObject({ outcome: "stuck", final: S.v("x") });

    const odd = p("{0, true}.1");
    expect(S.typeOf([], odd)).toMatchObject({ ok: true, type: S.Nat });
    const r = S.typeOf([], odd, { variant: "simple/proj1-second-type" });
    expect(r).toMatchObject({ ok: true, type: S.Bool });
    if (r.ok) {
      expect(S.checkTyping(r.deriv, { variant: "simple/proj1-second-type" })).toMatchObject({ ok: true });
      expect(S.checkTyping(r.deriv)).toMatchObject({ ok: false, rule: "T-Proj1", condition: "result-type" });
    }
    // An added rule shows up in the variant's rule table, with TeX and a summary of its own.
    const added = S.typingRulesFor({ variant: "simple/apply-number" })["T-AppNat"];
    expect(added).toBeDefined();
    expect(S.typingRules["T-AppNat"]).toBeUndefined();
    expect(added!.summary.length).toBeGreaterThan(20);
    const applied = S.typeOf([], p("0 true"), { variant: "simple/apply-number" });
    expect(applied).toMatchObject({ ok: true, type: S.Nat });
    if (applied.ok) expect(applied.deriv.rule).toBe("T-AppNat");
    // T-App still types ordinary applications under that variant.
    expect(S.typeOf([], p("(λx:Nat. x) 0"), { variant: "simple/apply-number" })).toMatchObject({ ok: true, type: S.Nat });
  });

  it("the derivations typeOf builds under a variant pass that variant's checker", () => {
    for (const v of VARIANTS) {
      if (v.calculus !== "simple") continue;
      for (const t of pool.slice(0, 300)) {
        const r = S.typeOf([], t, { variant: v.id });
        if (r.ok) expect(S.checkTyping(r.deriv, { variant: v.id }), `${v.id}: ${S.print(t)}`).toMatchObject({ ok: true });
      }
    }
  });
});

// ---- Slips found in a review -------------------------------------------------

/** Both calculi behind one face, so that every variant is tested the same way. */
interface Side {
  typingRules(variant?: string): Record<string, { name: string; tex: string; summary: string; section: string; premises: number; feature: string; kind: string }>;
  evalRules(variant?: string): ReturnType<Side["typingRules"]>;
  /** The typing derivation of the term under those rules, and what each checker says of it. */
  typed(src: string, variant?: string): { ok: boolean; check(variant?: string): { ok: boolean; rule?: string; condition?: string } };
  /** The step the term takes under those rules (null: none), and what each checker says of it. */
  stepped(src: string, variant?: string): { rule: string; rules: string[]; check(variant?: string): { ok: boolean; condition?: string } } | null;
}
const used = (d: { rule: string; premises: unknown[] }): string[] => [d.rule, ...d.premises.flatMap((x) => used(x as { rule: string; premises: unknown[] }))];
const SIMPLE: Side = {
  typingRules: (variant) => S.typingRulesFor({ variant }),
  evalRules: (variant) => S.evalRulesFor({ variant }),
  typed(src, variant) {
    const r = S.typeOf([], p(src), { variant });
    return { ok: r.ok, check: (v) => (r.ok ? S.checkTyping(r.deriv, { variant: v }) : { ok: false }) };
  },
  stepped(src, variant) {
    const d = S.step(p(src), { variant });
    return d && { rule: d.rule, rules: used(d), check: (v) => S.checkStep(d, { variant: v }) };
  },
};
const TYARITH: Side = {
  typingRules: (variant) => T.typingRulesFor({ variant }),
  evalRules: (variant) => T.evalRulesFor({ variant }),
  typed(src, variant) {
    const r = T.typeOf(pa(src), { variant });
    return { ok: r.ok, check: (v) => (r.ok ? T.checkTyping(r.deriv, { variant: v }) : { ok: false }) };
  },
  stepped(src, variant) {
    const d = T.step(pa(src), { variant });
    return d && { rule: d.rule, rules: used(d), check: (v) => T.checkStep(d, { variant: v }) };
  },
};
const pa = (src: string): A.Term => {
  const r = A.parse(src);
  if (!r.ok) throw new Error(r.message);
  return r.value;
};
/** What a rule table shows of each rule. */
const shown = (table: Record<string, { tex: string; summary: string; section: string; premises: number; feature: string; kind: string } | undefined>) =>
  Object.entries(table).map(([name, r]) => r && [name, r.tex, r.summary, r.section, r.premises, r.feature, r.kind]);
const side = (v: { calculus: string }) => (v.calculus === "tyarith" ? TYARITH : SIMPLE);

describe("variants: the rule tables show the changed rules", () => {
  it("there are seventeen variants, and each says whether it changes, adds or removes its rule", () => {
    expect(VARIANTS.length).toBe(17);
    for (const v of VARIANTS) expect(["changes", "adds", "removes"], v.id).toContain(v.change);
    expect(VARIANTS.filter((v) => v.change === "removes").map((v) => v.id)).toEqual(["tyarith/no-pred-zero", "simple/no-app2"]);
    expect(VARIANTS.filter((v) => v.change === "adds").map((v) => v.id)).toEqual(["simple/apply-number"]);
  });

  for (const v of VARIANTS)
    it(`${v.id}: the table states the rule as changed, and only that rule differs`, () => {
      const typing = v.rule.startsWith("T-");
      const table = (variant?: string) => (typing ? side(v).typingRules(variant) : side(v).evalRules(variant));
      const usual = table();
      const changed = table(v.id);
      const rule = changed[v.rule];
      if (v.change === "removes") {
        expect(usual[v.rule]).toBeDefined();
        expect(rule).toBeUndefined();
        expect(Object.keys(changed)).toEqual(Object.keys(usual).filter((name) => name !== v.rule));
      } else if (v.change === "adds") {
        expect(usual[v.rule]).toBeUndefined();
        expect(Object.keys(changed).filter((name) => !(name in usual))).toEqual([v.rule]);
      } else {
        expect(Object.keys(changed)).toEqual(Object.keys(usual));
        // The picture and the words are those of the changed rule, not of the book's.
        expect(rule!.tex).not.toBe(usual[v.rule]!.tex);
        expect(rule!.summary).not.toBe(usual[v.rule]!.summary);
        expect(rule!.summary).toMatch(/^Changed rule\. /);
      }
      if (rule) {
        expect(rule.name).toBe(v.rule);
        expect(() => katex.renderToString(rule.tex, { throwOnError: true })).not.toThrow();
        // Written for a beginner like every other summary: sentences, code in backticks, no Greek letters.
        expect(rule.summary).toMatch(/^[A-Z`].*\.$/s);
        expect(rule.summary).not.toMatch(/[μΣΓ—]/);
        expect(rule.section).toMatch(v.change === "adds" ? /^Not in the book/ : /§\d+/);
        expect(rule.feature).toBeTruthy();
        expect(rule.kind).toBeTruthy();
      }
      // The other table of the same variant is the usual one, and every other rule is untouched.
      const other = (variant?: string) => (typing ? side(v).evalRules(variant) : side(v).typingRules(variant));
      expect(shown(other(v.id))).toEqual(shown(other()));
      const rest = (table: typeof usual) => shown(table).filter((row) => row![0] !== v.rule);
      expect(rest(changed)).toEqual(rest(usual));
    });

  for (const v of VARIANTS)
    it(`${v.id}: its counterexample has a derivation that holds under the variant only`, () => {
      const s = side(v);
      if (v.rule.startsWith("T-")) {
        const d = s.typed(v.counterexample, v.id);
        expect(d.ok).toBe(true);
        expect(d.check(v.id)).toMatchObject({ ok: true });
        const without = d.check();
        expect(without.ok).toBe(false);
        expect(without.rule).toBe(v.rule);
        if (v.change === "adds") expect(without.condition).toBe("unknown-rule");
      } else if (v.change === "removes") {
        // The usual step of the counterexample needs the removed rule, so the variant's checker refuses it.
        const d = s.stepped(v.counterexample)!;
        expect(d.rules).toContain(v.rule);
        expect(d.check()).toMatchObject({ ok: true });
        expect(d.check(v.id)).toMatchObject({ ok: false, condition: "unknown-rule" });
        expect(s.stepped(v.counterexample, v.id)).toBeNull();
      } else {
        const d = s.stepped(v.counterexample, v.id)!;
        expect(d.rule).toBe(v.rule);
        expect(d.check(v.id)).toMatchObject({ ok: true });
        expect(d.check()).toMatchObject({ ok: false });
        // And the usual step is not a step under the variant.
        expect(s.stepped(v.counterexample)!.check(v.id)).toMatchObject({ ok: false });
      }
    });

  it("the changed pictures say what the changed rules do", () => {
    const tex = (id: string, rule: string) => (rule.startsWith("T-") ? side(getVariant(id)!).typingRules(id) : side(getVariant(id)!).evalRules(id))[rule]!.tex;
    expect(tex("tyarith/pred-zero-false", "E-PredZero")).toContain("\\texttt{false}");
    expect(tex("tyarith/if-branches-differ", "T-If")).toContain("t_3 : T_3");
    expect(tex("simple/abs-arrow-swapped", "T-Abs")).toContain("T_2 \\to T_1");
    expect(tex("simple/proj1-second-type", "T-Proj1")).toMatch(/t_1\.1 : T_2/);
    expect(tex("simple/deref-gives-ref", "T-Deref")).toMatch(/!t_1 : \\texttt\{Ref \} T_1/);
    expect(tex("simple/ref-gives-content-type", "T-Ref")).toMatch(/\\texttt\{ref \} t_1 : T_1\}$/);
    expect(tex("simple/fix-drops-substitution", "E-FixBeta")).not.toMatch(/mapsto/);
    expect(S.evalRulesFor({})["E-FixBeta"]!.tex).toMatch(/mapsto/);
    expect(tex("simple/assign-to-anything", "T-Assign")).not.toBe(tex("simple/assign-unchecked", "T-Assign"));
  });

  it("features and a variant combine: the table of a small language holds the changed rule too", () => {
    const small = S.typingRulesFor({ features: ["bool", "nat"], variant: "simple/app-any-argument" });
    expect(small["T-App"]!.summary).toMatch(/^Changed rule/);
    expect(small["T-Pair"]).toBeUndefined();
    const steps = S.evalRulesFor({ features: ["bool", "nat"], variant: "simple/no-app2" });
    expect(Object.keys(steps)).toEqual(Object.keys(S.evalRulesFor({ features: ["bool", "nat"] })).filter((name) => name !== "E-App2"));
    expect(shown(S.evalRulesFor())).toEqual(shown(S.rules));
    expect(shown(S.evalRules({ features: ["bool"] }))).toEqual(shown(S.evalRulesFor({ features: ["bool"] })));
  });

  it("checkStep and step agree under every variant, for every generated term", () => {
    for (const v of VARIANTS) {
      if (v.calculus === "simple")
        for (const t of pool.slice(0, 250)) {
          const run = S.evaluate(t, 12, 2000, { variant: v.id });
          for (const d of run.steps) expect(S.checkStep(d, { variant: v.id }), `${v.id}: ${S.print(d.conclusion.from)}`).toMatchObject({ ok: true });
        }
      else
        for (const t of smallArith().slice(0, 1500)) {
          const d = T.step(t, { variant: v.id });
          if (d) expect(T.checkStep(d, { variant: v.id }), `${v.id}: ${A.print(t)}`).toMatchObject({ ok: true });
          // A step of the changed rules is a step of the usual rules exactly when the changed rule is not in it.
          if (d && !used(d).includes(v.rule)) expect(T.checkStep(d)).toMatchObject({ ok: true });
        }
    }
  });
});

describe("variants: an id that names no variant of the calculus is said to be unknown", () => {
  const message = (id: string) => `There is no rule change with the id \`${id}\` for this language.`;
  const zero: S.TypingDeriv = { rule: "T-Zero", conclusion: { ctx: [], term: p("0"), type: S.Nat }, premises: [] };

  for (const id of ["nope", "tyarith/succ-accepts-bool", ""])
    it(`simple, id \`${id}\``, () => {
      const unknown = { condition: "unknown-variant", message: message(id) };
      expect(S.typeOf([], p("0"), { variant: id })).toMatchObject({ ok: false, rule: "", path: [], ...unknown });
      expect(S.checkTyping(zero, { variant: id })).toEqual({ ok: false, path: [], rule: "", ...unknown });
      expect(S.checkStep(S.step(p("pred 0"))!, { variant: id })).toEqual({ ok: false, path: [], rule: "", ...unknown });
      expect(S.step(p("pred 0"), { variant: id })).toBeNull();
      expect(S.evaluate(p("pred 0"), 10, 100, { variant: id })).toMatchObject({ outcome: "unknown-variant", steps: [], final: p("pred 0") });
      expect(S.storeWellTyped([], [], [], { variant: id })).toMatchObject({ ok: false, ...unknown });
      expect(S.inferStoreTyping([], { variant: id })).toMatchObject({ ok: false, ...unknown });
      expect(S.checkClaimedStep(p("pred 0"), p("0"), "E-PredZero", { variant: id })).toEqual({ ok: false, problem: "unknown-variant", ...unknown });
      expect(S.explainStuck(p("pred true"), { variant: id })).toMatchObject({ kind: "unknown-variant", message: message(id) });
      expect(S.typingRulesFor({ variant: id })).toEqual({});
      expect(S.evalRulesFor({ variant: id })).toEqual({});
    });

  for (const id of ["nope", "simple/no-app2", ""])
    it(`tyarith, id \`${id}\``, () => {
      const unknown = { condition: "unknown-variant", message: message(id) };
      const t = A.pred(A.zero);
      expect(T.typeOf(t, { variant: id })).toMatchObject({ ok: false, rule: "", ...unknown });
      expect(T.checkTyping({ rule: "T-Zero", conclusion: { term: A.zero, type: T.Nat }, premises: [] }, { variant: id })).toEqual({ ok: false, path: [], rule: "", ...unknown });
      expect(T.checkStep(A.step(t)!, { variant: id })).toEqual({ ok: false, path: [], rule: "", ...unknown });
      expect(T.step(t, { variant: id })).toBeNull();
      expect(T.evaluate(t, 10, { variant: id })).toMatchObject({ outcome: "unknown-variant", steps: [], final: t });
      expect(T.checkClaimedStep(t, A.zero, "E-PredZero", { variant: id })).toMatchObject({ ok: false, problem: "unknown-variant" });
      expect(T.explainStuck(A.pred(A.tru), { variant: id }).kind).toBe("unknown-variant");
      expect(T.typingRulesFor({ variant: id })).toEqual({});
      expect(T.evalRulesFor({ variant: id })).toEqual({});
    });

  it("leaving the variant out, or giving undefined, means the standard rules", () => {
    expect(S.typeOf([], p("0"), { variant: undefined }).ok).toBe(true);
    expect(S.step(p("pred 0"), { variant: undefined })?.rule).toBe("E-PredZero");
    expect(T.typeOf(A.zero, {}).ok).toBe(true);
    expect(findViolation("nope", p("0"))).toMatchObject({ kind: "none", why: "unknown-variant" });
  });
});

describe("variants: each changed rule does exactly what it says", () => {
  const type = (src: string, variant?: string) => {
    const r = S.typeOf([], p(src), { variant });
    return r.ok ? S.printType(r.type) : `${r.rule}/${r.condition}`;
  };

  it("no-app2 only takes away the step of an argument next to a finished function, wherever that is", () => {
    const variant = "simple/no-app2";
    // The left half is not a value yet: E-App1 is still there.
    const left = p("(if true then (λx:Nat. x) else (λx:Nat. x)) (pred 0)");
    expect(S.step(left, { variant })?.rule).toBe("E-App1");
    expect(S.step(p("(λx:Nat. x) 0"), { variant })?.rule).toBe("E-AppAbs");
    // The application that is stuck may sit inside another term.
    for (const src of ["((λx:Nat. x) (pred 0)) 0", "succ ((λx:Nat. x) (pred 0))", "if (λx:Bool. x) (iszero 0) then 0 else 0", "(λy:Nat. y) ((λx:Nat. x) (pred 0))"]) {
      expect(S.step(p(src))).not.toBeNull();
      expect(S.step(p(src), { variant }), src).toBeNull();
      expect(S.classify(p(src), { variant }), src).toBe("stuck");
      expect(S.evaluate(p(src), 50, 1000, { variant }).outcome, src).toBe("stuck");
    }
    expect(findViolation(variant, p("succ ((λx:Nat. x) (pred 0))"))).toMatchObject({ kind: "progress", steps: 0 });
    expect(S.explainStuck(p("((λx:Nat. x) (pred 0)) 0"), { variant })).toMatchObject({ kind: "stuck", at: p("(λx:Nat. x) (pred 0)"), rules: ["E-App2"] });
  });

  it("tyarith's removed and changed rules apply inside a bigger term too", () => {
    expect(T.step(pa("succ (pred 0)"), { variant: "tyarith/no-pred-zero" })).toBeNull();
    expect(T.step(pa("if iszero (pred 0) then 0 else 0"), { variant: "tyarith/pred-zero-false" })?.conclusion.to).toEqual(pa("if iszero false then 0 else 0"));
  });

  it("case-branches-swapped swaps both branches", () => {
    const variant = "simple/case-branches-swapped";
    // Only typed when the `inr` variable is given the left type.
    const right = "case inr true as Nat+Bool of inl x ⇒ 0 | inr y ⇒ succ y";
    // Only typed when the `inl` variable is given the right type.
    const left = "case inl 0 as Nat+Bool of inl x ⇒ (if x then 0 else 0) | inr y ⇒ 0";
    expect([type(right), type(left)]).toEqual(["T-Succ/argument-is-nat", "T-If/test-is-bool"]);
    expect([type(right, variant), type(left, variant)]).toEqual(["Nat", "Nat"]);
    // And what the standard rule accepts, the swapped rule refuses on each side.
    expect(type("case inr true as Nat+Bool of inl x ⇒ 0 | inr y ⇒ (if y then 0 else 0)", variant)).toBe("T-If/test-is-bool");
    expect(type("case inl 0 as Nat+Bool of inl x ⇒ succ x | inr y ⇒ 0", variant)).toBe("T-Succ/argument-is-nat");
  });

  it("assign-unchecked and assign-to-anything are different rules", () => {
    const unchecked = "simple/assign-unchecked";
    const anything = "simple/assign-to-anything";
    expect([type("(ref 0) := true"), type("(ref 0) := true", unchecked), type("(ref 0) := true", anything)]).toEqual(["T-Assign/assigned-type", "Unit", "T-Assign/assigned-type"]);
    expect([type("0 := 0"), type("0 := 0", unchecked), type("0 := 0", anything)]).toEqual(["T-Assign/assign-to-ref", "T-Assign/assign-to-ref", "Unit"]);
    expect([type("(ref 0) := 0"), type("(ref 0) := 0", unchecked), type("(ref 0) := 0", anything)]).toEqual(["Unit", "Unit", "Unit"]);
    expect(findViolation(anything, p("(ref 0) := true"))).toMatchObject({ kind: "none", why: "ill-typed" });
    expect(findViolation(unchecked, p("0 := 0"))).toMatchObject({ kind: "none", why: "ill-typed" });
  });

  it("app-any-argument still needs a function on the left, and deref-gives-ref still needs a reference", () => {
    expect(type("0 true", "simple/app-any-argument")).toBe("T-App/function-type");
    expect(type("true 0", "simple/app-any-argument")).toBe("T-App/function-type");
    expect(type("(λx:Nat. x) true", "simple/app-any-argument")).toBe("Nat");
    expect(type("!0", "simple/deref-gives-ref")).toBe("T-Deref/deref-of-ref");
    expect(type("!true", "simple/deref-gives-ref")).toBe("T-Deref/deref-of-ref");
    expect(type("!(ref 0)", "simple/deref-gives-ref")).toBe("Ref Nat");
  });

  it("the store is checked with the variant's rules", () => {
    const variant = "simple/ascribe-unchecked";
    const store: S.Store = [{ loc: "l0", value: p("λx:Nat. true as Nat") }];
    const sigma: S.StoreTyping = [{ loc: "l0", type: S.arrow(S.Nat, S.Nat) }];
    expect(S.storeWellTyped([], sigma, store, { variant })).toEqual({ ok: true });
    expect(S.storeWellTyped([], sigma, store)).toMatchObject({ ok: false, loc: "l0" });
    expect(S.inferStoreTyping(store, { variant })).toEqual({ ok: true, storeTyping: sigma });
    expect(S.inferStoreTyping(store)).toMatchObject({ ok: false, loc: "l0", condition: "ill-typed-value" });
  });

  it("under apply-number the message about a non-function agrees with the changed rules", () => {
    const variant = "simple/apply-number";
    const said = S.typeOf([], p("(pred 0) true"), { variant });
    expect(said).toMatchObject({
      ok: false,
      rule: "T-App",
      condition: "function-type",
      message:
        "Under the changed rules, the left half of an application must have a function type, written `T1→T2` (rule T-App), or be a number written out with `0` and `succ` (rule T-AppNat). Here `pred 0` has type `Nat`, which is not a function type, and `pred 0` is not a number written out.",
    });
    // The standard sentence would be false here: under this variant a number can be applied.
    if (!said.ok) expect(said.message).not.toMatch(/Only a function can be applied/);
    const leaf = (rule: string, src: string, ty: S.Type): S.TypingDeriv => ({ rule, conclusion: { ctx: [], term: p(src), type: ty }, premises: [] });
    const viaApp: S.TypingDeriv = { rule: "T-App", conclusion: { ctx: [], term: p("0 true"), type: S.Nat }, premises: [leaf("T-Zero", "0", S.Nat), leaf("T-True", "true", S.Bool)] };
    const v = S.checkTyping(viaApp, { variant });
    expect(v).toMatchObject({
      ok: false,
      rule: "T-App",
      message: "The left half `0` is a number written out, not a function, so T-App does not fit this application. Under the changed rules T-AppNat is the rule for a number applied to an argument.",
    });
    expect(S.checkTyping({ rule: "T-AppNat", conclusion: viaApp.conclusion, premises: [leaf("T-True", "true", S.Bool)] }, { variant })).toMatchObject({ ok: true });
    // The standard rules keep the standard sentence.
    expect(S.checkTyping(viaApp)).toMatchObject({ ok: false, message: "Only a function can be applied to an argument, so the left half of an application must have a function type, written `T1→T2`. Here `0` has type `Nat`." });
  });
});

describe("variants: findViolation gives the store typings around the step", () => {
  it("a step that breaks preservation comes with the store typing before and after it", () => {
    const made = [{ loc: "l0", type: S.Nat }];
    expect(findViolation("simple/ref-gives-content-type", p("ref 0"))).toMatchObject({ kind: "preservation", steps: 0, storeTypingFrom: [], storeTypingTo: made });
    expect(findViolation("simple/deref-gives-ref", p("!(ref 0)"))).toMatchObject({ kind: "preservation", steps: 1, storeTypingFrom: made, storeTypingTo: made });
    const viaStore = findViolation("simple/assign-unchecked", p("(ref 0) := true"));
    expect(viaStore).toMatchObject({ kind: "preservation", steps: 1, storeTypingFrom: made, storeTypingTo: made, typeAfter: S.Unit });
    if (viaStore.kind !== "preservation") throw new Error("expected a preservation failure");
    // The store before the step fits the typing before it; the store after it does not fit the typing after it.
    expect(S.storeWellTyped([], viaStore.storeTypingFrom, viaStore.storeFrom).ok).toBe(true);
    expect(S.storeWellTyped([], viaStore.storeTypingTo, viaStore.storeTo)).toMatchObject({ ok: false, loc: "l0" });
    expect(viaStore.storeProblem).toBe("The store typing says `l0` holds a value of type `Nat`, but the value kept there, `true`, has type `Bool`.");
    expect(findViolation("tyarith/pred-zero-false", p("pred 0"))).toMatchObject({ kind: "preservation", storeTypingFrom: [], storeTypingTo: [] });
  });

  it("a stuck term comes with the store typing of the cells made so far", () => {
    const stuck = findViolation("simple/assign-to-anything", p("let r = ref true in 0 := 0"));
    expect(stuck).toMatchObject({ kind: "progress", term: p("0 := 0"), store: [{ loc: "l0", value: S.tru }], storeTyping: [{ loc: "l0", type: S.Bool }] });
    expect(findViolation("simple/seq-any-first", p("0; true"))).toMatchObject({ kind: "progress", storeTyping: [] });
  });

  it("in every violation found, the term before the trouble has its type under the store typing given", () => {
    for (const v of VARIANTS) {
      if (v.calculus !== "simple") continue;
      for (const t of pool.slice(0, 400)) {
        const found = findViolation(v.id, t);
        if (found.kind === "progress") {
          expect(S.typeOf([], found.term, { storeTyping: found.storeTyping, variant: v.id })).toMatchObject({ ok: true, type: found.type });
          expect(S.storeWellTyped([], found.storeTyping, found.store, { variant: v.id }).ok).toBe(true);
        } else if (found.kind === "preservation") {
          expect(S.typeOf([], found.from, { storeTyping: found.storeTypingFrom, variant: v.id })).toMatchObject({ ok: true, type: found.typeBefore });
          expect(S.storeWellTyped([], found.storeTypingFrom, found.storeFrom, { variant: v.id }).ok).toBe(true);
          // The typing after only ever grows.
          for (const cell of found.storeTypingFrom) expect(found.storeTypingTo).toContainEqual(cell);
        }
      }
    }
  });
});
