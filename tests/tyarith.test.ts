import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import katex from "katex";
import * as T from "../src/core/tyarith/index.ts";
import type { Term, Type, TypingDeriv } from "../src/core/tyarith/index.ts";
import { Choices, choicesArb, prop } from "../testing/support/choices";

/** Any term, typable or not. */
const termArb: fc.Arbitrary<Term> = fc.letrec<{ t: Term }>((tie) => ({
  t: fc.oneof(
    { maxDepth: 6, depthSize: "small" },
    fc.constantFrom<Term>(T.tru, T.fls, T.zero),
    tie("t").map(T.succ),
    tie("t").map(T.pred),
    tie("t").map(T.iszero),
    fc.tuple(tie("t"), tie("t"), tie("t")).map(([g, a, b]) => T.ite(g, a, b)),
  ),
})).t;

const typeArb = fc.constantFrom<Type>(T.Bool, T.Nat);

/** Builds a term of the wanted type by construction: every option listed has that type. */
function wellTyped(c: Choices, ty: Type, depth: number): Term {
  const leaf = () => (ty.tag === "Nat" ? T.zero : c.of([T.tru, T.fls]));
  if (depth <= 0) return leaf();
  const sub = (want: Type) => wellTyped(c, want, depth - 1);
  const options: (() => Term)[] = [leaf, () => T.ite(sub(T.Bool), sub(ty), sub(ty))];
  if (ty.tag === "Nat") options.push(() => T.succ(sub(T.Nat)), () => T.pred(sub(T.Nat)));
  else options.push(() => T.iszero(sub(T.Nat)));
  return c.of(options)();
}
const typedArb = fc.tuple(choicesArb, typeArb).map(([nums, ty]) => ({ ty, t: wellTyped(new Choices(nums), ty, 6) }));

/** An independent, direct typechecker to compare against. */
function reference(t: Term): Type | null {
  switch (t.tag) {
    case "true":
    case "false":
      return T.Bool;
    case "zero":
      return T.Nat;
    case "succ":
    case "pred":
      return reference(t.t)?.tag === "Nat" ? T.Nat : null;
    case "iszero":
      return reference(t.t)?.tag === "Nat" ? T.Bool : null;
    case "if": {
      const a = reference(t.thn);
      const b = reference(t.els);
      return reference(t.guard)?.tag === "Bool" && a && b && a.tag === b.tag ? a : null;
    }
  }
}

const p = (s: string): Term => {
  const r = T.parse(s);
  if (!r.ok) throw new Error(`${s}: ${r.message}`);
  return r.value;
};
const derive = (s: string): TypingDeriv => {
  const r = T.typeOf(p(s));
  if (!r.ok) throw new Error(`${s}: ${r.message}`);
  return r.deriv;
};
const other = (ty: Type): Type => (ty.tag === "Bool" ? T.Nat : T.Bool);

/** Every node of a derivation with the path to it. */
function nodes<J>(d: { premises: unknown[] }, path: number[] = []): number[][] {
  return [path, ...d.premises.flatMap((q, i) => nodes<J>(q as { premises: unknown[] }, [...path, i]))];
}
/** A copy of the derivation with the node at `path` replaced by `f(node)`. */
function alterAt(d: TypingDeriv, path: number[], f: (n: TypingDeriv) => TypingDeriv): TypingDeriv {
  if (path.length === 0) return f(d);
  return { ...d, premises: d.premises.map((q, i) => (i === path[0] ? alterAt(q, path.slice(1), f) : q)) };
}

