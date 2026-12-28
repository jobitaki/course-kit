import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import katex from "katex";
import * as A from "../src/core/arith/index.ts";
import type { Term } from "../src/core/arith/index.ts";

export const termArb: fc.Arbitrary<Term> = fc.letrec<{ t: Term }>((tie) => ({
  t: fc.oneof(
    { maxDepth: 6, depthSize: "small" },
    fc.constantFrom<Term>(A.tru, A.fls, A.zero),
    tie("t").map(A.succ),
    tie("t").map(A.pred),
    tie("t").map(A.iszero),
    fc.tuple(tie("t"), tie("t"), tie("t")).map(([g, a, b]) => A.ite(g, a, b)),
  ),
})).t;

/** Replaces the subterm at preorder index `at` with `by`. */
function replaceAt(t: Term, at: number, by: Term): Term {
  if (at === 0) return by;
  if (t.tag === "succ" || t.tag === "pred" || t.tag === "iszero") return { tag: t.tag, t: replaceAt(t.t, at - 1, by) };
  if (t.tag === "if") {
    const g = A.size(t.guard);
    const a = A.size(t.thn);
    if (at <= g) return A.ite(replaceAt(t.guard, at - 1, by), t.thn, t.els);
    if (at <= g + a) return A.ite(t.guard, replaceAt(t.thn, at - 1 - g, by), t.els);
    return A.ite(t.guard, t.thn, replaceAt(t.els, at - 1 - g - a, by));
  }
  return by;
}

const p = (s: string): Term => {
  const r = A.parse(s);
  if (!r.ok) throw new Error(`${s}: ${r.message}`);
  return r.value;
};
const prop = <T,>(arb: fc.Arbitrary<T>, f: (x: T) => unknown) => fc.assert(fc.property(arb, (x) => void f(x)), { numRuns: 500 });

describe("arith: parser and printer", () => {
  it("parses the textbook's notation", () => {
    expect(p("if iszero (pred (succ 0)) then succ 0 else false")).toEqual(
      A.ite(A.iszero(A.pred(A.succ(A.zero))), A.succ(A.zero), A.fls),
    );
    expect(p("succ succ 0")).toEqual(p("succ (succ 0)"));
    expect(p("3")).toEqual(A.succ(A.succ(A.succ(A.zero))));
    expect(p("if true then 0 else if false then 0 else succ 0")).toEqual(
      A.ite(A.tru, A.zero, A.ite(A.fls, A.zero, A.succ(A.zero))),
    );
  });

  it("prints book style", () => {
    expect(A.print(p("succ succ 0"))).toBe("succ (succ 0)");
    expect(A.print(p("iszero (if true then 0 else 0)"))).toBe("iszero (if true then 0 else 0)");
    expect(A.print(p("if (if true then false else true) then 0 else succ 0"))).toBe(
      "if (if true then false else true) then 0 else succ 0",
    );
  });

  it("reports where a parse fails", () => {
    expect(A.parse("if true then 0")).toMatchObject({ ok: false, pos: 14, message: "Expected `else` but found the end of the input" });
    expect(A.parse("succ")).toMatchObject({ ok: false, pos: 4 });
    expect(A.parse("true false")).toMatchObject({ ok: false, pos: 5 });
    expect(A.parse("succ if true then 0 else 0")).toMatchObject({ ok: false, pos: 5 });
    expect(A.parse("0 + 0")).toMatchObject({ ok: false, pos: 2, message: "Unexpected character `+`" });
    expect(A.parse("true false @")).toMatchObject({ ok: false, pos: 5 });
    expect(A.parse("65")).toMatchObject({ ok: false, pos: 0, message: "Numbers above 64 are not supported here." });
    expect(A.parse("succ ".repeat(20000) + "0")).toMatchObject({ ok: false });
    expect(A.parse("(".repeat(900) + "0" + ")".repeat(900))).toMatchObject({ ok: expect.any(Boolean) });
    expect(A.parse("(0")).toMatchObject({ ok: false });
    expect(A.parse("")).toMatchObject({ ok: false, pos: 0 });
  });

  it("parse inverts print", () => prop(termArb, (t) => expect(A.parse(A.print(t))).toEqual({ ok: true, value: t })));
});

