import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import katex from "katex";
import * as L from "../src/core/lambda/index.ts";
import type { Term } from "../src/core/lambda/index.ts";

const nameArb = fc.constantFrom("x", "y", "z", "f", "x'", "y'", "y''");
export const termArb: fc.Arbitrary<Term> = fc.letrec<{ t: Term }>((tie) => ({
  t: fc.oneof(
    { maxDepth: 6, depthSize: "small" },
    nameArb.map(L.v),
    fc.tuple(nameArb, tie("t")).map(([x, b]) => L.lam(x, b)),
    fc.tuple(tie("t"), tie("t")).map(([a, b]) => L.app(a, b)),
  ),
})).t;
/** Random closed terms: bind whatever is free. */
export const closedArb = termArb.map((t) => [...L.freeVars(t)].reduce((acc, x) => L.lam(x, acc), t));

/** Replaces the subterm at preorder index `at` with `by`. */
function replaceAt(t: Term, at: number, by: Term): Term {
  if (at === 0) return by;
  if (t.tag === "abs") return L.lam(t.param, replaceAt(t.body, at - 1, by));
  if (t.tag === "app") {
    const n = L.size(t.fn);
    return at <= n ? L.app(replaceAt(t.fn, at - 1, by), t.arg) : L.app(t.fn, replaceAt(t.arg, at - 1 - n, by));
  }
  return by;
}

const p = (s: string): Term => {
  const r = L.parse(s);
  if (!r.ok) throw new Error(`${s}: ${r.message}`);
  return r.value;
};
const prop = <T,>(arb: fc.Arbitrary<T>, f: (x: T) => unknown) => fc.assert(fc.property(arb, (x) => void f(x)), { numRuns: 500 });
const sameSet = (a: Set<string>, b: Set<string>) => expect([...a].sort()).toEqual([...b].sort());

describe("lambda: parser and printer", () => {
  it("follows the two conventions of §5.1", () => {
    // Application associates to the left.
    expect(p("s t u")).toEqual(L.app(L.app(L.v("s"), L.v("t")), L.v("u")));
    // Abstraction bodies extend as far right as possible.
    expect(p("λx. λy. x y x")).toEqual(L.lam("x", L.lam("y", L.app(L.app(L.v("x"), L.v("y")), L.v("x")))));
    expect(p("lambda x. x")).toEqual(p("\\x. x"));
    expect(p("(λx. x) λy. y")).toEqual(L.app(L.lam("x", L.v("x")), L.lam("y", L.v("y"))));
  });

  it("prints with the fewest parentheses that keep the tree", () => {
    expect(L.print(p("(λx. x x) (λx. x x)"))).toBe("(λx. x x) (λx. x x)");
    expect(L.print(p("f (g x) y"))).toBe("f (g x) y");
    expect(L.print(p("λx. x"), { ascii: true })).toBe("lambda x. x");
  });

  it("reports where a parse fails", () => {
    expect(L.parse("λx x")).toMatchObject({ ok: false, pos: 3 });
    expect(L.parse("λx y. x")).toMatchObject({ ok: false, pos: 3, message: expect.stringContaining("one variable") });
    expect(L.parse("x 0")).toMatchObject({ ok: false, pos: 2, message: expect.stringContaining("no numbers") });
    expect(L.parse("Lambda x. x")).toMatchObject({ ok: false, pos: 8, message: expect.stringContaining("λx") });
    expect(L.parse("x 𝑥")).toMatchObject({ ok: false, pos: 2, message: "Unexpected character `𝑥`" });
    // The first mistake wins, even when a later character cannot be read at all.
    expect(L.parse("(x @")).toMatchObject({ ok: false, pos: 3, message: "Unexpected character `@`" });
    expect(L.parse("λ. x @")).toMatchObject({ ok: false, pos: 1 });
    // Huge or absurdly nested input is refused, never thrown.
    expect(L.parse("λx. ".repeat(20000) + "x")).toMatchObject({ ok: false });
    expect(L.parse("(".repeat(900) + "x" + ")".repeat(900))).toMatchObject({ ok: expect.any(Boolean) });
    expect(L.parse("λ. x")).toMatchObject({ ok: false, pos: 1 });
    expect(L.parse("(x y")).toMatchObject({ ok: false, pos: 4 });
    expect(L.parse("x )")).toMatchObject({ ok: false, pos: 2 });
    expect(L.parse("")).toMatchObject({ ok: false });
  });

  it("parse inverts print, in both spellings", () =>
    prop(termArb, (t) => {
      expect(L.parse(L.print(t))).toEqual({ ok: true, value: t });
      expect(L.parse(L.print(t, { ascii: true }))).toEqual({ ok: true, value: t });
    }));
});

