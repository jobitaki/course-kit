import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import katex from "katex";
import * as A from "../src/core/arith/index.ts";
import * as L from "../src/core/lambda/index.ts";
import * as S from "../src/core/simple/index.ts";
import type { StepDeriv, Term, TypingDeriv } from "../src/core/simple/index.ts";
import { Choices, choicesArb, prop } from "../testing/support/choices";
import {
  NAMES,
  alterAt,
  asMap,
  closedArb,
  ctxArb,
  nameArb,
  nodes,
  openArb,
  other,
  p,
  pc,
  pt,
  reference,
  replaceAt,
  sigmaArb,
  sigmaMap,
  someType,
  stateArb,
  termArb,
  typeArb,
  typingAfter,
  wellTyped,
} from "../testing/support/simpleGen";

const derive = (ctx: string, s: string): TypingDeriv => {
  const r = S.typeOf(pc(ctx), p(s));
  if (!r.ok) throw new Error(`${s}: ${r.message}`);
  return r.deriv;
};
/** The contexts in which the typing rule for `t` types each of its immediate subterms. */
function childCtxs(ctx: S.Ctx, t: Term, storeTyping: S.StoreTyping = []): S.Ctx[] {
  const typeIn = (x: Term) => {
    const r = S.typeOf(ctx, x, { storeTyping });
    return r.ok ? r.type : null;
  };
  if (t.tag === "abs") return [S.extend(ctx, t.param, t.type)];
  if (t.tag === "let") {
    const bound = typeIn(t.bound);
    return [ctx, bound ? S.extend(ctx, t.name, bound) : ctx];
  }
  if (t.tag === "case") {
    const whole = typeIn(t.scrut);
    return whole?.tag === "Sum" ? [ctx, S.extend(ctx, t.lname, whole.left), S.extend(ctx, t.rname, whole.right)] : [ctx, ctx, ctx];
  }
  return S.children(t).map(() => ctx);
}
/** Parses with locations allowed: generated terms may mention `l0`, `l1`, `l2`. */
const reparse = (src: string) => S.parse(src, { locations: true });

const sameSet = (a: Set<string>, b: Set<string>) => expect([...a].sort()).toEqual([...b].sort());

// ---------------------------------------------------------------------------

describe("simple: types and contexts", () => {
  it("the arrow associates to the right", () => {
    expect(pt("Nat→Nat→Bool")).toEqual(S.arrow(S.Nat, S.arrow(S.Nat, S.Bool)));
    expect(pt("(Nat -> Nat) -> Bool")).toEqual(S.arrow(S.arrow(S.Nat, S.Nat), S.Bool));
    expect(pt("((Nat))")).toEqual(S.Nat);
    expect(S.printType(pt("(Nat→Nat)→(Bool→Nat)"))).toBe("(Nat→Nat)→Bool→Nat");
    expect(S.printType(pt("(Nat→Nat)→Bool"), { ascii: true })).toBe("(Nat->Nat)->Bool");
  });

  it("reports where a type fails to parse", () => {
    expect(S.parseType("")).toMatchObject({ ok: false, pos: 0, message: expect.stringContaining("Expected a type") });
    expect(S.parseType("Nat →")).toMatchObject({ ok: false, pos: 5 });
    expect(S.parseType("Nat Nat")).toMatchObject({ ok: false, pos: 4, message: "Expected the end of the type but found `Nat`" });
    expect(S.parseType("(Nat→Bool")).toMatchObject({ ok: false, pos: 9 });
    expect(S.parseType("nat")).toMatchObject({ ok: false, pos: 0 });
    expect(S.parseType("Nat => Nat")).toMatchObject({ ok: false, pos: 4, message: "The arrow in a function type is written `→` or `->`, not `=>`." });
    expect(S.parseType("Nat - Nat")).toMatchObject({ ok: false, pos: 4, message: "Unexpected character `-`" });
    expect(S.parseType("(".repeat(900) + "Nat" + ")".repeat(900))).toMatchObject({ ok: expect.any(Boolean) });
  });

  it("type equality is structural", () =>
    prop(fc.tuple(typeArb, typeArb), ([a, b]) => {
      expect(S.typeEq(a, a)).toBe(true);
      expect(S.typeEq(a, b)).toBe(JSON.stringify(a) === JSON.stringify(b));
      expect(S.typeEq(a, other(a))).toBe(false);
      expect(S.typeEq(a, other(a, true))).toBe(false);
    }));

  it("parseType inverts printType, in both spellings", () =>
    prop(typeArb, (ty) => {
      expect(S.parseType(S.printType(ty))).toEqual({ ok: true, value: ty });
      expect(S.parseType(S.printType(ty, { ascii: true }))).toEqual({ ok: true, value: ty });
    }));

  it("reads and prints contexts", () => {
    expect(pc("x:Bool, f:Nat→Nat")).toEqual([{ name: "x", type: S.Bool }, { name: "f", type: S.arrow(S.Nat, S.Nat) }]);
    expect(pc("")).toEqual([]);
    expect(pc("   ")).toEqual([]);
    expect(pc("∅")).toEqual([]);
    expect(S.printContext(pc("x : Bool,f:Nat->Nat"))).toBe("x:Bool, f:Nat→Nat");
    expect(S.printContext([])).toBe("∅");
    expect(S.printContext([], { ascii: true })).toBe("empty");
    expect(S.parseContext("x:Bool,")).toMatchObject({ ok: false, pos: 7 });
    expect(S.parseContext("x")).toMatchObject({ ok: false, pos: 1, message: expect.stringContaining("the type of `x`") });
    expect(S.parseContext("x:Bool y:Nat")).toMatchObject({ ok: false, pos: 7, message: "Put a comma between the entries of the list, before `y`." });
    expect(S.parseContext("if:Bool")).toMatchObject({ ok: false, pos: 0 });
    // `∅, x:Nat` is the book's way of writing a one-entry context.
    expect(pc("∅, x:Nat")).toEqual([{ name: "x", type: S.Nat }]);
    expect(S.parseContext("∅ x:Nat")).toMatchObject({ ok: false, pos: 2 });
    expect(S.parseContext("Nat:Nat")).toMatchObject({ ok: false, pos: 0, message: expect.stringContaining("is the name of a type") });
  });

  it("parseContext inverts printContext, in both spellings", () =>
    prop(ctxArb, (ctx) => {
      expect(S.parseContext(S.printContext(ctx))).toEqual({ ok: true, value: ctx });
      expect(S.parseContext(S.printContext(ctx, { ascii: true }))).toEqual({ ok: true, value: ctx });
    }));

  it("a later binding hides an earlier one, and contexts are compared by what they give each variable", () => {
    const ctx = pc("x:Bool, y:Nat, x:Nat");
    expect(S.lookup(ctx, "x")).toEqual(S.Nat);
    expect(S.lookup(ctx, "y")).toEqual(S.Nat);
    expect(S.lookup(ctx, "z")).toBeNull();
    expect(S.ctxEq(ctx, pc("y:Nat, x:Nat"))).toBe(true);
    expect(S.ctxEq(ctx, pc("x:Nat, y:Nat"))).toBe(true);
    expect(S.ctxEq(ctx, pc("x:Nat, y:Nat, x:Bool"))).toBe(false);
    expect(S.ctxEq(ctx, pc("x:Nat"))).toBe(false);
    expect(S.ctxEq(pc("x:Nat"), ctx)).toBe(false);
    expect(S.ctxEq(pc("f:Nat→Nat"), pc("f:Bool→Nat"))).toBe(false);
    expect(S.ctxEq([], [])).toBe(true);
  });

  it("ctxEq is exactly: same lookup for every name", () =>
    prop(fc.tuple(ctxArb, ctxArb), ([a, b]) => {
      const same = NAMES.every((x) => JSON.stringify(S.lookup(a, x)) === JSON.stringify(S.lookup(b, x)));
      expect(S.ctxEq(a, b)).toBe(same);
      expect(S.ctxEq(a, [...a].reverse().filter((bind, i, all) => all.findIndex((o) => o.name === bind.name) === i))).toBe(true);
    }));
});