describe("arith: evaluation", () => {
  it("evaluates a worked example", () => {
    const ev = A.evaluate(p("if iszero (pred (succ 0)) then succ (pred 0) else false"));
    expect(ev.steps.map((d) => d.rule)).toEqual(["E-If", "E-If", "E-IfTrue", "E-Succ"]);
    expect(ev.steps[0]!.premises[0]!.premises[0]!.rule).toBe("E-PredSucc");
    expect(A.print(ev.final)).toBe("succ 0");
    expect(ev.outcome).toBe("value");
  });

  it("classifies values, steppers and stuck terms", () => {
    expect(A.classify(p("succ (succ 0)"))).toBe("value");
    expect(A.classify(p("pred 0"))).toBe("steps");
    expect(A.classify(p("succ true"))).toBe("stuck");
    expect(A.classify(p("if 0 then true else false"))).toBe("stuck");
    expect(A.classify(p("pred (succ (iszero 0))"))).toBe("steps");
    expect(A.classify(p("pred (succ true)"))).toBe("stuck");
  });

  it("values are normal forms (Theorem 3.5.7)", () =>
    prop(termArb, (t) => {
      if (A.isValue(t)) expect(A.step(t)).toBeNull();
    }));

  it("every step shrinks the term, so evaluation terminates (Theorem 3.5.12)", () =>
    prop(termArb, (t) => {
      const d = A.step(t);
      if (d) expect(A.size(d.conclusion.to)).toBeLessThan(A.size(t));
      const ev = A.evaluate(t);
      expect(ev.outcome).not.toBe("out-of-fuel");
      expect(ev.steps.length).toBeLessThan(A.size(t));
      expect(A.step(ev.final)).toBeNull();
    }));

  it("the trace is a chain: each step starts where the last one ended", () =>
    prop(termArb, (t) => {
      let cur = t;
      for (const d of A.evaluate(t).steps) {
        expect(d.conclusion.from).toEqual(cur);
        cur = d.conclusion.to;
      }
    }));
});