describe("lambda: substitution and alpha-equivalence", () => {
  it("avoids capture", () => {
    expect(L.print(L.subst("x", p("y"), p("λy. x y")))).toBe("λy'. y y'");
    expect(L.print(L.subst("x", p("z"), p("λx. x")))).toBe("λx. x");
    expect(L.print(L.subst("x", p("λz. z"), p("x (λy. x)")))).toBe("(λz. z) (λy. λz. z)");
    // The fresh name must also avoid names already used in the body.
    expect(L.print(L.subst("x", p("y"), p("λy. x y'")))).toBe("λy''. y y'");
  });

  it("free variables of [x ↦ s]t are those of t minus x, plus those of s when x occurs", () =>
    prop(fc.tuple(nameArb, termArb, termArb), ([x, s, t]) => {
      const fvT = L.freeVars(t);
      const want = new Set([...fvT].filter((y) => y !== x));
      if (fvT.has(x)) for (const y of L.freeVars(s)) want.add(y);
      sameSet(L.freeVars(L.subst(x, s, t)), want);
    }));

  it("substituting for a variable that is not free changes nothing", () =>
    prop(fc.tuple(nameArb, termArb, termArb), ([x, s, t]) => {
      if (!L.freeVars(t).has(x)) expect(L.subst(x, s, t)).toEqual(t);
    }));

  it("alpha-equivalence ignores bound names and nothing else", () => {
    expect(L.alphaEq(p("λx. λy. x y"), p("λa. λb. a b"))).toBe(true);
    expect(L.alphaEq(p("λx. λy. x y"), p("λa. λb. b a"))).toBe(false);
    expect(L.alphaEq(p("λx. y"), p("λx. z"))).toBe(false);
    expect(L.alphaEq(p("λx. λx. x"), p("λy. λz. z"))).toBe(true);
    expect(L.alphaEq(p("λx. λx. x"), p("λy. λz. y"))).toBe(false);
  });

  it("renaming a binder to a fresh name gives an alpha-equivalent term", () =>
    prop(fc.tuple(nameArb, termArb), ([x, body]) => {
      const t = L.lam(x, body);
      const renamed = L.lam("fresh", L.subst(x, L.v("fresh"), body));
      expect(L.alphaEq(t, renamed)).toBe(true);
      expect(L.alphaEq(t, t)).toBe(true);
    }));
});