describe("simple: parser and printer", () => {
  it("follows the conventions of the two smaller languages", () => {
    expect(p("λx:Nat. λf:Nat→Nat. f x x")).toEqual(
      S.lam("x", S.Nat, S.lam("f", S.arrow(S.Nat, S.Nat), S.app(S.app(S.v("f"), S.v("x")), S.v("x")))),
    );
    expect(p("lambda x:Bool. x")).toEqual(p("\\x:Bool. x"));
    expect(p("lambda x:Nat->Nat. x")).toEqual(p("λx:Nat→Nat. x"));
    expect(p("(λx:Bool. x) λy:Bool. y")).toEqual(S.app(S.lam("x", S.Bool, S.v("x")), S.lam("y", S.Bool, S.v("y"))));
    expect(p("succ succ 0")).toEqual(p("succ (succ 0)"));
    expect(p("2")).toEqual(S.succ(S.succ(S.zero)));
    expect(p("f 1 true")).toEqual(S.app(S.app(S.v("f"), S.succ(S.zero)), S.tru));
    expect(p("if f x then g y else h z")).toEqual(S.ite(S.app(S.v("f"), S.v("x")), S.app(S.v("g"), S.v("y")), S.app(S.v("h"), S.v("z"))));
    // A function body and an else part both run on as far to the right as they can.
    expect(p("λx:Bool. if x then 0 else f x")).toEqual(S.lam("x", S.Bool, S.ite(S.v("x"), S.zero, S.app(S.v("f"), S.v("x")))));
    expect(p("iszero (f x)")).toEqual(S.iszero(S.app(S.v("f"), S.v("x"))));
    expect(p("(succ f) x")).toEqual(S.app(S.succ(S.v("f")), S.v("x")));
    expect(p("f (succ x)")).toEqual(S.app(S.v("f"), S.succ(S.v("x"))));
  });

  it("asks for parentheses where `succ f x` could be read two ways", () => {
    expect(S.parse("succ f x")).toMatchObject({ ok: false, pos: 7, message: expect.stringContaining("`succ (f x)`") });
    expect(S.parse("iszero pred f x")).toMatchObject({ ok: false, pos: 14, message: expect.stringContaining("`iszero` takes one argument") });
    expect(S.parse("pred x λy:Nat. y")).toMatchObject({ ok: false, pos: 7 });
    expect(S.parse("f succ x")).toMatchObject({ ok: false, pos: 2, message: expect.stringContaining("`f (succ x)`") });
    expect(S.parse("f if x then y else z")).toMatchObject({ ok: false, pos: 2, message: expect.stringContaining("needs parentheses") });
    expect(S.parse("succ if x then y else z")).toMatchObject({ ok: false, pos: 5 });
    expect(S.parse("succ λx:Nat. x")).toMatchObject({ ok: false, pos: 5, message: expect.stringContaining("needs parentheses") });
    // Parenthesised, a prefix form is an ordinary function part.
    expect(S.parse("(succ f) x y")).toMatchObject({ ok: true });
  });

  it("prints with the fewest parentheses that keep the tree", () => {
    const same = (s: string) => expect(S.print(p(s))).toBe(s);
    same("(λx:Nat→Nat. x 0) (λy:Nat. succ y)");
    same("f (g x) y");
    same("succ (f x)");
    same("(succ f) x");
    same("(if b then f else g) 0");
    same("if (if a then b else c) then (λx:Nat. x) else λx:Nat. 0");
    same("f (λx:Bool. x) true");
    same("λf:(Nat→Nat)→Nat. f (λx:Nat. pred x)");
    same("iszero (pred (succ 0))");
    expect(S.print(p("λx:Nat->Bool. x 2"), { ascii: true })).toBe("lambda x:Nat->Bool. x (succ (succ 0))");
  });

  it("reports where a parse fails", () => {
    expect(S.parse("λx. x")).toMatchObject({
      ok: false, pos: 2, message: "Every parameter needs a type, written after a colon, as in `λx:Nat. …`. Here `λx` is followed by `.`.",
    });
    expect(S.parse("λx:Nat x")).toMatchObject({
      ok: false, pos: 7, message: "A `.` must separate the parameter `x:Nat` from the body of the function, as in `λx:Nat. …`. Found `x` instead.",
    });
    expect(S.parse("λx:. x")).toMatchObject({ ok: false, pos: 3, message: expect.stringContaining("Expected a type") });
    expect(S.parse("λif:Nat. 0")).toMatchObject({ ok: false, pos: 1, message: expect.stringContaining("variable name") });
    expect(S.parse("λ:Nat. 0")).toMatchObject({ ok: false, pos: 1 });
    expect(S.parse("if true then 0")).toMatchObject({ ok: false, pos: 14, message: "Expected `else` but found the end of the input" });
    expect(S.parse("x . y")).toMatchObject({ ok: false, pos: 2, message: expect.stringContaining("λx:T") });
    expect(S.parse("x : Nat")).toMatchObject({ ok: false, pos: 2, message: expect.stringContaining("is a typing statement") });
    expect(S.parse("λx:Nat. x : Nat")).toMatchObject({ ok: false, pos: 10, message: expect.stringContaining("is a typing statement") });
    expect(S.parse("true then")).toMatchObject({ ok: false, pos: 5 });
    expect(S.parse("(x y")).toMatchObject({ ok: false, pos: 4 });
    expect(S.parse("x )")).toMatchObject({ ok: false, pos: 2 });
    expect(S.parse("x + y")).toMatchObject({ ok: false, pos: 2, message: "Expected the end of the term but found `+`" });
    expect(S.parse("x - y")).toMatchObject({ ok: false, pos: 2, message: "Unexpected character `-`" });
    expect(S.parse("(x @")).toMatchObject({ ok: false, pos: 3, message: "Unexpected character `@`" });
    expect(S.parse("65")).toMatchObject({ ok: false, pos: 0, message: "Numbers above 64 are not supported here." });
    expect(S.parse("")).toMatchObject({ ok: false, pos: 0 });
    expect(S.parse("succ")).toMatchObject({ ok: false, pos: 4 });
    // Huge or absurdly nested input is refused, never thrown.
    expect(S.parse("λx:Nat. ".repeat(20000) + "x")).toMatchObject({ ok: false });
    expect(S.parse("(".repeat(900) + "x" + ")".repeat(900))).toMatchObject({ ok: expect.any(Boolean) });
    expect(S.parse("succ ".repeat(399) + "0")).toMatchObject({ ok: expect.any(Boolean) });
  });

  it("refuses constructs outside the active features, naming the feature", () => {
    const bool = { features: ["bool"] } as const;
    const nat = { features: ["nat"] } as const;
    expect(S.parse("λx:Bool. if x then false else true", bool)).toMatchObject({ ok: true });
    expect(S.parse("λx:Bool. succ 0", bool)).toMatchObject({ ok: false, pos: 9, message: expect.stringMatching(/^`succ` cannot be used here: numbers/) });
    expect(S.parse("λx:Bool. x 0", bool)).toMatchObject({ ok: false, pos: 11, message: expect.stringContaining("numbers") });
    expect(S.parse("λx:Nat. x", bool)).toMatchObject({ ok: false, pos: 3, message: expect.stringContaining("`Nat` cannot be used here") });
    expect(S.parse("f (iszero x)", bool)).toMatchObject({ ok: false, pos: 3 });
    expect(S.parse("f pred", bool)).toMatchObject({ ok: false, pos: 2, message: expect.stringContaining("cannot be used here") });
    expect(S.parse("pred (if x then 0 else 0)", nat)).toMatchObject({ ok: false, pos: 6, message: expect.stringContaining("truth values") });
    expect(S.parse("λx:Nat. true", nat)).toMatchObject({ ok: false, pos: 8 });
    expect(S.parse("x then", nat)).toMatchObject({ ok: false, pos: 2, message: expect.stringContaining("cannot be used here") });
    expect(S.parse("λx:Nat. succ x", nat)).toMatchObject({ ok: true });
    expect(S.parseType("Nat→Bool", nat)).toMatchObject({ ok: false, pos: 4 });
    expect(S.parseContext("x:Nat, y:Bool", nat)).toMatchObject({ ok: false, pos: 9 });
    // Words of an inactive feature stay reserved: they do not turn into variables.
    expect(S.parse("λsucc:Bool. succ", bool)).toMatchObject({ ok: false, pos: 1 });
    expect(S.parse("x y", { features: [] })).toMatchObject({ ok: true });
    expect(S.parse("true", { features: [] })).toMatchObject({ ok: false, pos: 0 });
    // Everything is on by default.
    expect(S.parse("if iszero 0 then λx:Bool. x else λx:Bool. true")).toMatchObject({ ok: true });
  });

  it("parse inverts print, in both spellings", () =>
    prop(termArb, (t) => {
      expect(reparse(S.print(t))).toEqual({ ok: true, value: t });
      expect(reparse(S.print(t, { ascii: true }))).toEqual({ ok: true, value: t });
    }, 2000));

  it("never throws, whatever the input, and anything it accepts prints back to the same term", () => {
    const word = fc.constantFrom(
      "λ", "lambda", "\\", "x", "f", ":", ".", "(", ")", "Nat", "Bool", "→", "->", "if", "then", "else", "true", "false", "0", "3", "succ", "pred", "iszero", ",", "∅", "@", " ",
      "unit", "Unit", ";", "as", "let", "=", "in", "{", "}", ".1", ".2", "×", "*", "+", "inl", "inr", "case", "of", "⇒", "=>", "|", "fix", "ref", "Ref", "!", ":=", "l0", "↦", "1x",
    );
    const soup = fc.oneof(fc.string(), fc.array(word, { maxLength: 14 }).map((w) => w.join(" ")));
    return prop(soup, (src) => {
      for (const opts of [{}, { features: ["bool"] as const }, { features: [] as const }, { locations: true }, { features: ["pair", "sum", "ref"] as const }]) {
        const r = S.parse(src, opts);
        if (r.ok) expect(S.parse(S.print(r.value), opts)).toEqual(r);
        else expect(typeof r.message === "string" && r.pos >= 0 && r.pos <= src.length).toBe(true);
        expect(typeof S.parseType(src, opts).ok).toBe("boolean");
        expect(typeof S.parseContext(src, opts).ok).toBe("boolean");
        const store = S.parseStore(src, opts);
        if (store.ok) expect(S.parseStore(S.printStore(store.value), opts)).toEqual(store);
        expect(typeof S.parseStoreTyping(src, opts).ok).toBe("boolean");
      }
    }, 2500);
  });
});