describe("arith: derivation checker", () => {
  const stepsArb = termArb.filter((t) => A.step(t) !== null);

  it("accepts every derivation the evaluator produces", () =>
    prop(stepsArb, (t) => expect(A.checkStep(A.step(t)!)).toMatchObject({ ok: true })));

  it("accepts only the evaluator's result for a given term (determinacy, Theorem 3.5.4)", () =>
    prop(fc.tuple(stepsArb, termArb, fc.constantFrom(...Object.keys(A.rules))), ([t, other, rule]) => {
      const d = A.step(t)!;
      // Any single-node or same-premise derivation from t to something else must be rejected.
      if (!A.termEq(other, d.conclusion.to)) {
        const premises = A.rules[rule]!.premises === 1 && d.premises.length === 1 ? d.premises : [];
        const v = A.checkStep({ rule, conclusion: { from: t, to: other }, premises });
        expect(v.ok).toBe(false);
      }
    }));

  it("rejects any rule other than the evaluator's at the root", () =>
    prop(fc.tuple(stepsArb, fc.constantFrom(...Object.keys(A.rules))), ([t, rule]) => {
      const d = A.step(t)!;
      if (rule !== d.rule) expect(A.checkStep({ ...d, rule }).ok).toBe(false);
    }));

  it("rejects a derivation in which any one part has been altered", () =>
    prop(fc.tuple(stepsArb, termArb, fc.nat(), fc.constantFrom("to", "premise-from", "premise-to")), ([t, other, at, where]) => {
      const d = A.step(t)!;
      const swap = (orig: Term) => {
        const m = replaceAt(orig, at % A.size(orig), other);
        return A.termEq(m, orig) ? null : m;
      };
      if (where === "to") {
        const m = swap(d.conclusion.to);
        if (m) expect(A.checkStep({ ...d, conclusion: { from: t, to: m } }).ok).toBe(false);
      } else if (d.premises[0]) {
        const pc = d.premises[0].conclusion;
        const m = swap(where === "premise-from" ? pc.from : pc.to);
        const altered = where === "premise-from" ? { from: m!, to: pc.to } : { from: pc.from, to: m! };
        // A premise about the wrong term is the fault of the node that asked for it; a premise
        // that ends somewhere wrong is at fault itself (or something above it is).
        if (m) {
          const verdict = A.checkStep({ ...d, premises: [{ ...d.premises[0], conclusion: altered }] });
          expect(verdict.ok).toBe(false);
          if (!verdict.ok && where === "premise-from") expect(verdict.path).toEqual([]);
          if (!verdict.ok && where === "premise-to") expect(verdict.path[0]).toBe(0);
        }
      }
    }));

  it("reports an unfinished derivation as incomplete and never throws", () => {
    const from = p("if iszero 0 then 0 else 0");
    const to = p("if true then 0 else 0");
    const loose = (d: unknown) => A.checkStep(d as A.StepDeriv);
    expect(loose(null)).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "E-If", conclusion: { from }, premises: [] })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "E-If", conclusion: { from, to } })).toMatchObject({ ok: false, condition: "premise-count" });
    expect(loose({ rule: "E-If", conclusion: { from, to }, premises: [undefined] })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    expect(loose({ rule: "E-If", conclusion: { from, to }, premises: [{ rule: "E-IszeroZero", conclusion: {}, premises: [] }] })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
  });

  it("no checked derivation starts from a normal form", () =>
    prop(fc.tuple(termArb.filter((t) => A.step(t) === null), termArb, fc.constantFrom(...Object.keys(A.rules))), ([t, to, rule]) => {
      const premises = A.rules[rule]!.premises === 1 ? [{ rule: "E-PredZero", conclusion: { from: A.pred(A.zero), to: A.zero }, premises: [] }] : [];
      expect(A.checkStep({ rule, conclusion: { from: t, to }, premises }).ok).toBe(false);
    }));

  it("names the first failing condition and where it is", () => {
    const leaf = (rule: string, from: string, to: string, premises: A.StepDeriv[] = []): A.StepDeriv => ({
      rule,
      conclusion: { from: p(from), to: p(to) },
      premises,
    });
    expect(A.checkStep(leaf("E-PredSucc", "pred (succ true)", "true"))).toMatchObject({
      ok: false, path: [], rule: "E-PredSucc", condition: "numeric-value",
    });
    expect(A.checkStep(leaf("E-IszeroSucc", "iszero (succ true)", "false"))).toMatchObject({ ok: false, condition: "numeric-value" });
    expect(A.checkStep(leaf("E-IfTrue", "if true then 0 else succ 0", "succ 0"))).toMatchObject({ ok: false, condition: "result" });
    expect(A.checkStep(leaf("E-IfTrue", "if iszero 0 then 0 else succ 0", "0"))).toMatchObject({ ok: false, condition: "conclusion-shape" });
    expect(A.checkStep(leaf("E-If", "if iszero 0 then 0 else 0", "if true then 0 else 0"))).toMatchObject({ ok: false, condition: "premise-count" });
    expect(A.checkStep(leaf("E-Magic", "0", "0"))).toMatchObject({ ok: false, condition: "unknown-rule" });
    expect(A.checkStep(leaf("constructor", "0", "0"))).toMatchObject({ ok: false, condition: "unknown-rule" });
    expect(
      A.checkStep(leaf("E-If", "if iszero 0 then 0 else 0", "if true then succ 0 else 0", [leaf("E-IszeroZero", "iszero 0", "true")])),
    ).toMatchObject({ ok: false, condition: "branches-unchanged" });
    expect(
      A.checkStep(leaf("E-If", "if iszero 0 then 0 else 0", "if true then 0 else 0", [leaf("E-IszeroZero", "iszero (pred 0)", "true")])),
    ).toMatchObject({ ok: false, path: [], condition: "premise-from" });
    // A premise that ends at the wrong term is blamed itself, not the step below it that copied the mistake.
    expect(
      A.checkStep(leaf("E-If", "if iszero 0 then 0 else 0", "if false then 0 else 0", [leaf("E-IszeroZero", "iszero 0", "false")])),
    ).toMatchObject({ ok: false, path: [0], rule: "E-IszeroZero", condition: "result" });
    // The premise is right and the step below it does not follow from it.
    expect(
      A.checkStep(leaf("E-If", "if iszero 0 then 0 else 0", "if false then 0 else 0", [leaf("E-IszeroZero", "iszero 0", "true")])),
    ).toMatchObject({
      ok: false, path: [], rule: "E-If", condition: "premise-to",
      message: "The step above the line ends at `true`, so below the line the test must become `true`. It becomes `false`.",
    });
    // The root is fine; the fault is in the premise's premise.
    expect(
      A.checkStep(
        leaf("E-If", "if iszero (pred (succ true)) then 0 else 0", "if iszero true then 0 else 0", [
          leaf("E-IsZero", "iszero (pred (succ true))", "iszero true", [leaf("E-PredSucc", "pred (succ true)", "true")]),
        ]),
      ),
    ).toMatchObject({ ok: false, path: [0, 0], rule: "E-PredSucc", condition: "numeric-value" });
  });

  it("every rule's TeX renders", () => {
    for (const r of Object.values(A.rules)) expect(() => katex.renderToString(r.tex, { throwOnError: true })).not.toThrow();
  });
});