describe("tyarith: types", () => {
  it("parses and prints the two types", () => {
    expect(T.parseType("Bool")).toEqual({ ok: true, value: T.Bool });
    expect(T.parseType("  Nat ")).toEqual({ ok: true, value: T.Nat });
    expect(T.printType(T.Nat)).toBe("Nat");
    expect(T.typeEq(T.Nat, T.Nat)).toBe(true);
    expect(T.typeEq(T.Nat, T.Bool)).toBe(false);
  });

  it("reports where a type fails to parse", () => {
    expect(T.parseType("")).toMatchObject({ ok: false, pos: 0, message: expect.stringContaining("`Bool` or `Nat`") });
    expect(T.parseType("bool")).toMatchObject({ ok: false, pos: 0 });
    expect(T.parseType("Nat Nat")).toMatchObject({ ok: false, pos: 4, message: "Expected the end of the type but found `Nat`" });
    expect(T.parseType("Nat → Nat")).toMatchObject({ ok: false, pos: 4, message: "Unexpected character `→`" });
    expect(T.parseType("N".repeat(5000))).toMatchObject({ ok: false });
  });

  it("parse inverts print", () => prop(typeArb, (ty) => expect(T.parseType(T.printType(ty))).toEqual({ ok: true, value: ty })));
});

describe("tyarith: typeOf", () => {
  it("gives the type and the whole derivation", () => {
    const r = T.typeOf(p("if iszero 0 then succ 0 else pred 0"));
    expect(r).toMatchObject({ ok: true, type: T.Nat });
    if (!r.ok) return;
    expect(r.deriv.rule).toBe("T-If");
    expect(r.deriv.premises.map((d) => d.rule)).toEqual(["T-IsZero", "T-Succ", "T-Pred"]);
    expect(r.deriv.premises.map((d) => T.printTyping(d.conclusion))).toEqual(["iszero 0 : Bool", "succ 0 : Nat", "pred 0 : Nat"]);
    expect(r.deriv.premises[0]!.premises[0]).toEqual({ rule: "T-Zero", conclusion: { term: T.zero, type: T.Nat }, premises: [] });
    expect(T.typeOf(p("iszero (pred 2)"))).toMatchObject({ ok: true, type: T.Bool });
  });

  it("names the subterm, rule and condition where typing fails", () => {
    expect(T.typeOf(p("if 0 then true else false"))).toMatchObject({
      ok: false, rule: "T-If", condition: "test-is-bool", path: [],
      message: "The test of a conditional must have type `Bool`, because it has to come out `true` or `false`. Here the test `0` has type `Nat`.",
    });
    expect(T.typeOf(p("if true then 0 else false"))).toMatchObject({
      ok: false, rule: "T-If", condition: "branches-agree", message: expect.stringContaining("the then part `0` has type `Nat` but the else part `false` has type `Bool`"),
    });
    expect(T.typeOf(p("succ true"))).toMatchObject({ ok: false, rule: "T-Succ", condition: "argument-is-nat", message: expect.stringContaining("`true` has type `Bool`") });
    expect(T.typeOf(p("pred false"))).toMatchObject({ ok: false, rule: "T-Pred", condition: "argument-is-nat" });
    expect(T.typeOf(p("iszero (iszero 0)"))).toMatchObject({ ok: false, rule: "T-IsZero", condition: "argument-is-nat", term: p("iszero (iszero 0)") });
    // The innermost, leftmost fault is the one reported, with the path to it.
    expect(T.typeOf(p("if true then succ (pred true) else iszero false"))).toMatchObject({
      ok: false, rule: "T-Pred", term: p("pred true"), path: [1, 0],
    });
    // A term can evaluate without trouble and still have no type (the rules are cautious).
    expect(T.evaluate(p("if true then 0 else false")).outcome).toBe("value");
  });

  it("never throws, even on something that is not a term", () => {
    expect(T.typeOf(undefined as unknown as Term)).toMatchObject({ ok: false, condition: "no-rule" });
    expect(T.typeOf({ tag: "constructor" } as unknown as Term)).toMatchObject({ ok: false, condition: "no-rule" });
  });

  it("agrees with a direct typechecker on every term", () =>
    prop(termArb, (t) => {
      const r = T.typeOf(t);
      const want = reference(t);
      expect(r.ok).toBe(want !== null);
      if (r.ok) expect(r.type).toEqual(want);
    }));

  it("the generator of well-typed terms hits its target type and uses every rule", async () => {
    await prop(typedArb, ({ ty, t }) => expect(T.typeOf(t)).toMatchObject({ ok: true, type: ty }));
    const used = new Set<string>();
    const walk = (d: TypingDeriv) => void (used.add(d.rule), d.premises.forEach(walk));
    for (const { t } of await fc.sample(typedArb, { numRuns: 300 })) {
      const r = T.typeOf(t);
      if (r.ok) walk(r.deriv);
    }
    expect([...used].sort()).toEqual(Object.keys(T.typingRules).sort());
  });
});