describe("simple: substitution and alpha-equivalence", () => {
  it("avoids capture and keeps type annotations", () => {
    expect(S.print(S.subst("x", p("y"), p("λy:Nat. x y")))).toBe("λy':Nat. y y'");
    expect(S.print(S.subst("x", p("z"), p("λx:Bool. x")))).toBe("λx:Bool. x");
    expect(S.print(S.subst("x", p("λz:Nat. z"), p("if x 0 then x else λy:Nat. x y")))).toBe(
      "if (λz:Nat. z) 0 then (λz:Nat. z) else λy:Nat. (λz:Nat. z) y",
    );
    expect(S.print(S.subst("x", p("succ y"), p("λy:Nat→Nat. y (pred x) y'")))).toBe("λy'':Nat→Nat. y'' (pred (succ y)) y'");
    expect(S.print(S.subst("x", p("0"), p("iszero (succ x)")))).toBe("iszero (succ 0)");
  });

  it("free variables of [x ↦ s]t are those of t minus x, plus those of s when x occurs", () =>
    prop(fc.tuple(nameArb, termArb, termArb), ([x, s, t]) => {
      const fvT = S.freeVars(t);
      const want = new Set([...fvT].filter((y) => y !== x));
      if (fvT.has(x)) for (const y of S.freeVars(s)) want.add(y);
      sameSet(S.freeVars(S.subst(x, s, t)), want);
      if (!fvT.has(x)) expect(S.subst(x, s, t)).toEqual(t);
    }));

  it("alpha-equivalence ignores bound names but not annotations", () => {
    expect(S.alphaEq(p("λx:Nat. λy:Bool. x"), p("λa:Nat. λb:Bool. a"))).toBe(true);
    expect(S.alphaEq(p("λx:Nat. λy:Bool. x"), p("λa:Nat. λb:Bool. b"))).toBe(false);
    expect(S.alphaEq(p("λx:Nat. x"), p("λx:Bool. x"))).toBe(false);
    expect(S.alphaEq(p("λx:Nat→Nat. x"), p("λy:Nat→Bool. y"))).toBe(false);
    expect(S.alphaEq(p("λx:Nat. y"), p("λx:Nat. z"))).toBe(false);
    expect(S.alphaEq(p("if a then λx:Nat. succ x else b"), p("if a then λq:Nat. succ q else b"))).toBe(true);
    expect(S.alphaEq(p("succ x"), p("pred x"))).toBe(false);
    expect(S.termEq(p("λx:Nat. x"), p("λy:Nat. y"))).toBe(false);
    expect(S.termEq(p("λx:Nat. x"), p("λx:Nat. x"))).toBe(true);
    expect(S.isClosed(p("λx:Nat. x"))).toBe(true);
    expect(S.isClosed(p("λx:Nat. y"))).toBe(false);
  });

  it("renaming a binder to a fresh name gives an alpha-equivalent term with the same type", () =>
    prop(fc.tuple(nameArb, typeArb, termArb), ([x, ty, body]) => {
      const t = S.lam(x, ty, body);
      const renamed = S.lam("fresh", ty, S.subst(x, S.v("fresh"), body));
      expect(S.alphaEq(t, renamed)).toBe(true);
      expect(S.alphaEq(t, S.lam(x, other(ty, true), body))).toBe(false);
      expect(S.size(renamed)).toBe(S.size(t));
    }));
});

describe("simple: call-by-value evaluation", () => {
  it("evaluates a worked example", () => {
    const ev = S.evaluate(p("(λf:Nat→Nat. λx:Nat. f (f x)) (λy:Nat. succ y) (pred 1)"));
    expect(ev.steps.map((d) => d.rule)).toEqual(["E-App1", "E-App2", "E-AppAbs", "E-App2", "E-AppAbs"]);
    expect(ev.steps[0]!.premises[0]!.rule).toBe("E-AppAbs");
    expect(ev.steps[1]!.premises[0]!.rule).toBe("E-PredSucc");
    expect(S.print(ev.steps[3]!.conclusion.from)).toBe("(λy:Nat. succ y) ((λy:Nat. succ y) 0)");
    expect(ev.steps[3]!.premises[0]).toMatchObject({ rule: "E-AppAbs", conclusion: { to: p("succ 0") } });
    expect(S.print(ev.final)).toBe("succ (succ 0)");
    expect(ev.outcome).toBe("value");
  });

  it("classifies values, steppers and stuck terms", () => {
    expect(S.classify(p("λx:Nat. pred x"))).toBe("value");
    expect(S.classify(p("succ (succ 0)"))).toBe("value");
    expect(S.classify(p("true"))).toBe("value");
    expect(S.classify(p("(λx:Nat. x) 0"))).toBe("steps");
    expect(S.classify(p("if (λx:Bool. x) true then 0 else 1"))).toBe("steps");
    expect(S.classify(p("succ ((λx:Nat. x) 0)"))).toBe("steps");
    expect(S.classify(p("x"))).toBe("stuck");
    expect(S.classify(p("0 0"))).toBe("stuck");
    expect(S.classify(p("true (pred 0)"))).toBe("steps");
    expect(S.classify(p("succ (λx:Nat. x)"))).toBe("stuck");
    expect(S.classify(p("if λx:Nat. x then 0 else 0"))).toBe("stuck");
    expect(S.classify(p("(λx:Nat. x) y"))).toBe("stuck");
  });

  it("the function part first, then the argument, and only a value is passed in", () => {
    const id = "(λx:Nat. x)";
    const d = S.step(p(`${id} (pred 0)`))!;
    expect(d.rule).toBe("E-App2");
    expect(S.print(d.conclusion.to)).toBe(`${id} 0`);
    expect(S.step(p(`(if true then ${id} else ${id}) (pred 0)`))!.rule).toBe("E-App1");
    // Types are not checked while running: the annotation says Nat, the argument is true.
    expect(S.print(S.step(p(`${id} true`))!.conclusion.to)).toBe("true");
    expect(S.step(p(`λx:Nat. ${id} x`))).toBeNull();
  });

  it("stops a term that would run for ever, or grow without bound", () => {
    // No such term has a type; the evaluator still must not hang on one.
    const omega = S.app(p("λx:Nat. x x"), p("λx:Nat. x x"));
    expect(S.evaluate(omega, 50)).toMatchObject({ outcome: "out-of-fuel", steps: { length: 50 } });
    const grow = S.app(p("λx:Nat. x x x"), p("λx:Nat. x x x"));
    expect(S.evaluate(grow, 10_000, 500).outcome).toBe("too-large");
  });

  it("values do not step, and the trace is a chain", () =>
    prop(termArb, (t) => {
      if (S.isValue(t)) expect(S.step(t)).toBeNull();
      let cur = t;
      let store: S.Store = [];
      const ev = S.evaluate(t, 40, 2000);
      for (const d of ev.steps) {
        expect(d.conclusion.from).toBe(cur);
        expect(d.conclusion.storeFrom ?? []).toEqual(store);
        cur = d.conclusion.to;
        store = d.conclusion.storeTo ?? [];
      }
      expect(ev.final).toBe(cur);
      expect(ev.store).toEqual(store);
      const end = { store: ev.store };
      if (ev.outcome === "value" || ev.outcome === "stuck") expect(S.step(ev.final, end)).toBeNull();
      if (ev.outcome === "value") expect(S.classify(ev.final, end)).toBe("value");
      if (ev.outcome === "stuck") expect(S.classify(ev.final, end)).toBe("stuck");
    }));

  it("steps arithmetic exactly as the arithmetic language does", () => {
    const arithArb: fc.Arbitrary<A.Term> = fc.letrec<{ t: A.Term }>((tie) => ({
      t: fc.oneof(
        { maxDepth: 6, depthSize: "small" },
        fc.constantFrom<A.Term>(A.tru, A.fls, A.zero),
        tie("t").map(A.succ),
        tie("t").map(A.pred),
        tie("t").map(A.iszero),
        fc.tuple(tie("t"), tie("t"), tie("t")).map(([g, a, b]) => A.ite(g, a, b)),
      ),
    })).t;
    return prop(arithArb, (t) => {
      expect(S.step(t)).toEqual(A.step(t));
      expect(S.isValue(t)).toBe(A.isValue(t));
      expect(S.print(t)).toBe(A.print(t));
      expect(S.parse(A.print(t))).toEqual({ ok: true, value: t });
    });
  });

  it("steps functions exactly as the untyped lambda calculus does once the annotations are erased", () => {
    const pure: fc.Arbitrary<Term> = fc.letrec<{ t: Term }>((tie) => ({
      t: fc.oneof(
        { maxDepth: 6, depthSize: "small" },
        nameArb.map(S.v),
        fc.tuple(nameArb, typeArb, tie("t")).map(([x, ty, b]) => S.lam(x, ty, b)),
        fc.tuple(tie("t"), tie("t")).map(([a, b]) => S.app(a, b)),
      ),
    })).t;
    const erase = (t: Term): L.Term =>
      t.tag === "abs" ? L.lam(t.param, erase(t.body)) : t.tag === "app" ? L.app(erase(t.fn), erase(t.arg)) : t.tag === "var" ? L.v(t.name) : L.v("?");
    const eraseDeriv = (d: StepDeriv): L.StepDeriv => ({
      rule: d.rule,
      conclusion: { from: erase(d.conclusion.from), to: erase(d.conclusion.to) },
      premises: d.premises.map(eraseDeriv),
    });
    return prop(pure, (t) => {
      const d = S.step(t);
      expect(d && eraseDeriv(d)).toEqual(L.step(erase(t)));
      sameSet(S.freeVars(t), L.freeVars(erase(t)));
    });
  });
});