describe("lambda: call-by-value evaluation", () => {
  it("evaluates a worked example", () => {
    const id = "(λx. x)";
    const ev = L.evaluate(p(`${id} (${id} (λz. ${id} z))`));
    expect(ev.steps.map((d) => d.rule)).toEqual(["E-App2", "E-AppAbs"]);
    expect(L.print(ev.final)).toBe("λz. (λx. x) z");
    expect(ev.outcome).toBe("value");
  });

  it("computes with Church booleans", () => {
    const tru = "(λt. λf. t)";
    const fls = "(λt. λf. f)";
    const and = "(λb. λc. b c " + fls + ")";
    expect(L.alphaEq(L.evaluate(p(`${and} ${tru} ${fls}`)).final, p(fls))).toBe(true);
    expect(L.alphaEq(L.evaluate(p(`${and} ${tru} ${tru}`)).final, p(tru))).toBe(true);
  });

  it("omega runs out of fuel; open terms get stuck", () => {
    expect(L.evaluate(p("(λx. x x) (λx. x x)"), 50)).toMatchObject({ outcome: "out-of-fuel" });
    expect(L.classify(p("x"))).toBe("stuck");
    expect(L.classify(p("(λx. x) y"))).toBe("stuck");
    expect(L.classify(p("x (λy. y)"))).toBe("stuck");
    expect(L.classify(p("λx. (λy. y) x"))).toBe("value");
  });

  it("stops when a term grows too large, not only when fuel runs out", () => {
    const grow = p("(λx. x x x) (λx. x x x)");
    expect(L.evaluate(grow, 100_000, 2_000).outcome).toBe("too-large");
  });

  it("values are normal forms", () =>
    prop(termArb, (t) => {
      if (L.isValue(t)) expect(L.step(t)).toBeNull();
    }));

  it("a closed term is a value or can step: only open terms get stuck", () =>
    prop(closedArb, (t) => expect(L.classify(t)).not.toBe("stuck")));

  it("a step never introduces free variables, so closed terms stay closed", () =>
    prop(termArb, (t) => {
      const d = L.step(t);
      if (!d) return;
      const before = L.freeVars(t);
      for (const x of L.freeVars(d.conclusion.to)) expect(before.has(x)).toBe(true);
    }));
});