describe("arith: a wrong rule is reported before its premises are looked at", () => {
  const blank = null as unknown as A.StepDeriv;
  it("a rule with a premise that does not fit the term fails at the root, whatever is above the line", () => {
    const c = { from: p("pred 0"), to: p("0") };
    for (const premises of [[], [blank], [{ rule: "", conclusion: c, premises: [] }], [blank, blank]])
      expect(A.checkStep({ rule: "E-If", conclusion: c, premises }), JSON.stringify(premises)).toMatchObject({ ok: false, path: [], rule: "E-If", condition: "conclusion-shape" });
    // The right side is part of the conclusion too.
    expect(A.checkStep({ rule: "E-Succ", conclusion: { from: p("succ (pred 0)"), to: p("0") }, premises: [blank] })).toMatchObject({ path: [], condition: "result-shape" });
    expect(A.checkStep({ rule: "E-If", conclusion: { from: p("if pred 0 then 0 else true"), to: p("if 0 then true else 0") }, premises: [] })).toMatchObject({
      path: [],
      condition: "branches-unchanged",
    });
  });
  it("a rule that fits is then asked for its premises as before", () => {
    const c = { from: p("succ (pred 0)"), to: p("succ 0") };
    expect(A.checkStep({ rule: "E-Succ", conclusion: c, premises: [] })).toMatchObject({ path: [], condition: "premise-count" });
    expect(A.checkStep({ rule: "E-Succ", conclusion: c, premises: [blank] })).toMatchObject({ path: [0], condition: "incomplete" });
    // A rule without premises is judged on its conclusion even with something stray above it.
    const stray = { rule: "E-PredZero", conclusion: { from: p("pred 0"), to: p("0") }, premises: [] };
    expect(A.checkStep({ rule: "E-PredZero", conclusion: { from: p("pred (succ 0)"), to: p("0") }, premises: [stray] })).toMatchObject({ path: [], condition: "conclusion-shape" });
    expect(A.checkStep({ rule: "E-PredZero", conclusion: { from: p("pred 0"), to: p("0") }, premises: [stray] })).toMatchObject({ path: [], condition: "premise-count" });
  });
  it("blanking the premises of a sound derivation never blames its root rule", () =>
    prop(termArb.filter((t) => A.step(t) !== null), (t) => {
      const d = A.step(t)!;
      const v = A.checkStep({ ...d, premises: d.premises.map(() => blank) });
      expect(v.ok).toBe(d.premises.length === 0);
      if (!v.ok) expect(v).toMatchObject({ path: [0], condition: "incomplete" });
    }));
});