describe("simple: typeOf", () => {
  it("gives the type and the whole derivation", () => {
    const r = S.typeOf([], p("(λx:Nat. iszero x) 0"));
    expect(r).toMatchObject({ ok: true, type: S.Bool });
    if (!r.ok) return;
    const show = (d: TypingDeriv): unknown => [d.rule, S.printTyping(d.conclusion), ...d.premises.map(show)];
    expect(show(r.deriv)).toEqual([
      "T-App",
      "∅ ⊢ (λx:Nat. iszero x) 0 : Bool",
      ["T-Abs", "∅ ⊢ λx:Nat. iszero x : Nat→Bool", ["T-IsZero", "x:Nat ⊢ iszero x : Bool", ["T-Var", "x:Nat ⊢ x : Nat"]]],
      ["T-Zero", "∅ ⊢ 0 : Nat"],
    ]);
    expect(S.printTyping(r.deriv.premises[0]!.premises[0]!.conclusion, { ascii: true })).toBe("x:Nat |- iszero x : Bool");
    // The empty context is shown the same way everywhere: as `∅` (nothing at all in ASCII).
    expect(S.printTyping(r.deriv.conclusion, { ascii: true })).toBe("empty |- (lambda x:Nat. iszero x) 0 : Bool");
    expect(S.typeOf([], p("λf:Nat→Nat. λx:Nat. f (f x)"))).toMatchObject({ ok: true, type: pt("(Nat→Nat)→Nat→Nat") });
    expect(S.typeOf([], p("if true then λx:Nat. x else λy:Nat. 0"))).toMatchObject({ ok: true, type: pt("Nat→Nat") });
  });

  it("uses the context for free variables, rightmost binding first", () => {
    expect(S.typeOf(pc("f:Nat→Bool, n:Nat"), p("if f n then n else 0"))).toMatchObject({ ok: true, type: S.Nat });
    expect(S.typeOf(pc("x:Bool, x:Nat"), p("succ x"))).toMatchObject({ ok: true, type: S.Nat });
    expect(S.typeOf(pc("x:Nat, x:Bool"), p("succ x"))).toMatchObject({ ok: false, rule: "T-Succ" });
    expect(S.typeOf([], p("λx:Bool. λx:Nat. succ x"))).toMatchObject({ ok: true, type: pt("Bool→Nat→Nat") });
    expect(S.typeOf([], p("λx:Nat. λx:Bool. succ x"))).toMatchObject({ ok: false, rule: "T-Succ", path: [0, 0] });
    // The inner x is gone again outside its function.
    expect(S.typeOf(pc("x:Bool"), p("(λx:Nat. x) (if x then 0 else 1)"))).toMatchObject({ ok: true, type: S.Nat });
  });

  it("names the subterm, its context, the rule and the condition where typing fails", () => {
    expect(S.typeOf([], p("(λx:Nat. x) true"))).toMatchObject({
      ok: false, rule: "T-App", condition: "argument-type", path: [],
      message: "The function `λx:Nat. x` has type `Nat→Nat`, so it takes an argument of type `Nat`. Here the argument `true` has type `Bool`.",
    });
    expect(S.typeOf([], p("0 0"))).toMatchObject({
      ok: false, rule: "T-App", condition: "function-type", message: expect.stringContaining("Here `0` has type `Nat`."),
    });
    expect(S.typeOf([], p("λx:Nat. y"))).toMatchObject({
      ok: false, rule: "T-Var", condition: "variable-in-context", path: [0], term: S.v("y"), ctx: pc("x:Nat"),
      message: expect.stringContaining("The variable `y` is not in the context `x:Nat`"),
    });
    expect(S.typeOf([], p("x"))).toMatchObject({ ok: false, rule: "T-Var", message: expect.stringContaining("the context `∅`") });
    expect(S.typeOf([], p("λx:Bool. if x then 0 else x"))).toMatchObject({ ok: false, rule: "T-If", condition: "branches-agree", path: [0], ctx: pc("x:Bool") });
    expect(S.typeOf([], p("λf:Nat→Nat. if f then 0 else 0"))).toMatchObject({
      ok: false, rule: "T-If", condition: "test-is-bool", message: expect.stringContaining("the test `f` has type `Nat→Nat`"),
    });
    expect(S.typeOf([], p("succ (λx:Nat. x)"))).toMatchObject({ ok: false, rule: "T-Succ", condition: "argument-is-nat" });
    expect(S.typeOf([], p("λf:(Nat→Nat)→Nat. f 0"))).toMatchObject({
      ok: false, condition: "argument-type", message: expect.stringContaining("takes an argument of type `Nat→Nat`"),
    });
    // The self-application at the heart of a looping term has no type.
    expect(S.typeOf([], p("λx:Nat→Nat. x x"))).toMatchObject({ ok: false, rule: "T-App", condition: "argument-type", path: [0] });
    // Leftmost fault first.
    expect(S.typeOf([], p("(succ true) (pred false)"))).toMatchObject({ ok: false, rule: "T-Succ", path: [0] });
  });

  it("never throws, even on something that is not a term or not a context", () => {
    expect(S.typeOf([], undefined as unknown as Term)).toMatchObject({ ok: false, condition: "no-rule" });
    expect(S.typeOf([], { tag: "toString" } as unknown as Term)).toMatchObject({ ok: false, condition: "no-rule" });
    expect(S.typeOf([], { tag: "app", fn: p("x") } as unknown as Term)).toMatchObject({ ok: false, condition: "no-rule" });
    expect(S.typeOf(undefined as unknown as S.Ctx, p("x"))).toMatchObject({ ok: false, condition: "bad-context" });
    expect(S.typeOf([null] as unknown as S.Ctx, p("x"))).toMatchObject({ ok: false, condition: "bad-context" });
    expect(S.typeOf([{ name: "x", type: 3 }] as unknown as S.Ctx, p("x"))).toMatchObject({ ok: false, condition: "bad-context" });
    expect(S.typeOf([], p("x"), { storeTyping: [{ loc: "l0" }] as unknown as S.StoreTyping })).toMatchObject({ ok: false, condition: "bad-context" });
  });

  it("agrees with a direct typechecker on every term in every context and store typing", async () => {
    const check = (ctx: S.Ctx, sigma: S.StoreTyping, t: Term) => {
      const r = S.typeOf(ctx, t, { storeTyping: sigma });
      const want = reference(asMap(ctx), sigmaMap(sigma), t);
      expect(r.ok).toBe(want !== null);
      if (r.ok) expect(r.type).toEqual(want);
      if (r.ok) expect(r.deriv.conclusion).toEqual(sigma.length ? { ctx, term: t, type: want, storeTyping: sigma } : { ctx, term: t, type: want });
    };
    await prop(fc.tuple(ctxArb, sigmaArb, termArb), ([ctx, sigma, t]) => check(ctx, sigma, t), 3000);
    // Arbitrary terms seldom have a type; these mostly do, with the odd slip.
    await prop(fc.tuple(openArb, termArb, fc.nat()), ([{ ctx, t }, stray, at]) => {
      check(ctx, [], t);
      check(ctx, [], replaceAt(t, at % S.size(t), stray));
    }, 1500);
  });

  it("the generator of well-typed terms hits its target type", async () => {
    await prop(closedArb, ({ ty, t }) => {
      expect(S.typeOf([], t)).toMatchObject({ ok: true, type: ty });
      expect(S.isClosed(t)).toBe(true);
    });
    await prop(openArb, ({ ctx, ty, t }) => expect(S.typeOf(ctx, t)).toMatchObject({ ok: true, type: ty }));
    await prop(stateArb, ({ sigma, store, ty, t }) => {
      expect(S.typeOf([], t, { storeTyping: sigma })).toMatchObject({ ok: true, type: ty });
      expect(S.storeWellTyped([], sigma, store)).toEqual({ ok: true });
    });
  });

  it("the generator covers every construct, typing rule and evaluation rule", async () => {
    const typing = new Set<string>();
    const stepping = new Set<string>();
    const walk = (d: { rule: string; premises: { rule: string; premises: never[] }[] }, into: Set<string>) =>
      void (into.add(d.rule), d.premises.forEach((q) => walk(q, into)));
    let nonValues = 0;
    const states = [
      ...(await fc.sample(closedArb, { numRuns: 2500, seed: 11 })).map(({ t }) => ({ t, sigma: [] as S.StoreTyping, store: [] as S.Store })),
      ...(await fc.sample(stateArb, { numRuns: 1500, seed: 12 })),
    ];
    for (const { t, sigma, store } of states) {
      const r = S.typeOf([], t, { storeTyping: sigma });
      if (r.ok) walk(r.deriv as never, typing);
      const ev = S.evaluate(t, 60, 5000, { store });
      if (ev.steps.length) nonValues++;
      for (const d of ev.steps) walk(d as never, stepping);
    }
    expect([...typing].sort()).toEqual(Object.keys(S.typingRules).sort());
    expect([...stepping].sort()).toEqual(Object.keys(S.rules).sort());
    expect(nonValues).toBeGreaterThan(1500);
  });
});