describe("tyarith: safety", () => {
  it("progress: a well-typed term is a value or can step (Theorem 8.3.2)", () =>
    prop(typedArb, ({ t }) => expect(T.isValue(t) || T.step(t) !== null).toBe(true)));

  it("preservation: a step keeps the type (Theorem 8.3.3)", () =>
    prop(typedArb, ({ ty, t }) => {
      const d = T.step(t);
      if (d) expect(T.typeOf(d.conclusion.to)).toMatchObject({ ok: true, type: ty });
    }));

  it("so a well-typed term never gets stuck, and ends as a value of the right kind", () =>
    prop(typedArb, ({ ty, t }) => {
      const ev = T.evaluate(t);
      expect(ev.outcome).toBe("value");
      for (const d of ev.steps) expect(T.typeOf(d.conclusion.to)).toMatchObject({ ok: true, type: ty });
      // Canonical forms (Lemma 8.3.1).
      if (ty.tag === "Nat") expect(T.isNumeric(ev.final)).toBe(true);
      else expect(["true", "false"]).toContain(ev.final.tag);
    }));

  it("stuck terms have no type", () =>
    prop(termArb, (t) => {
      if (T.classify(t) === "stuck") expect(T.typeOf(t).ok).toBe(false);
    }));
});

describe("tyarith: typing derivation checker", () => {
  const ruleArb = fc.constantFrom(...Object.keys(T.typingRules));

  it("accepts every derivation typeOf builds, one node per subterm", () =>
    prop(typedArb, ({ t }) => {
      const r = T.typeOf(t);
      expect(r.ok && T.checkTyping(r.deriv)).toEqual({ ok: true, nodes: T.size(t) });
    }));

  it("uniqueness of types: no rule gives a term a second type (Theorem 8.2.4)", () =>
    prop(fc.tuple(typedArb, ruleArb), ([{ ty, t }, rule]) => {
      const r = T.typeOf(t);
      if (!r.ok) return;
      expect(T.checkTyping({ ...r.deriv, rule, conclusion: { term: t, type: other(ty) } }).ok).toBe(false);
      if (rule !== r.deriv.rule) expect(T.checkTyping({ ...r.deriv, rule }).ok).toBe(false);
    }));

  it("gives no derivation at all to a term typeOf rejects", () =>
    prop(fc.tuple(termArb, typeArb, ruleArb), ([t, ty, rule]) => {
      const r = T.typeOf(t);
      if (r.ok || r.path.length > 0) return;
      // The fault is at the root: whatever type is claimed, with honest premises, it is refused.
      const premises = (t.tag === "if" ? [t.guard, t.thn, t.els] : "t" in t ? [t.t] : []).map((s) => T.typeOf(s)).flatMap((x) => (x.ok ? [x.deriv] : []));
      expect(T.checkTyping({ rule, conclusion: { term: t, type: ty }, premises }).ok).toBe(false);
    }));

  it("rejects a derivation in which any one part has been altered", () =>
    prop(
      fc.tuple(typedArb, termArb, fc.nat(), ruleArb, fc.constantFrom("type", "rule", "term", "premise-term", "drop-premise")),
      ([{ t }, stray, at, rule, where]) => {
        const r = T.typeOf(t);
        if (!r.ok) return;
        const paths = nodes(r.deriv);
        const path = paths[at % paths.length]!;
        let changed = true;
        const altered = alterAt(r.deriv, path, (n) => {
          if (where === "type") return { ...n, conclusion: { ...n.conclusion, type: other(n.conclusion.type) } };
          if (where === "rule" && rule !== n.rule) return { ...n, rule };
          if (where === "term" && !T.termEq(stray, n.conclusion.term)) return { ...n, conclusion: { ...n.conclusion, term: stray } };
          if (where === "premise-term" && n.premises[0] && !T.termEq(stray, n.premises[0].conclusion.term))
            return { ...n, premises: n.premises.map((q, i) => (i === 0 ? { ...q, conclusion: { ...q.conclusion, term: stray } } : q)) };
          if (where === "drop-premise" && n.premises.length) return { ...n, premises: n.premises.slice(1) };
          changed = false;
          return n;
        });
        if (changed) expect(T.checkTyping(altered).ok).toBe(false);
      },
    ));

  it("names the first failing condition and where it is", () => {
    const node = (rule: string, term: string, type: Type, premises: TypingDeriv[] = []): TypingDeriv => ({ rule, conclusion: { term: p(term), type }, premises });
    const zero = node("T-Zero", "0", T.Nat);
    const tru = node("T-True", "true", T.Bool);
    expect(T.checkTyping(node("T-True", "true", T.Nat))).toMatchObject({
      ok: false, path: [], rule: "T-True", condition: "result-type",
      message: "T-True gives `true` the type `Bool`. The statement below the line says `Nat`.",
    });
    expect(T.checkTyping(node("T-True", "false", T.Bool))).toMatchObject({ ok: false, condition: "conclusion-shape" });
    expect(T.checkTyping(node("T-Succ", "succ 0", T.Nat))).toMatchObject({
      ok: false, condition: "premise-count", message: "T-Succ needs one statement above its line (its premise), but this one has none.",
    });
    expect(T.checkTyping(node("T-Succ", "succ 0", T.Nat, [tru]))).toMatchObject({
      ok: false, path: [], condition: "premise-term",
      message: "The statement above the line must give a type to the part after `succ`, which is `0`. It is about `true`.",
    });
    // The premise claims a wrong type: the rule above fails first at the root, on what it was told.
    expect(T.checkTyping(node("T-Succ", "succ true", T.Nat, [tru]))).toMatchObject({ ok: false, path: [], condition: "argument-is-nat" });
    expect(T.checkTyping(node("T-Succ", "succ true", T.Nat, [node("T-True", "true", T.Nat)]))).toMatchObject({
      ok: false, path: [0], rule: "T-True", condition: "result-type",
    });
    expect(T.checkTyping(node("T-If", "if 0 then 0 else 0", T.Nat, [zero, zero, zero]))).toMatchObject({ ok: false, condition: "test-is-bool" });
    expect(T.checkTyping(node("T-If", "if true then 0 else true", T.Nat, [tru, zero, tru]))).toMatchObject({ ok: false, condition: "branches-agree" });
    expect(T.checkTyping(node("T-If", "if true then 0 else 0", T.Bool, [tru, zero, zero]))).toMatchObject({ ok: false, condition: "result-type" });
    expect(T.checkTyping(node("T-If", "if true then 0 else 0", T.Nat, [tru, zero, tru]))).toMatchObject({
      ok: false, condition: "premise-term", message: expect.stringContaining("The third statement above the line must give a type to the else part"),
    });
    expect(T.checkTyping(node("T-IsZero", "iszero 0", T.Nat, [zero]))).toMatchObject({ ok: false, condition: "result-type" });
    expect(T.checkTyping(node("T-Magic", "0", T.Nat))).toMatchObject({ ok: false, condition: "unknown-rule" });
    expect(T.checkTyping(node("E-Succ", "0", T.Nat))).toMatchObject({ ok: false, condition: "unknown-rule" });
    expect(T.checkTyping(derive("if iszero 0 then 0 else pred 0"))).toEqual({ ok: true, nodes: 6 });
  });

  it("reports an unfinished derivation as incomplete and never throws", () => {
    const loose = (d: unknown) => T.checkTyping(d as TypingDeriv);
    const term = p("succ 0");
    expect(loose(null)).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({})).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "T-Succ", conclusion: { term }, premises: [] })).toMatchObject({
      ok: false, condition: "incomplete", message: "This statement is not filled in yet. Write the term and the type it is claimed to have.",
    });
    expect(loose({ rule: "T-Succ", conclusion: { type: T.Nat }, premises: [] })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "T-Succ", conclusion: { term, type: T.Nat } })).toMatchObject({ ok: false, condition: "premise-count" });
    expect(loose({ rule: "T-Succ", conclusion: { term, type: T.Nat }, premises: [undefined] })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    expect(loose({ rule: "T-Succ", conclusion: { term, type: T.Nat }, premises: [{ rule: "T-Zero", conclusion: {}, premises: [] }] })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    expect(loose({ rule: "", conclusion: { term, type: T.Nat }, premises: [] })).toMatchObject({ ok: false, condition: "incomplete" });
    // Filled in with things that are not terms or types at all.
    expect(loose({ rule: "T-Succ", conclusion: { term: "succ 0", type: "Nat" }, premises: [{ rule: "T-Zero", conclusion: { term: 0, type: 1 }, premises: [] }] }).ok).toBe(false);
    expect(loose({ rule: "T-If", conclusion: { term: { tag: "if" }, type: T.Nat }, premises: [1, 2, 3].map(() => ({ rule: "T-Zero", conclusion: { term: {}, type: {} }, premises: [] })) }).ok).toBe(false);
  });

  it("every rule has a section and a summary, and its TeX renders", () => {
    expect(Object.keys(T.typingRules)).toEqual(["T-True", "T-False", "T-If", "T-Zero", "T-Succ", "T-Pred", "T-IsZero"]);
    for (const r of Object.values(T.typingRules)) {
      expect(r.section).toMatch(/^§8\.2, Figure 8-[12]$/);
      expect(r.summary.length).toBeGreaterThan(20);
      expect(() => katex.renderToString(r.tex, { throwOnError: true })).not.toThrow();
    }
  });
});