describe("lambda: derivation checker", () => {
  const stepsArb = termArb.filter((t) => L.step(t) !== null);
  const ruleArb = fc.constantFrom(...Object.keys(L.rules));

  it("accepts every derivation the evaluator produces", () =>
    prop(stepsArb, (t) => expect(L.checkStep(L.step(t)!)).toMatchObject({ ok: true })));

  it("rejects any rule other than the evaluator's at the root (determinacy)", () =>
    prop(fc.tuple(stepsArb, ruleArb), ([t, rule]) => {
      const d = L.step(t)!;
      if (rule !== d.rule) expect(L.checkStep({ ...d, rule }).ok).toBe(false);
    }));

  it("rejects a wrong result", () =>
    prop(fc.tuple(stepsArb, termArb), ([t, other]) => {
      const d = L.step(t)!;
      if (!L.alphaEq(other, d.conclusion.to))
        expect(L.checkStep({ ...d, conclusion: { from: t, to: other } }).ok).toBe(false);
    }));

  it("rejects a derivation in which any one part has been altered", () =>
    prop(fc.tuple(stepsArb, termArb, fc.nat(), fc.constantFrom("to", "premise-from", "premise-to")), ([t, other, at, where]) => {
      const d = L.step(t)!;
      const swap = (orig: Term) => {
        const m = replaceAt(orig, at % L.size(orig), other);
        return L.alphaEq(m, orig) ? null : m;
      };
      if (where === "to") {
        const m = swap(d.conclusion.to);
        if (m) expect(L.checkStep({ ...d, conclusion: { from: t, to: m } }).ok).toBe(false);
      } else if (d.premises[0]) {
        const pc = d.premises[0].conclusion;
        const m = swap(where === "premise-from" ? pc.from : pc.to);
        const altered = where === "premise-from" ? { from: m!, to: pc.to } : { from: pc.from, to: m! };
        // A premise about the wrong term is the fault of the node that asked for it; a premise
        // that ends somewhere wrong is at fault itself (or something above it is).
        if (m) {
          const verdict = L.checkStep({ ...d, premises: [{ ...d.premises[0], conclusion: altered }] });
          expect(verdict.ok).toBe(false);
          if (!verdict.ok && where === "premise-from") expect(verdict.path).toEqual([]);
          if (!verdict.ok && where === "premise-to") expect(verdict.path[0]).toBe(0);
        }
      }
    }));

  it("reports an unfinished derivation as incomplete and never throws", () => {
    const from = p("(λx. x) ((λy. y) (λz. z))");
    const to = p("(λx. x) (λz. z)");
    const loose = (d: unknown) => L.checkStep(d as L.StepDeriv);
    expect(loose(undefined)).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "E-App2", conclusion: { from }, premises: [] })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "E-App2", conclusion: { from, to } })).toMatchObject({ ok: false, condition: "premise-count" });
    expect(loose({ rule: "E-App2", conclusion: { from, to }, premises: new Array(1) })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    expect(loose({ rule: "E-App2", conclusion: { from, to }, premises: [{ rule: "E-AppAbs", premises: [] }] })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    expect(loose({ rule: "", conclusion: { from, to }, premises: [] })).toMatchObject({ ok: false, condition: "incomplete" });
  });

  it("accepts a result that differs only in bound names", () => {
    const from = p("(λx. λy. x) (λz. z)");
    expect(L.checkStep({ rule: "E-AppAbs", conclusion: { from, to: p("λq. λw. w") }, premises: [] })).toMatchObject({ ok: true });
  });

  it("names the first failing condition and where it is", () => {
    const node = (rule: string, from: string, to: string, premises: L.StepDeriv[] = []): L.StepDeriv => ({
      rule,
      conclusion: { from: p(from), to: p(to) },
      premises,
    });
    const id = "(λx. x)";
    // Substituting a non-value: call by value forbids it.
    expect(L.checkStep(node("E-AppAbs", `${id} (${id} ${id})`, `${id} ${id}`))).toMatchObject({
      ok: false, path: [], condition: "argument-is-value",
    });
    // Stepping the argument before the function part is a value.
    expect(
      L.checkStep(node("E-App2", `(${id} ${id}) (${id} ${id})`, `(${id} ${id}) ${id}`, [node("E-AppAbs", `${id} ${id}`, id)])),
    ).toMatchObject({ ok: false, condition: "function-is-value" });
    expect(L.checkStep(node("E-AppAbs", `${id} (λy. y y)`, "λy. y"))).toMatchObject({ ok: false, condition: "result" });
    expect(L.checkStep(node("E-AppAbs", "x (λy. y)", "x"))).toMatchObject({ ok: false, condition: "conclusion-shape" });
    expect(
      L.checkStep(
        node("E-App1", `(${id} (${id} ${id})) ${id}`, `(${id} ${id}) ${id}`, [
          node("E-AppAbs", `${id} (${id} ${id})`, `${id} ${id}`),
        ]),
      ),
    ).toMatchObject({ ok: false, path: [0], rule: "E-AppAbs", condition: "argument-is-value" });
  });

  it("every rule's TeX renders", () => {
    for (const r of Object.values(L.rules)) expect(() => katex.renderToString(r.tex, { throwOnError: true })).not.toThrow();
  });
});