/** Runs a well-typed state step by step, checking progress and preservation at every state on the way. */
function checkSafety(start: { t: Term; ty: S.Type; sigma: S.StoreTyping; store: S.Store }, fuel: number): { t: Term; steps: number; done: boolean } {
  let { t, sigma, store } = start;
  for (let n = 0; ; n++) {
    // Progress (Theorems 9.3.5 and 13.5.7): a closed well-typed term, in a well-typed store, is a value or can step.
    const d = S.step(t, { store });
    if (S.isValue(t)) {
      expect(d).toBeNull();
      return { t, steps: n, done: true };
    }
    expect(d, `stuck at ${S.print(t)} | ${S.printStore(store)}`).not.toBeNull();
    if (n >= fuel || S.size(t) > 3000) return { t, steps: n, done: false };
    // Preservation (Theorems 9.3.9 and 13.5.3): some store typing that keeps every old entry
    // types the new store, and under it the new term has the type the old one had.
    const next = typingAfter(sigma, d!);
    expect(next.slice(0, sigma.length)).toEqual(sigma);
    const after = d!.conclusion.storeTo ?? [];
    expect(S.typeOf([], d!.conclusion.to, { storeTyping: next }), `${S.printStep(d!.conclusion)}`).toMatchObject({ ok: true, type: start.ty });
    expect(S.storeWellTyped([], next, after), `${S.printStep(d!.conclusion)}`).toEqual({ ok: true });
    // The step's own derivation is one the checker accepts.
    expect(S.checkStep(d!)).toMatchObject({ ok: true });
    t = d!.conclusion.to;
    store = after;
    sigma = next;
  }
}

describe("simple: safety", () => {
  it("progress and preservation hold along the whole run of a closed well-typed term", () =>
    prop(closedArb, ({ ty, t }) => {
      const end = checkSafety({ t, ty, sigma: [], store: [] }, 80);
      if (!end.done) return;
      // Canonical forms (Lemmas 9.3.4 and 11's analogues): a value of each type has that type's shape.
      const shape: Record<S.Type["tag"], readonly string[]> = {
        Nat: ["zero", "succ"], Bool: ["true", "false"], Unit: ["unit"], Arrow: ["abs"], Prod: ["pair"], Sum: ["inl", "inr"], Ref: ["loc"],
      };
      expect(shape[ty.tag]).toContain(end.t.tag);
      if (ty.tag === "Nat") expect(S.isNumeric(end.t)).toBe(true);
    }, 2500));

  it("and from any well-typed store, with a term that uses its locations", () =>
    prop(stateArb, (state) => void checkSafety(state, 60), 2500));

  it("a term without fix always finishes", () =>
    prop(closedArb, ({ ty, t }) => {
      const usesFix = (x: Term): boolean => x.tag === "fix" || S.children(x).some(usesFix);
      // References alone can also build a loop, but only through a cell that holds a function; this generator's terms are too small for it.
      if (usesFix(t)) return;
      expect(checkSafety({ t, ty, sigma: [], store: [] }, 3000).done).toBe(true);
    }, 600));

  it("preservation holds in any context, for open terms too", () =>
    prop(openArb, ({ ctx, ty, t }) => {
      const d = S.step(t);
      if (!d) return;
      expect(S.typeOf(ctx, d.conclusion.to, { storeTyping: typingAfterOpen(ctx, d) })).toMatchObject({ ok: true, type: ty });
    }, 1500));

  it("substitution keeps the type (Lemma 9.3.8), even when the term put in has free variables", () =>
    prop(fc.tuple(choicesArb, ctxArb, nameArb), ([nums, ctx, x]) => {
      const c = new Choices(nums);
      const s = someType(c, 1);
      const ty = someType(c, 1);
      const t = wellTyped(c, S.extend(ctx, x, s), ty, 4);
      const arg = wellTyped(c, ctx, s, 3);
      expect(S.typeOf(ctx, S.subst(x, arg, t))).toMatchObject({ ok: true, type: ty });
    }, 2000));

  it("a closed term that is stuck, or reaches a stuck term, has no type", async () => {
    await prop(termArb, (t) => {
      if (!S.isClosed(t)) return;
      const ev = S.evaluate(t, 200, 5000);
      if (ev.outcome === "stuck") expect(S.typeOf([], t).ok).toBe(false);
    }, 2000);
    // Near misses: a well-typed term with one subterm swapped for a stray one.
    await prop(fc.tuple(closedArb, termArb, fc.nat()), ([{ t }, stray, at]) => {
      const m = replaceAt(t, at % S.size(t), stray);
      if (!S.isClosed(m)) return;
      if (S.evaluate(m, 100, 5000).outcome === "stuck") expect(S.typeOf([], m).ok).toBe(false);
    }, 2000);
  });
});

/** As `typingAfter`, for a step of an open term: the new cell's value is typed in the term's context. */
function typingAfterOpen(ctx: S.Ctx, d: StepDeriv): S.StoreTyping {
  return (d.conclusion.storeTo ?? []).map((cell) => {
    const r = S.typeOf(ctx, cell.value);
    if (!r.ok) throw new Error(r.message);
    return { loc: cell.loc, type: r.type };
  });
}