describe("tyarith: wrong rules, rule groups, half-built statements", () => {
  it("a rule that does not fit the term is reported at the root while the premises are blank", () => {
    const blank = null as unknown as TypingDeriv;
    const c = { term: p("0"), type: T.Nat };
    for (const premises of [[], [blank], [blank, blank, blank]])
      expect(T.checkTyping({ rule: "T-If", conclusion: c, premises })).toMatchObject({ ok: false, path: [], rule: "T-If", condition: "conclusion-shape" });
    expect(T.checkTyping({ rule: "T-Succ", conclusion: { term: p("succ 0"), type: T.Nat }, premises: [] })).toMatchObject({ path: [], condition: "premise-count" });
    expect(T.checkTyping({ rule: "T-Succ", conclusion: { term: p("succ 0"), type: T.Nat }, premises: [blank] })).toMatchObject({ path: [0], condition: "incomplete" });
  });

  it("every typing rule says which group it belongs to and what kind of rule it is", () => {
    for (const r of Object.values(T.typingRules)) {
      expect(r.feature, r.name).toBe(["T-True", "T-False", "T-If"].includes(r.name) ? "bool" : "nat");
      expect(r.kind, r.name).toBe(r.premises === 0 ? "axiom" : "inference");
    }
  });

  it("printers and typeOf cope with a half-built statement", () => {
    expect(T.printTyping({ term: { tag: "succ" }, type: undefined } as unknown as T.Typing)).toBe("succ ? : ?");
    expect(T.printTyping(null as unknown as T.Typing)).toBe("? : ?");
    expect(T.printType({ tag: "Arrow" } as unknown as Type)).toBe("?");
    expect(T.typeOf({ tag: "if", guard: p("true") } as unknown as Term)).toMatchObject({ ok: false, condition: "no-rule" });
  });
});