describe("arith: rule groups, claimed steps, stuck terms", () => {
  it("every rule says which group it belongs to and what kind of rule it is", () => {
    for (const r of Object.values(A.rules)) {
      expect(r.feature, r.name).toBe(r.name.startsWith("E-If") ? "bool" : "nat");
      expect(r.kind, r.name).toBe(r.premises === 0 ? "computation" : "congruence");
    }
  });

  it("checkClaimedStep tells a wrong rule from a wrong result", () => {
    const claim = (from: string, to: string, rule: string) => {
      const v = A.checkClaimedStep(p(from), p(to), rule);
      return v.ok ? "ok" : `${v.problem}/${v.condition}`;
    };
    expect(claim("pred 0", "0", "E-PredZero")).toBe("ok");
    expect(claim("if iszero 0 then 0 else true", "if true then 0 else true", "E-If")).toBe("ok");
    expect(claim("pred 0", "true", "E-PredZero")).toBe("wrong-result/result");
    expect(claim("if iszero 0 then 0 else true", "if false then 0 else true", "E-If")).toBe("wrong-result/premise-to");
    expect(claim("pred (succ 0)", "0", "E-PredZero")).toBe("wrong-rule/conclusion-shape");
    expect(claim("pred 0", "0", "E-Pred")).toBe("wrong-rule/wrong-rule");
    expect(claim("pred 0", "0", "E-If")).toBe("wrong-rule/conclusion-shape");
    expect(claim("0", "0", "E-PredZero")).toBe("no-step/no-step");
    expect(claim("succ true", "0", "E-Succ")).toBe("no-step/no-step");
    expect(claim("pred 0", "0", "E-Nope")).toBe("unknown-rule/unknown-rule");
    expect(A.checkClaimedStep(p("pred 0"), { tag: "succ" } as Term, "E-PredZero")).toMatchObject({ ok: false, problem: "not-a-term" });
    const wrong = A.checkClaimedStep(p("pred 0"), p("true"), "E-PredZero");
    if (!wrong.ok) expect(wrong.message).toBe("After this step the right side should be `0`. It is `true`.");
  });

  it("checkClaimedStep agrees with the evaluator on every term", () =>
    prop(fc.tuple(termArb, termArb, fc.constantFrom(...Object.keys(A.rules))), ([t, other, rule]) => {
      const d = A.step(t);
      const right = d ? A.checkClaimedStep(t, d.conclusion.to, d.rule) : null;
      if (d) expect(right).toEqual({ ok: true, rule: d.rule });
      const v = A.checkClaimedStep(t, other, rule);
      // A claim is right exactly when it names the rule and the result of the one step the term takes.
      expect(v.ok).toBe(!!d && d.rule === rule && A.termEq(d.conclusion.to, other));
      if (!v.ok) expect(v.problem).toBe(!d ? "no-step" : d.rule !== rule ? "wrong-rule" : "wrong-result");
    }));

  it("explainStuck names the part that cannot go on and the rules that were closest", () => {
    const e = A.explainStuck(p("pred true"));
    expect(e).toMatchObject({ kind: "stuck", at: p("pred true"), rules: ["E-PredZero", "E-PredSucc", "E-Pred"] });
    expect(e.message).toBe(
      "`pred true` is stuck: it is not a finished answer, and no rule lets it take a step. E-PredZero needs `0` inside the `pred`, and E-PredSucc needs `succ` of a number there. E-Pred needs the part inside to take a step. Here the part inside is `true`: it is a value, so it cannot step, and it is not a number.",
    );
    expect(A.explainStuck(p("if succ (iszero true) then 0 else 0"))).toMatchObject({ kind: "stuck", at: p("iszero true"), rules: ["E-IszeroZero", "E-IszeroSucc", "E-IsZero"] });
    expect(A.explainStuck(p("if 0 then 0 else 0"))).toMatchObject({ kind: "stuck", rules: ["E-IfTrue", "E-IfFalse", "E-If"] });
    expect(A.explainStuck(p("succ true"))).toMatchObject({ kind: "stuck", rules: ["E-Succ"] });
    expect(A.explainStuck(p("succ 0"))).toMatchObject({ kind: "value", at: null });
    expect(A.explainStuck(p("pred 0"))).toMatchObject({ kind: "steps", rules: ["E-PredZero"] });
    expect(A.explainStuck({ tag: "pred" } as Term)).toMatchObject({ kind: "not-a-term" });
  });

  it("explainStuck says stuck exactly for stuck terms, and blames a stuck part of the term", () =>
    prop(termArb, (t) => {
      const e = A.explainStuck(t);
      expect(e.kind).toBe(A.classify(t));
      expect(e.message).not.toMatch(/undefined/);
      if (e.kind === "stuck") {
        expect(A.classify(e.at!)).toBe("stuck");
        if (A.print(e.at!).length <= 160) expect(e.message).toContain(A.print(e.at!));
        else expect(e.message).toContain(" … ");
        for (const r of e.rules) expect(A.rules[r], r).toBeDefined();
      }
    }));
});