describe("simple: typing derivation checker", () => {
  const ruleArb = fc.constantFrom(...Object.keys(S.typingRules));

  it("accepts every derivation typeOf builds, one node per subterm", async () => {
    await prop(openArb, ({ ctx, t }) => {
      const r = S.typeOf(ctx, t);
      expect(r.ok && S.checkTyping(r.deriv)).toEqual({ ok: true, nodes: S.size(t) });
    }, 1000);
    await prop(stateArb, ({ sigma, t }) => {
      const r = S.typeOf([], t, { storeTyping: sigma });
      expect(r.ok && S.checkTyping(r.deriv)).toEqual({ ok: true, nodes: S.size(t) });
    });
  });

  it("uniqueness of types: no rule gives a term a second type (Theorem 9.3.3)", () =>
    prop(fc.tuple(openArb, ruleArb, fc.boolean()), ([{ ctx, ty, t }, rule, deep]) => {
      const r = S.typeOf(ctx, t);
      if (!r.ok) return;
      expect(S.checkTyping({ ...r.deriv, rule, conclusion: { ctx, term: t, type: other(ty, deep) } }).ok).toBe(false);
      if (rule !== r.deriv.rule) expect(S.checkTyping({ ...r.deriv, rule }).ok).toBe(false);
    }));

  it("gives no derivation to a term whose parts have types but which has none itself", () =>
    prop(fc.tuple(ctxArb, termArb, typeArb, ruleArb), ([ctx, t, ty, rule]) => {
      const r = S.typeOf(ctx, t);
      if (r.ok || r.path.length > 0) return;
      const inner = childCtxs(ctx, t);
      const premises = S.children(t).map((k, i) => S.typeOf(inner[i]!, k)).flatMap((x) => (x.ok ? [x.deriv] : []));
      expect(S.checkTyping({ rule, conclusion: { ctx, term: t, type: ty }, premises }).ok).toBe(false);
    }, 3000));

  it("gives no derivation to a near miss: a typed term with one subterm swapped for a stray one", () =>
    prop(fc.tuple(openArb, termArb, fc.nat(), typeArb, ruleArb), ([{ ctx, t: good }, stray, at, ty, rule]) => {
      const t = replaceAt(good, at % S.size(good), stray);
      const r = S.typeOf(ctx, t);
      if (r.ok || r.path.length > 0) return;
      const inner = childCtxs(ctx, t);
      const premises = S.children(t).map((k, i) => S.typeOf(inner[i]!, k)).flatMap((x) => (x.ok ? [x.deriv] : []));
      for (const name of [rule, r.rule]) expect(S.checkTyping({ rule: name, conclusion: { ctx, term: t, type: ty }, premises }).ok).toBe(false);
    }, 3000));

  it("rejects a derivation in which any one part has been altered", () =>
    prop(
      fc.tuple(
        fc.oneof(
          openArb.map(({ ctx, t }) => ({ ctx, t, sigma: [] as S.StoreTyping })),
          stateArb.map(({ sigma, t }) => ({ ctx: [] as S.Ctx, t, sigma })),
        ),
        termArb,
        fc.nat(),
        ruleArb,
        fc.boolean(),
        fc.constantFrom(
          "type", "rule", "term", "premise-term", "premise-type", "drop-premise", "context-add", "context-change", "premise-context",
          "store-typing-add", "store-typing-change", "premise-store-typing",
        ),
      ),
      ([{ ctx, t, sigma }, stray, at, rule, deep, where]) => {
        const r = S.typeOf(ctx, t, { storeTyping: sigma });
        if (!r.ok) return;
        const paths = nodes(r.deriv);
        const path = paths[at % paths.length]!;
        const extra = { name: "fresh", type: S.Nat };
        const cell = { loc: "l9", type: S.Nat };
        let changed = true;
        const altered = alterAt(r.deriv, path, (n) => {
          const c = n.conclusion;
          const first = n.premises[at % Math.max(1, n.premises.length)];
          const premise = (f: (j: S.Typing) => S.Typing) => ({ ...n, premises: n.premises.map((q) => (q === first ? { ...q, conclusion: f(q.conclusion) } : q)) });
          if (where === "type") return { ...n, conclusion: { ...c, type: other(c.type, deep) } };
          if (where === "rule" && rule !== n.rule) return { ...n, rule };
          // (A lone `x : Nat` with x swapped for another Nat variable is still right, so skip a root with no premises.)
          if (where === "term" && (first || path.length) && !S.alphaEq(stray, c.term)) return { ...n, conclusion: { ...c, term: stray } };
          if (where === "premise-term" && first && !S.alphaEq(stray, first.conclusion.term)) return premise((j) => ({ ...j, term: stray }));
          if (where === "premise-type" && first) return premise((j) => ({ ...j, type: other(j.type, deep) }));
          if (where === "drop-premise" && first) return { ...n, premises: n.premises.slice(1) };
          // A context change shows up against the premises (or, below the root, against the node's parent).
          if (where === "context-add" && (first || path.length)) return { ...n, conclusion: { ...c, ctx: [...c.ctx, extra] } };
          if (where === "context-change" && path.length && c.ctx.length) {
            const last = c.ctx.at(-1)!;
            return { ...n, conclusion: { ...c, ctx: [...c.ctx.slice(0, -1), { name: last.name, type: other(last.type, deep) }] } };
          }
          if (where === "premise-context" && first) return premise((j) => ({ ...j, ctx: [...j.ctx, extra] }));
          // The store typing is the same in every statement of a derivation.
          if (where === "store-typing-add" && (first || path.length)) return { ...n, conclusion: { ...c, storeTyping: [...(c.storeTyping ?? []), cell] } };
          if (where === "store-typing-change" && (first || path.length) && c.storeTyping?.length) {
            const [head, ...rest] = c.storeTyping;
            return { ...n, conclusion: { ...c, storeTyping: [{ loc: head!.loc, type: other(head!.type, deep) }, ...rest] } };
          }
          if (where === "premise-store-typing" && first) return premise((j) => ({ ...j, storeTyping: [...(j.storeTyping ?? []), cell] }));
          changed = false;
          return n;
        });
        if (changed) expect(S.checkTyping(altered).ok).toBe(false);
      },
      4000,
    ));

  it("names the first failing condition and where it is", () => {
    const node = (rule: string, ctx: string, term: string, type: string, premises: TypingDeriv[] = []): TypingDeriv => ({
      rule,
      conclusion: { ctx: pc(ctx), term: p(term), type: pt(type) },
      premises,
    });
    const good = node("T-Abs", "", "λx:Nat. succ x", "Nat→Nat", [node("T-Succ", "x:Nat", "succ x", "Nat", [node("T-Var", "x:Nat", "x", "Nat")])]);
    expect(S.checkTyping(good)).toEqual({ ok: true, nodes: 3 });

    // T-Var
    expect(S.checkTyping(node("T-Var", "x:Nat", "y", "Nat"))).toMatchObject({ ok: false, rule: "T-Var", condition: "variable-in-context" });
    expect(S.checkTyping(node("T-Var", "x:Nat", "x", "Bool"))).toMatchObject({
      ok: false, condition: "result-type", message: "T-Var gives `x` the type `Nat`. The statement below the line says `Bool`.",
    });
    expect(S.checkTyping(node("T-Var", "x:Nat, x:Bool", "x", "Nat"))).toMatchObject({ ok: false, condition: "result-type" });
    expect(S.checkTyping(node("T-Var", "x:Nat", "succ x", "Nat"))).toMatchObject({ ok: false, condition: "conclusion-shape" });

    // T-Abs: the body is typed with the variable added to the context.
    expect(S.checkTyping(node("T-Abs", "", "λx:Nat. x", "Nat→Nat", [node("T-Var", "", "x", "Nat")]))).toMatchObject({
      ok: false, path: [], rule: "T-Abs", condition: "premise-context",
      message: expect.stringContaining("must use the context of the statement below the line with `x:Nat` added at the end (the body may use `x`): `x:Nat`. It uses `∅`."),
    });
    expect(S.checkTyping(node("T-Abs", "", "λx:Nat. x", "Nat→Nat", [node("T-Var", "x:Bool", "x", "Bool")]))).toMatchObject({ ok: false, path: [], condition: "premise-context" });
    expect(S.checkTyping(node("T-Abs", "y:Bool", "λx:Nat. x", "Nat→Nat", [node("T-Var", "x:Nat", "x", "Nat")]))).toMatchObject({ ok: false, condition: "premise-context" });
    expect(S.checkTyping(node("T-Abs", "", "λx:Nat. x", "Bool→Nat", [node("T-Var", "x:Nat", "x", "Nat")]))).toMatchObject({
      ok: false, condition: "result-type", message: expect.stringContaining("the type `Nat→Nat`, going by the types above the line"),
    });
    expect(S.checkTyping(node("T-Abs", "", "λx:Nat. x", "Nat→Nat", [node("T-Var", "x:Nat", "y", "Nat")]))).toMatchObject({
      ok: false, path: [], condition: "premise-term", message: expect.stringContaining("the body of the function"),
    });
    expect(S.checkTyping(node("T-Abs", "", "λx:Nat. x", "Nat→Nat"))).toMatchObject({ ok: false, condition: "premise-count" });

    // T-App
    const f = node("T-Var", "f:Nat→Bool", "f", "Nat→Bool");
    const zero = node("T-Zero", "f:Nat→Bool", "0", "Nat");
    const tru = node("T-True", "f:Nat→Bool", "true", "Bool");
    expect(S.checkTyping(node("T-App", "f:Nat→Bool", "f 0", "Bool", [f, zero]))).toEqual({ ok: true, nodes: 3 });
    expect(S.checkTyping(node("T-App", "f:Nat→Bool", "f true", "Bool", [f, tru]))).toMatchObject({ ok: false, path: [], condition: "argument-type" });
    expect(S.checkTyping(node("T-App", "f:Nat→Bool", "0 f", "Bool", [zero, f]))).toMatchObject({ ok: false, path: [], condition: "function-type" });
    expect(S.checkTyping(node("T-App", "f:Nat→Bool", "f 0", "Nat", [f, zero]))).toMatchObject({ ok: false, condition: "result-type" });
    expect(S.checkTyping(node("T-App", "f:Nat→Bool", "f 0", "Bool", [zero, f]))).toMatchObject({
      ok: false, condition: "premise-term", message: expect.stringContaining("The first statement above the line must give a type to the function part"),
    });
    expect(S.checkTyping(node("T-App", "f:Nat→Bool", "f 0", "Bool", [f, node("T-Zero", "", "0", "Nat")]))).toMatchObject({
      ok: false, condition: "premise-context", message: expect.stringContaining("The second statement above the line must use the same context as the statement below the line: `f:Nat→Bool`. It uses `∅`."),
    });
    // A fault deeper down is reported at its own node.
    expect(S.checkTyping(node("T-App", "f:Nat→Bool", "f 0", "Bool", [node("T-Var", "f:Nat→Bool", "f", "Nat→Bool"), node("T-Zero", "f:Nat→Bool", "0", "Bool")]))).toMatchObject({
      ok: false, path: [1], rule: "T-Zero", condition: "result-type",
    });
    expect(S.checkTyping(node("T-Abs", "", "λx:Nat. succ x", "Nat→Nat", [node("T-Succ", "x:Nat", "succ x", "Nat", [node("T-Var", "x:Nat", "x", "Bool")])]))).toMatchObject({
      ok: false, path: [0, 0], rule: "T-Var", condition: "result-type",
    });
    // A premise that claims a wrong type is blamed itself, not the rule below it that was told the wrong thing.
    expect(S.checkTyping(node("T-App", "f:Nat→Nat", "f 0", "Nat", [node("T-Var", "f:Nat→Nat", "f", "Nat"), node("T-Zero", "f:Nat→Nat", "0", "Nat")]))).toMatchObject({
      ok: false, path: [0], rule: "T-Var", condition: "result-type",
      message: "T-Var gives `f` the type `Nat→Nat`. The statement below the line says `Nat`.",
    });
    // Structural faults of a node come before anything above it is looked at.
    expect(S.checkTyping(node("T-App", "f:Nat→Nat", "f 0", "Nat", [node("T-Var", "f:Nat→Nat", "f", "Nat"), node("T-Zero", "", "0", "Nat")]))).toMatchObject({
      ok: false, path: [], rule: "T-App", condition: "premise-context",
    });

    // The chapter 8 rules carry the context along unchanged.
    expect(S.checkTyping(node("T-If", "b:Bool", "if b then 0 else 0", "Nat", [node("T-Var", "b:Bool", "b", "Bool"), node("T-Zero", "b:Bool", "0", "Nat"), node("T-Zero", "", "0", "Nat")]))).toMatchObject({
      ok: false, condition: "premise-context", message: expect.stringContaining("The third statement"),
    });
    expect(S.checkTyping(node("T-Lam", "", "0", "Nat"))).toMatchObject({ ok: false, condition: "unknown-rule" });
    expect(S.checkTyping(node("E-App1", "", "0", "Nat"))).toMatchObject({ ok: false, condition: "unknown-rule" });
  });

  it("compares contexts by what they give each variable, and terms up to bound names", () => {
    const node = (rule: string, ctx: string, term: string, type: string, premises: TypingDeriv[] = []): TypingDeriv => ({
      rule,
      conclusion: { ctx: pc(ctx), term: p(term), type: pt(type) },
      premises,
    });
    const inner = (ctx: string) =>
      node("T-Abs", "x:Bool, y:Nat", "λx:Nat. succ x", "Nat→Nat", [node("T-Succ", ctx, "succ x", "Nat", [node("T-Var", ctx, "x", "Nat")])]);
    // The rule literally gives `x:Bool, y:Nat, x:Nat`; the hidden x and the order do not matter.
    expect(S.checkTyping(inner("x:Bool, y:Nat, x:Nat"))).toMatchObject({ ok: true });
    expect(S.checkTyping(inner("y:Nat, x:Nat"))).toMatchObject({ ok: true });
    expect(S.checkTyping(inner("x:Nat, y:Nat"))).toMatchObject({ ok: true });
    // Leaving out a variable that is still in scope is a different context, used or not.
    expect(S.checkTyping(inner("x:Nat"))).toMatchObject({ ok: false, path: [], condition: "premise-context" });
    expect(S.checkTyping(inner("x:Nat, y:Bool"))).toMatchObject({ ok: false, path: [], condition: "premise-context" });
    expect(S.checkTyping(inner("x:Bool, y:Nat"))).toMatchObject({ ok: false, path: [], condition: "premise-context" });
    // A premise may name the bound variable differently if it is about the same term.
    expect(S.checkTyping(node("T-Succ", "", "succ ((λx:Nat. x) 0)", "Nat", [derive("", "(λz:Nat. z) 0")]))).toMatchObject({ ok: true });
  });

  it("reports an unfinished derivation as incomplete and never throws", () => {
    const loose = (d: unknown) => S.checkTyping(d as TypingDeriv);
    const term = p("λx:Nat. x");
    const type = pt("Nat→Nat");
    const body = { rule: "T-Var", conclusion: { ctx: pc("x:Nat"), term: p("x"), type: S.Nat }, premises: [] };
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [], term, type }, premises: [body] })).toMatchObject({ ok: true });
    expect(loose(undefined)).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [], term }, premises: [body] })).toMatchObject({ ok: false, path: [], condition: "incomplete" });
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [], type }, premises: [body] })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "T-Abs", conclusion: { term, type }, premises: [body] })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [null], term, type }, premises: [body] })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [{ name: "x" }], term, type }, premises: [body] })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [], term, type } })).toMatchObject({ ok: false, condition: "premise-count" });
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [], term, type }, premises: new Array(1) })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [], term, type }, premises: [{ rule: "T-Var", conclusion: { ctx: pc("x:Nat"), term: p("x") }, premises: [] }] })).toMatchObject({
      ok: false, path: [0], condition: "incomplete",
    });
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [], term, type }, premises: [{ ...body, rule: undefined }] })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    expect(loose({ rule: "", conclusion: { ctx: [], term, type }, premises: [] })).toMatchObject({ ok: false, condition: "incomplete" });
    // Filled in with things that are not terms, types or contexts at all.
    expect(loose({ rule: "T-Abs", conclusion: { ctx: [], term: { tag: "abs" }, type: {} }, premises: [{ rule: "T-Var", conclusion: { ctx: [], term: 3, type: "Nat" }, premises: [] }] }).ok).toBe(false);
    expect(loose({ rule: "T-App", conclusion: { ctx: [], term: { tag: "app" }, type }, premises: [body, body] }).ok).toBe(false);
    expect(loose({ rule: "T-Var", conclusion: { ctx: [{ name: "x", type: 7 }], term: p("x"), type }, premises: [] }).ok).toBe(false);
  });

  it("every rule has a section and a summary, and its TeX renders", () => {
    const ch9 = { features: ["bool", "nat"] } as const;
    expect(Object.keys(S.typingRulesFor(ch9)).sort()).toEqual(["T-Abs", "T-App", "T-False", "T-If", "T-IsZero", "T-Pred", "T-Succ", "T-True", "T-Var", "T-Zero"]);
    expect(Object.keys(S.typingRules).sort()).toEqual([
      "T-Abs", "T-App", "T-Ascribe", "T-Assign", "T-Case", "T-Deref", "T-False", "T-Fix", "T-If", "T-Inl", "T-Inr", "T-IsZero", "T-Let", "T-Loc", "T-Pair",
      "T-Pred", "T-Proj1", "T-Proj2", "T-Ref", "T-Seq", "T-Succ", "T-True", "T-Unit", "T-Var", "T-Zero",
    ]);
    // With and without a store in the judgment: every rule's TeX renders either way.
    for (const r of [...Object.values(S.typingRules), ...Object.values(S.rules), ...Object.values(S.typingRulesFor(ch9)), ...Object.values(S.evalRules(ch9))]) {
      expect(r.section).toMatch(/^§\d+\.\d+(, Figure \d+-\d+)?$/);
      expect(r.summary.length).toBeGreaterThan(20);
      expect(() => katex.renderToString(r.tex, { throwOnError: true })).not.toThrow();
    }
    expect(S.typingRulesFor(ch9)["T-If"]!.tex).not.toContain("Sigma");
    expect(S.typingRules["T-If"]!.tex).toContain(String.raw`\Gamma \mid \Sigma \vdash`);
    expect(S.evalRules(ch9)["E-If"]!.tex).not.toContain("mu");
    expect(S.rules["E-If"]!.tex).toContain(String.raw`\mid \mu'`);
    expect(S.rules["E-IfTrue"]!.tex).not.toContain("mu'");
    expect(S.typingRulesFor(ch9)["T-If"]!.tex).toContain(String.raw`\Gamma \vdash`);
    expect(S.rules["E-AppAbs"]!.tex).toContain("T_{11}");
    expect(S.rules["E-AppAbs"]!.section).toBe("§9.2, Figure 9-1");
  });
});