describe("lambda: wrong rules, claimed steps, stuck terms", () => {
  const blank = null as unknown as L.StepDeriv;
  it("a rule that does not fit the term is reported at the root while the premises are blank", () => {
    expect(L.checkStep({ rule: "E-App1", conclusion: { from: p("x"), to: p("x") }, premises: [] })).toMatchObject({ path: [], condition: "conclusion-shape" });
    expect(L.checkStep({ rule: "E-App1", conclusion: { from: p("x"), to: p("x") }, premises: [blank] })).toMatchObject({ path: [], condition: "conclusion-shape" });
    expect(L.checkStep({ rule: "E-App2", conclusion: { from: p("(x y) z"), to: p("(x y) z") }, premises: [blank] })).toMatchObject({ path: [], condition: "function-is-value" });
    expect(L.checkStep({ rule: "E-App1", conclusion: { from: p("(x y) z"), to: p("(x y) w") }, premises: [] })).toMatchObject({ path: [], condition: "argument-unchanged" });
    // A rule that fits is asked for its premise as before.
    expect(L.checkStep({ rule: "E-App1", conclusion: { from: p("(x y) z"), to: p("(x y) z") }, premises: [] })).toMatchObject({ path: [], condition: "premise-count" });
    expect(L.checkStep({ rule: "E-App1", conclusion: { from: p("(x y) z"), to: p("(x y) z") }, premises: [blank] })).toMatchObject({ path: [0], condition: "incomplete" });
  });

  it("every rule says which group it belongs to and what kind of rule it is", () => {
    expect(Object.values(L.rules).map((r) => [r.name, r.feature, r.kind])).toEqual([
      ["E-App1", "core", "congruence"],
      ["E-App2", "core", "congruence"],
      ["E-AppAbs", "core", "computation"],
    ]);
  });

  it("checkClaimedStep tells a wrong rule from a wrong result, up to the names of bound variables", () => {
    const claim = (from: string, to: string, rule: string) => {
      const v = L.checkClaimedStep(p(from), p(to), rule);
      return v.ok ? "ok" : `${v.problem}/${v.condition}`;
    };
    expect(claim("(λx. λy. x) (λz. z)", "λw. λz. z", "E-AppAbs")).toBe("ok");
    expect(claim("(λx. λy. x) (λz. z)", "λw. w", "E-AppAbs")).toBe("wrong-result/result");
    expect(claim("(λx. x) ((λy. y) (λz. z))", "(λx. x) (λz. z)", "E-App2")).toBe("ok");
    expect(claim("(λx. x) ((λy. y) (λz. z))", "(λx. x) (λz. z)", "E-App1")).toBe("wrong-rule/wrong-rule");
    expect(claim("(λx. x) ((λy. y) (λz. z))", "(λy. y) (λz. z)", "E-AppAbs")).toBe("wrong-rule/argument-is-value");
    expect(claim("((λy. y) (λz. z)) (λx. x)", "(λz. z) (λx. x)", "E-App2")).toBe("wrong-rule/function-is-value");
    expect(claim("λx. x", "λx. x", "E-AppAbs")).toBe("no-step/no-step");
    expect(claim("x y", "x y", "E-App1")).toBe("no-step/no-step");
    expect(L.checkClaimedStep(p("x"), null as unknown as Term, "E-App1")).toMatchObject({ ok: false, problem: "not-a-term" });
  });

  it("checkClaimedStep accepts exactly the step the evaluator takes", () =>
    prop(fc.tuple(termArb, termArb, fc.constantFrom(...Object.keys(L.rules))), ([t, other, rule]) => {
      const d = L.step(t);
      if (d) expect(L.checkClaimedStep(t, d.conclusion.to, d.rule)).toEqual({ ok: true, rule: d.rule });
      expect(L.checkClaimedStep(t, other, rule).ok).toBe(!!d && d.rule === rule && L.alphaEq(d.conclusion.to, other));
    }));

  it("explainStuck points at the free variable that blocks the way", () => {
    const e = L.explainStuck(p("(λx. x) (y z)"));
    expect(e).toMatchObject({ kind: "stuck", at: p("y"), rules: [] });
    expect(e.message).toBe(
      "`(λx. x) (y z)` is stuck. The part that has to be worked on next is `y`, and no rule lets that part take a step. `y` is a variable that stands for nothing here: nothing around it says what it is. No rule lets a variable take a step by itself, and a variable is not a value.",
    );
    expect(L.explainStuck(p("λx. x"))).toMatchObject({ kind: "value" });
    expect(L.explainStuck(p("(λx. x) (λy. y)"))).toMatchObject({ kind: "steps", rules: ["E-AppAbs"] });
    expect(L.explainStuck({ tag: "app" } as Term)).toMatchObject({ kind: "not-a-term" });
  });

  it("explainStuck says stuck exactly for stuck terms", () =>
    prop(termArb, (t) => {
      const e = L.explainStuck(t);
      expect(e.kind).toBe(L.classify(t));
      if (e.kind === "stuck") expect(L.classify(e.at!)).toBe("stuck");
    }));
});