describe("simple: evaluation derivation checker", () => {
  /** A term and a store from which it can step. */
  const stepsArb = fc
    .oneof(
      termArb.map((t) => ({ t, store: [] as S.Store })),
      closedArb.map(({ t }) => ({ t, store: [] as S.Store })),
      stateArb.map(({ t, store }) => ({ t, store })),
      // Some way into a run, where the store has been written to.
      fc.tuple(stateArb, fc.nat(6)).map(([{ t, store }, n]) => {
        const ev = S.evaluate(t, n, 3000, { store });
        return { t: ev.final, store: ev.store };
      }),
    )
    .filter(({ t, store }) => S.step(t, { store }) !== null);
  const ruleArb = fc.constantFrom(...Object.keys(S.rules));
  const stepOf = ({ t, store }: { t: Term; store: S.Store }) => S.step(t, { store })!;
  /** The judgment with one of its stores replaced. */
  const withStore = (c: S.Step, side: "storeFrom" | "storeTo", store: S.Store): S.Step => ({ storeFrom: c.storeFrom ?? [], storeTo: c.storeTo ?? [], ...c, [side]: store });
  const grown = (store: S.Store | undefined): S.Store => [...(store ?? []), { loc: "l9", value: S.zero }];

  it("has the application rules, the arithmetic rules and those of chapters 11 and 13", () => {
    expect(Object.keys(S.evalRules({ features: ["bool", "nat"] }))).toEqual([...Object.keys(L.rules), ...Object.keys(A.rules)]);
    expect(Object.keys(S.rules).slice(0, 13)).toEqual([...Object.keys(L.rules), ...Object.keys(A.rules)]);
    expect(Object.keys(S.rules).slice(13).sort()).toEqual([
      "E-Ascribe", "E-Ascribe1", "E-Assign", "E-Assign1", "E-Assign2", "E-Case", "E-CaseInl", "E-CaseInr", "E-Deref", "E-DerefLoc", "E-Fix", "E-FixBeta",
      "E-Inl", "E-Inr", "E-Let", "E-LetV", "E-Pair1", "E-Pair2", "E-PairBeta1", "E-PairBeta2", "E-Proj1", "E-Proj2", "E-Ref", "E-RefV", "E-Seq", "E-SeqNext",
    ]);
  });

  it("accepts every derivation the evaluator produces", () =>
    prop(stepsArb, (s) => expect(S.checkStep(stepOf(s))).toMatchObject({ ok: true }), 1500));

  it("rejects any rule other than the evaluator's at the root (determinacy)", () =>
    prop(fc.tuple(stepsArb, ruleArb), ([s, rule]) => {
      const d = stepOf(s);
      if (rule !== d.rule) expect(S.checkStep({ ...d, rule }).ok).toBe(false);
    }, 1500));

  it("accepts only the evaluator's result for a given term and store", () =>
    prop(fc.tuple(stepsArb, termArb, ruleArb), ([s, wrong, rule]) => {
      const d = stepOf(s);
      if (S.alphaEq(wrong, d.conclusion.to)) return;
      const premises = S.rules[rule]!.premises === 1 && d.premises.length === 1 ? d.premises : [];
      expect(S.checkStep({ rule, conclusion: { ...d.conclusion, to: wrong }, premises }).ok).toBe(false);
    }, 1500));

  it("no checked derivation starts from a term that cannot step", () =>
    prop(fc.tuple(termArb.filter((t) => S.step(t) === null), termArb, ruleArb), ([t, to, rule]) => {
      const premises = S.rules[rule]!.premises === 1 ? [S.step(p("pred 0"))!] : [];
      expect(S.checkStep({ rule, conclusion: { from: t, to }, premises }).ok).toBe(false);
    }));

  it("rejects a derivation in which any one part has been altered", () =>
    prop(fc.tuple(stepsArb, termArb, fc.nat(), fc.constantFrom("to", "premise-from", "premise-to")), ([s, stray, at, where]) => {
      const d = stepOf(s);
      const swap = (orig: Term) => {
        const m = replaceAt(orig, at % S.size(orig), stray);
        return S.alphaEq(m, orig) ? null : m;
      };
      if (where === "to") {
        const m = swap(d.conclusion.to);
        // (A new cell may be given any unused location, so a changed location alone can still be right.)
        if (m && !(d.rule === "E-RefV" && m.tag === "loc")) expect(S.checkStep({ ...d, conclusion: { ...d.conclusion, to: m } }).ok).toBe(false);
      } else if (d.premises[0]) {
        const c = d.premises[0].conclusion;
        const m = swap(where === "premise-from" ? c.from : c.to);
        const altered = where === "premise-from" ? { ...c, from: m! } : { ...c, to: m! };
        // A premise about the wrong term is the fault of the node that asked for it; a premise
        // that ends somewhere wrong is at fault itself (or something above it is).
        if (m) {
          const verdict = S.checkStep({ ...d, premises: [{ ...d.premises[0], conclusion: altered }] });
          expect(verdict.ok).toBe(false);
          if (!verdict.ok && where === "premise-from") expect(verdict.path).toEqual([]);
          if (!verdict.ok && where === "premise-to") expect(verdict.path[0]).toBe(0);
        }
      }
    }, 2500));

  it("rejects a derivation in which a store has been altered anywhere", () =>
    prop(
      fc.tuple(stepsArb, fc.nat(), fc.constantFrom("from", "to", "to-all-the-way", "drop", "change-value")),
      ([s, at, where]) => {
        const d = stepOf(s);
        const paths = nodes(d);
        const path = paths[at % paths.length]!;
        let changed = true;
        const edit = (n: StepDeriv): StepDeriv => {
          const c = n.conclusion;
          if (where === "from") return { ...n, conclusion: withStore(c, "storeFrom", grown(c.storeFrom)) };
          if (where === "to") return { ...n, conclusion: withStore(c, "storeTo", grown(c.storeTo)) };
          if (where === "drop" && c.storeTo?.length) return { ...n, conclusion: withStore(c, "storeTo", c.storeTo.slice(1)) };
          // (An assignment overwrites a cell, so what that cell held before does not matter: skip E-Assign.)
          if (where === "change-value" && c.storeFrom?.length && n.rule !== "E-Assign") {
            const [head, ...rest] = c.storeFrom;
            return { ...n, conclusion: withStore(c, "storeFrom", [{ loc: head!.loc, value: S.pair(head!.value, S.unit) }, ...rest]) };
          }
          changed = false;
          return n;
        };
        // "to-all-the-way": every step from the root down to the rule with no premise ends in a store
        // with one more cell, consistently. Only the topmost rule can be at fault, and it is.
        const all = (n: StepDeriv): StepDeriv => ({ ...n, conclusion: withStore(n.conclusion, "storeTo", grown(n.conclusion.storeTo)), premises: n.premises.map(all) });
        const altered = where === "to-all-the-way" ? all(d) : alterAt(d, path, edit);
        if (!changed) return;
        const verdict = S.checkStep(altered);
        expect(verdict.ok).toBe(false);
        if (!verdict.ok && where === "to-all-the-way") expect(verdict.path.length).toBe(paths.length - 1);
      },
      3000,
    ));

  it("accepts a result that differs only in bound names, but not in annotations", () => {
    const from = p("(λx:Nat. λy:Bool. x) 0");
    expect(S.checkStep({ rule: "E-AppAbs", conclusion: { from, to: p("λq:Bool. 0") }, premises: [] })).toMatchObject({ ok: true });
    expect(S.checkStep({ rule: "E-AppAbs", conclusion: { from, to: p("λy:Nat. 0") }, premises: [] })).toMatchObject({ ok: false, condition: "result" });
  });

  it("names the first failing condition and where it is", () => {
    const node = (rule: string, from: string, to: string, premises: StepDeriv[] = []): StepDeriv => ({ rule, conclusion: { from: p(from), to: p(to) }, premises });
    const id = "(λx:Nat. x)";
    // Passing in an argument that is not finished: call by value forbids it.
    expect(S.checkStep(node("E-AppAbs", `${id} (pred 0)`, "pred 0"))).toMatchObject({
      ok: false, path: [], condition: "argument-is-value", message: expect.stringContaining("numbers such as `0` and `succ 0`"),
    });
    expect(S.checkStep(node("E-AppAbs", `${id} (succ 0)`, "succ 0"))).toMatchObject({ ok: true });
    expect(S.checkStep(node("E-AppAbs", `${id} x`, "x"))).toMatchObject({ ok: false, condition: "argument-is-value" });
    expect(S.checkStep(node("E-AppAbs", `${id} 0`, "succ 0"))).toMatchObject({ ok: false, condition: "result" });
    expect(S.checkStep(node("E-AppAbs", "0 0", "0"))).toMatchObject({
      ok: false, condition: "conclusion-shape", message: expect.stringContaining("`(λx:T11. t12) v2`"),
    });
    // Working on the argument before the function part is finished.
    expect(
      S.checkStep(node("E-App2", `(${id} ${id}) (pred 0)`, `(${id} ${id}) 0`, [node("E-PredZero", "pred 0", "0")])),
    ).toMatchObject({ ok: false, condition: "function-is-value" });
    expect(S.checkStep(node("E-App1", `(pred 0) 0`, `0 0`, [node("E-PredZero", "pred 0", "0")]))).toMatchObject({ ok: true });
    expect(S.checkStep(node("E-If", `if ${id} true then 0 else 0`, "if true then 0 else 0", [node("E-AppAbs", `${id} true`, "true")]))).toMatchObject({ ok: true });
    expect(S.checkStep(node("E-PredSucc", "pred (succ (λx:Nat. x))", "λx:Nat. x"))).toMatchObject({ ok: false, condition: "numeric-value" });
    expect(
      S.checkStep(node("E-Succ", `succ (${id} (pred 0))`, `succ (pred 0)`, [node("E-AppAbs", `${id} (pred 0)`, "pred 0")])),
    ).toMatchObject({ ok: false, path: [0], rule: "E-AppAbs", condition: "argument-is-value" });
    expect(S.checkStep(node("T-App", "0", "0"))).toMatchObject({ ok: false, condition: "unknown-rule" });
  });

  it("reports an unfinished derivation as incomplete and never throws", () => {
    const from = p("(λx:Nat. x) (pred 0)");
    const to = p("(λx:Nat. x) 0");
    const loose = (d: unknown) => S.checkStep(d as StepDeriv);
    expect(loose(undefined)).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "E-App2", conclusion: { from }, premises: [] })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(loose({ rule: "E-App2", conclusion: { from, to } })).toMatchObject({ ok: false, condition: "premise-count" });
    expect(loose({ rule: "E-App2", conclusion: { from, to }, premises: new Array(1) })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    expect(loose({ rule: "E-App2", conclusion: { from, to }, premises: [{ rule: "E-PredZero", premises: [] }] })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    expect(loose({ rule: "E-App2", conclusion: { from: { tag: "app" }, to: 3 }, premises: [{ rule: "E-PredZero", conclusion: { from: 1, to: 2 }, premises: [] }] }).ok).toBe(false);
  });
});
