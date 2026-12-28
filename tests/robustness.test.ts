// Totality and beginner-facing parser messages (slips found
// in a review). Nothing a student can type, and nothing evaluation
// can reach from it, may make a public function throw.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import * as A from "../src/core/arith/index.ts";
import * as L from "../src/core/lambda/index.ts";
import * as S from "../src/core/simple/index.ts";
import * as T from "../src/core/tyarith/index.ts";
import { findViolation } from "../src/core/variants.ts";
import { ALL_FEATURES, type Feature } from "../src/core/simple/index.ts";
import { prop } from "../testing/support/choices";
import { alterAt, nodes, p, pc, stateArb, termArb } from "../testing/support/simpleGen";

/** The input from the review: 505 characters that grow into a very deep application. */
const DEEP_SOURCE = "(λs:Nat. λz:Nat. " + "s (".repeat(60) + "z" + ")".repeat(60) + ") (λh:Nat. λq:Nat. h q" + " y".repeat(100) + ") (λq:Nat. q) (λq:Nat. q)";

const failure = (r: { ok: boolean; message?: string }): string => {
  if (r.ok) throw new Error("expected a parse error");
  return r.message ?? "";
};
const err = (src: string, opts: S.LanguageOptions = {}) => failure(S.parse(src, opts));

describe("totality: nothing throws on deep or growing terms", () => {
  it("the 505-character term from the review stops as too large, in both calculi", () => {
    expect(DEEP_SOURCE.length).toBe(505);
    const t = p(DEEP_SOURCE);
    const run = S.evaluate(t);
    expect(run.outcome).toBe("too-large");
    expect(run.steps.length).toBeGreaterThan(0);
    // Everything else still answers about the term the run stopped at.
    expect(() => [S.print(run.final), S.classify(run.final), S.step(run.final), S.typeOf([], run.final), S.size(run.final)]).not.toThrow();
    expect(S.typeOf([], t)).toMatchObject({ ok: false });

    const erased = L.parse(DEEP_SOURCE.replaceAll(":Nat", ""));
    if (!erased.ok) throw new Error(erased.message);
    expect(L.evaluate(erased.value).outcome).toBe("too-large");
  });

  it("a term that grows on every step stops as too large or out of fuel", () => {
    const grow = L.parse("(λx. x x x) (λx. x x x)");
    if (!grow.ok) throw new Error(grow.message);
    expect(["too-large", "out-of-fuel"]).toContain(L.evaluate(grow.value).outcome);
    expect(S.evaluate(p("fix (λf:Nat→Nat. λn:Nat. succ (f n)) 0".replace("fix (", "(fix (").replace(") 0", ")) 0"))).outcome).toMatch(/too-large|out-of-fuel/);
  });

  it("hand-built chains far deeper than any source can be are handled by every entry point", () => {
    for (const n of [1_500, 20_000]) {
      // simple: f x x x … and λ. λ. λ. …, succ (succ (…)), !(!(!…)), a; (a; (a; …))
      let chain: S.Term = S.v("f");
      let nest: S.Term = S.v("x");
      let num: S.Term = S.zero;
      let seq: S.Term = S.unit;
      for (let i = 0; i < n; i++) {
        chain = S.app(chain, S.v("x"));
        nest = S.lam("x", S.Nat, S.deref(nest));
        num = S.succ(num);
        seq = S.seq(S.unit, seq);
      }
      for (const t of [chain, nest, num, seq, S.app(nest, chain)]) {
        expect(() => {
          S.print(t);
          S.print(t, { ascii: true });
          S.size(t);
          S.depth(t);
          S.isValue(t);
          S.wellFormed(t);
          S.step(t);
          S.classify(t);
          S.evaluate(t, 3);
          S.typeOf([], t);
          S.typeOf(pc("f:Nat, x:Nat"), t);
          S.checkStep({ rule: "E-App1", conclusion: { from: t, to: t }, premises: [] });
          S.checkStep({ rule: "E-Succ", conclusion: { from: t, to: t }, premises: [{ rule: "E-Succ", conclusion: { from: t, to: t }, premises: [] }] });
          S.checkTyping({ rule: "T-App", conclusion: { ctx: [], term: t, type: S.Nat }, premises: [] });
          S.checkTyping({ rule: "T-Succ", conclusion: { ctx: [], term: t, type: S.Nat }, premises: [{ rule: "T-Zero", conclusion: { ctx: [], term: t, type: S.Nat }, premises: [] }] });
          S.printStep({ from: t, to: t });
          S.printTyping({ ctx: [], term: t, type: S.Nat });
          S.storeWellTyped([], [{ loc: "l0", type: S.Nat }], [{ loc: "l0", value: t }]);
          findViolation(null, t);
          findViolation("simple/no-app2", t);
        }).not.toThrow();
      }

      let lchain: L.Term = L.v("f");
      let lnest: L.Term = L.v("x");
      for (let i = 0; i < n; i++) {
        lchain = L.app(lchain, L.v("x"));
        lnest = L.lam("x", lnest);
      }
      for (const t of [lchain, lnest, L.app(lnest, lchain)]) {
        expect(() => {
          L.print(t);
          L.size(t);
          L.step(t);
          L.classify(t);
          L.evaluate(t, 3);
          L.checkStep({ rule: "E-App1", conclusion: { from: t, to: t }, premises: [] });
        }).not.toThrow();
      }

      let anum: A.Term = A.zero;
      let aif: A.Term = A.tru;
      for (let i = 0; i < n; i++) {
        anum = A.pred(A.succ(anum));
        aif = A.ite(aif, A.tru, A.fls);
      }
      for (const t of [anum, aif]) {
        expect(() => {
          A.print(t);
          A.size(t);
          A.isValue(t);
          A.step(t);
          A.classify(t);
          A.evaluate(t, 3);
          A.checkStep({ rule: "E-Pred", conclusion: { from: t, to: t }, premises: [] });
          T.typeOf(t);
          T.step(t, { variant: "tyarith/no-pred-zero" });
          T.evaluate(t, 3);
          T.checkTyping({ rule: "T-Pred", conclusion: { term: t, type: T.Nat }, premises: [] });
          findViolation("tyarith/no-pred-zero", t as S.Term);
        }).not.toThrow();
      }
    }
  });

  it("a term too deep to print is shown as a placeholder, never as a crash", () => {
    let t: S.Term = S.v("f");
    for (let i = 0; i < 100_000; i++) t = S.app(t, S.v("x"));
    expect(S.print(t)).toBe("(a term too large to show)");
    expect(S.evaluate(t).outcome).toBe("too-large");
    expect(S.typeOf(pc("f:Nat, x:Nat"), t)).toMatchObject({ ok: false, condition: "too-large" });
    expect(findViolation(null, t)).toMatchObject({ kind: "none" });
  });

  it("the longest sources a student can type are parsed or refused, and what parses can be worked on", () => {
    const fill = (unit: string, tail = "") => unit.repeat(Math.floor((2000 - tail.length) / unit.length)) + tail;
    const sources = [
      fill("("),
      fill("(", "x") + ")".repeat(999),
      "(".repeat(999) + "x" + ")".repeat(999),
      fill("succ ", "0"),
      fill("pred ", "0"),
      fill("λx:Nat. ", "x"),
      fill("!", "x"),
      fill("ref ", "0"),
      fill("fix ", "x"),
      "x" + fill(".1"),
      fill("a; ", "a"),
      fill("x ", "x"),
      fill("{x, ", "x") + "}".repeat(400),
      fill("if x then x else ", "x"),
      fill("let x = 0 in ", "x"),
      fill("x as Nat ").trim(),
      fill("inl ", "x") + " as Nat+Nat".repeat(3),
      fill("case x of inl y ⇒ y | inr z ⇒ ", "x"),
      "x := " + fill("(x := ", "x") + ")".repeat(300),
      "λx:" + fill("Nat→", "Nat") + ". x",
      "λx:" + fill("Ref ", "Nat") + ". x",
      "λx:" + fill("(", "Nat") + ")".repeat(900) + ". x",
      "9".repeat(2000),
      "f 999999999",
    ];
    for (const src of sources) {
      expect(src.length).toBeLessThanOrEqual(4000);
      expect(() => {
        const r = S.parse(src);
        if (!r.ok) return expect(r.message.length).toBeGreaterThan(10);
        const t = r.value;
        S.print(t);
        S.step(t);
        S.classify(t);
        S.evaluate(t, 100);
        const typed = S.typeOf(pc("x:Nat, a:Unit, f:Nat→Nat"), t);
        if (typed.ok) S.checkTyping(typed.deriv);
        findViolation(null, t);
        const back = S.parse(S.print(t));
        expect(back.ok && S.termEq(back.value, t)).toBe(true);
      }, src.slice(0, 40)).not.toThrow();
      expect(() => [A.parse(src), L.parse(src), S.parseType(src), S.parseContext(src), S.parseStore(src), S.parseStoreTyping(src)]).not.toThrow();
    }
  });

  it("printing a term and reading it back works even when the printed form is far longer than a source may be", () => {
    const t = p("f" + " 64".repeat(30));
    const printed = S.print(t);
    expect(printed.length).toBeGreaterThan(10_000);
    const back = S.parse(printed);
    expect(back.ok && S.termEq(back.value, t)).toBe(true);
    // The cap on a source still holds for what a student can type.
    expect(failure(S.parse("x ".repeat(2001)))).toMatch(/too long/i);
  });
});

describe("the derivation checker says what kind of trouble it met", () => {
  let deep: S.Term = S.v("f");
  for (let i = 0; i < 200_000; i++) deep = S.app(deep, S.v("x"));

  it("too large is its own verdict, with a plain message", () => {
    const v = S.checkStep({ rule: "E-App1", conclusion: { from: deep, to: deep }, premises: [{ rule: "E-App1", conclusion: { from: deep, to: deep }, premises: [] }] });
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(["too-large", "premise-from", "premise-count", "premise-to"]).toContain(v.condition);
      expect(v.message).not.toMatch(/undefined|RangeError|stack/i);
    }
    const w = S.checkTyping({ rule: "T-App", conclusion: { ctx: [], term: deep, type: S.Nat }, premises: [] });
    expect(w).toMatchObject({ ok: false });
  });

  it("a judgment with a piece missing is incomplete, and no message ever says `undefined`", () => {
    const holes: unknown[] = [undefined, null, {}, { tag: "app" }, { tag: "succ", t: undefined }, { tag: "abs", param: "x", body: S.zero }, { tag: "nope" }, 3, "x"];
    for (const from of holes)
      for (const to of holes) {
        const d = { rule: "E-Succ", conclusion: { from, to }, premises: [] } as unknown as S.StepDeriv;
        const v = S.checkStep(d);
        expect(v).toMatchObject({ ok: false, condition: "incomplete" });
        expect(JSON.stringify(v)).not.toContain("undefined");
        const w = S.checkTyping({ rule: "T-Succ", conclusion: { ctx: [], term: from, type: to }, premises: [] } as unknown as S.TypingDeriv);
        expect(w).toMatchObject({ ok: false, condition: "incomplete" });
        expect(JSON.stringify(w)).not.toContain("undefined");
        expect(A.checkStep({ rule: "E-Succ", conclusion: { from, to }, premises: [] } as unknown as A.StepDeriv)).toMatchObject({ ok: false, condition: "incomplete" });
        expect(L.checkStep({ rule: "E-App1", conclusion: { from, to }, premises: [] } as unknown as L.StepDeriv)).toMatchObject({ ok: false, condition: "incomplete" });
      }
    for (const bad of [undefined, null, 3, "x", [{ name: "x" }], [{ name: 3, type: S.Nat }]]) {
      expect(() => S.typeOf(bad as unknown as S.Ctx, S.zero)).not.toThrow();
      expect(S.checkTyping({ rule: "T-Zero", conclusion: { ctx: bad, term: S.zero, type: S.Nat }, premises: [] } as unknown as S.TypingDeriv)).toMatchObject({ ok: false, condition: "incomplete" });
    }
    expect(S.typeOf("x" as unknown as S.Ctx, S.zero)).toMatchObject({ ok: false, condition: "bad-context" });
    expect(S.typeOf([], S.zero, { storeTyping: 3 as unknown as S.StoreTyping })).toMatchObject({ ok: false });
  });

  it("no derivation built by the evaluator or by typeOf, intact or altered, is ever reported as an internal error", () =>
    prop(stateArb, ({ sigma, store, t }) => {
      const typed = S.typeOf([], t, { storeTyping: sigma });
      if (!typed.ok) throw new Error(typed.message);
      const verdicts: ReturnType<typeof S.checkTyping>[] = [S.checkTyping(typed.deriv)];
      for (const path of nodes(typed.deriv).slice(0, 12)) {
        verdicts.push(S.checkTyping(alterAt(typed.deriv, path, (n) => ({ ...n, rule: "T-Zero" }))));
        verdicts.push(S.checkTyping(alterAt(typed.deriv, path, (n) => ({ ...n, premises: [] }))));
        verdicts.push(S.checkTyping(alterAt(typed.deriv, path, (n) => ({ ...n, conclusion: { ...n.conclusion, term: S.unit } }))));
      }
      const d = S.step(t, { store });
      if (d) {
        verdicts.push(S.checkStep(d));
        for (const path of nodes(d)) {
          verdicts.push(S.checkStep(alterAt(d, path, (n) => ({ ...n, rule: "E-AppAbs" }))));
          verdicts.push(S.checkStep(alterAt(d, path, (n) => ({ ...n, conclusion: { ...n.conclusion, from: n.conclusion.to } }))));
        }
      }
      for (const v of verdicts) if (!v.ok) expect(v.condition).not.toMatch(/internal-error|too-large/);
    }));

  it("no checker throws on a derivation with arbitrary terms in it", () =>
    prop(fc.tuple(termArb, termArb, fc.constantFrom(...Object.keys(S.rules))), ([a, b, rule]) => {
      const v = S.checkStep({ rule, conclusion: { from: a, to: b }, premises: [{ rule, conclusion: { from: b, to: a }, premises: [] }] });
      if (!v.ok) expect(v.condition).not.toBe("internal-error");
    }));
});

describe("words of later chapters are reserved from the start", () => {
  const WORDS = ["unit", "let", "in", "as", "fix", "ref", "inl", "inr", "case", "of", "fst", "snd"];
  const sets: Feature[][] = [[], ["bool"], ["nat"], ["bool", "nat"], ["bool", "nat", "unit"], ["bool", "nat", "pair", "sum"], ["bool", "nat", "let", "fix", "ascribe"], ["nat", "ref"], [...ALL_FEATURES]];

  it("none of them is ever read as a variable, whatever features are on", () => {
    for (const features of sets)
      for (const w of WORDS) {
        for (const src of [w, `f ${w}`, `${w} x`, `λ${w}:Nat. 0`, `λx:Nat. ${w}`]) {
          const r = S.parse(src, { features });
          if (r.ok) expect(JSON.stringify(r.value), `${src} with ${features.join()}`).not.toContain(`"name":"${w}"`);
        }
        expect(S.parse(`λ${w}:Nat. 0`, { features }).ok, `λ${w} with ${features.join()}`).toBe(false);
        expect(S.parseContext(`${w}:Nat`, { features }).ok).toBe(false);
      }
  });

  it("with the feature off they are named as outside the language in use", () => {
    const core: Feature[] = ["bool", "nat"];
    for (const w of ["unit", "let", "as", "fix", "ref", "inl", "inr", "case"]) expect(err(w, { features: core }), w).toMatch(/not part of the language in use/);
    for (const w of ["in", "of"]) expect(err(`x ${w} y`, { features: core }), w).toMatch(/not part of the language in use/);
    for (const src of ["λx:Unit. x", "λx:Ref Nat. x", "λx:Nat×Nat. x", "λx:Nat*Nat. x", "λx:Nat+Nat. x"])
      expect(err(src, { features: core }), src).toMatch(/not part of the language in use/);
    for (const src of ["x; y", "!x", "x := y", "{x, y}"]) expect(err(src, { features: core }), src).toMatch(/not part of the language in use/);
    // The untyped and arithmetic languages keep their own vocabularies.
    expect(err("true", { features: ["nat"] })).toMatch(/not part of the language in use/);
    expect(err("succ 0", { features: ["bool"] })).toMatch(/not part of the language in use/);
  });

  it("`fst` and `snd` point at the notation this tool uses", () => {
    expect(err("fst p")).toMatch(/`p\.1` and `p\.2`/);
    expect(err("snd p")).toMatch(/`p\.1` and `p\.2`/);
  });

  it("references bring `unit` with them, and so do sequences", () => {
    expect(S.activeFeatures({ features: ["nat", "ref"] }).has("unit")).toBe(true);
    expect(S.activeFeatures({ features: ["nat", "seq"] }).has("unit")).toBe(true);
    expect(S.parse("unit", { features: ["nat", "ref"] }).ok).toBe(true);
    expect(S.activeFeatures({ features: ["nat"] }).has("unit")).toBe(false);
  });
});

describe("type names and near-miss spellings", () => {
  it("a type name is never a variable or a parameter", () => {
    for (const name of ["Nat", "Bool", "Unit", "Ref"]) {
      expect(err(name), name).toMatch(/is the name of a type/);
      expect(err(`f ${name}`), name).toMatch(/is the name of a type/);
      expect(err(`λ${name}:Nat. 0`), name).toMatch(/is the name of a type, so it cannot be a variable name/);
      expect(failure(S.parseContext(`${name}:Nat`)), name).toMatch(/is the name of a type/);
      expect(err(`let ${name} = 0 in 0`), name).toMatch(/is the name of a type/);
    }
    expect(err("Nat", { features: ["bool"] })).toMatch(/name of a type|not part of the language/);
  });

  it("wrong capital letters get a hint about the right spelling", () => {
    expect(err("True")).toBe("`True` is not a word of this language. Write `true`, all in lower case.");
    expect(err("TRUE")).toMatch(/Write `true`/);
    expect(err("False")).toMatch(/Write `false`/);
    expect(err("If x then y else z")).toMatch(/Write `if`/);
    expect(err("λx:bool. x")).toBe("Type names start with a capital letter: write `Bool`, not `bool`.");
    expect(err("λx:nat. x")).toMatch(/write `Nat`, not `nat`/);
    expect(err("λx:int. x")).toMatch(/`Nat`/);
    expect(err("λx:Int. x")).toMatch(/called `Nat` here/);
    expect(err("λx:unit. x")).toMatch(/written `Unit`, with a capital letter/);
    expect(err("λx:ref Nat. x")).toMatch(/written `Ref T`, with a capital letter/);
    expect(failure(S.parseType("bool"))).toMatch(/write `Bool`/);
    expect(failure(S.parseContext("x:bool"))).toMatch(/write `Bool`/);
    // The smaller languages give the same help.
    expect(failure(A.parse("True"))).toMatch(/Write `true`/);
    expect(failure(A.parse("Succ 0"))).toMatch(/Write `succ`/);
    expect(failure(T.parseType("bool"))).toMatch(/write `Bool`/);
    expect(failure(T.parseType("Int"))).toMatch(/`Nat`/);
  });
});

describe("messages for common beginner slips", () => {
  it("a missing dot, a missing annotation, a typing statement in place of a term", () => {
    expect(err("λx:Bool x")).toBe("A `.` must separate the parameter `x:Bool` from the body of the function, as in `λx:Bool. …`. Found `x` instead.");
    expect(err("λx. x")).toBe("Every parameter needs a type, written after a colon, as in `λx:Nat. …`. Here `λx` is followed by `.`.");
    expect(err("λx. x", { features: ["bool"] })).toMatch(/as in `λx:Bool\. …`/);
    expect(err("λx x")).toMatch(/Every parameter needs a type/);
    for (const src of ["x : Nat", "λx:Nat. x : Nat", "0 : Nat", "f x: Nat→Nat"]) expect(err(src), src).toMatch(/typing statement .* not a term/);
  });

  it("a number glued to a name", () => {
    expect(err("1x")).toBe("`1x` runs a number straight into a name. Put a space between them (`1 x`), or start the name with a letter.");
    expect(err("0x")).toMatch(/`0x` runs a number straight into a name/);
    expect(err("f 12abc")).toMatch(/`12abc` runs a number/);
    expect(S.parse("x1").ok).toBe(true);
    const lam = L.parse("1x");
    expect(lam.ok).toBe(false);
  });

  it("a number where a type belongs", () => {
    expect(err("λx:3. x")).toBe("`3` is a number, not a type. A type says what kind of value something is, such as `Nat`.");
    expect(err("λx:3. x", { features: ["bool"] })).toMatch(/such as `Bool`/);
    expect(failure(S.parseType("0"))).toMatch(/is a number, not a type/);
    expect(failure(S.parseType("Nat→1"))).toMatch(/is a number, not a type/);
  });

  it("contexts written the way the book writes them", () => {
    const ctx = (src: string) => failure(S.parseContext(src));
    expect(ctx("Γ")).toMatch(/book's name for "some context".*write the actual list/);
    expect(ctx("Γ, x:Nat")).toMatch(/book's name/);
    for (const src of ["·", "{}"]) expect(ctx(src), src).toMatch(/To write the empty context, leave this blank or write `∅`/);
    // `empty` is how the ASCII printer writes an empty list, so it is read as one.
    for (const src of ["", "  ", "∅", "empty"]) expect(S.parseContext(src)).toEqual({ ok: true, value: [] });
    expect(S.parseContext("∅, x:Nat")).toEqual({ ok: true, value: pc("x:Nat") });
    expect(ctx("x:Nat, y")).toMatch(/the type of `y`/);
    expect(ctx("x:Nat y:Nat")).toBe("Put a comma between the entries of the list, before `y`.");
  });

  it("a long explanation is separated from what was found", () => {
    for (const src of ["{a}", "inl 0", "case s of inr y ⇒ 0", "let x 0 in x", "x:Nat, y"]) {
      const m = src.includes(":") ? failure(S.parseContext(src)) : err(src);
      expect(m, src).not.toMatch(/[a-z`…] but found/.test(m) && m.length > 90 ? /$^/ : /\bundefined\b/);
      expect(m).toMatch(/found|Found/);
    }
    expect(err("{a}")).toBe("A pair is written `{t1, t2}`, with a comma between its two parts. Expected `,` here but found `}`.");
  });
});

describe("wording that depends on the calculus", () => {
  const stepNode = (rule: string, from: string, to: string, premises: S.StepDeriv[] = []): S.StepDeriv => ({ rule, conclusion: { from: p(from), to: p(to) }, premises });

  it("E-App2 does not call the left half a function where any value is allowed", () => {
    expect(S.rules["E-App2"]!.summary).not.toMatch(/function/);
    expect(L.rules["E-App2"]!.summary).toMatch(/function/);
    const v = S.checkStep(stepNode("E-App2", "(pred 0) (pred 0)", "(pred 0) 0", [stepNode("E-PredZero", "pred 0", "0")]));
    expect(v).toMatchObject({ ok: false, rule: "E-App2" });
    if (!v.ok) expect(v.message).toMatch(/^E-App2 works on the argument only after the left half of the application is finished\./);
    const w = L.checkStep({ rule: "E-App2", conclusion: { from: L.app(L.app(L.v("a"), L.v("b")), L.v("c")), to: L.v("c") }, premises: [{ rule: "E-App1", conclusion: { from: L.v("c"), to: L.v("c") }, premises: [] }] });
    expect(w).toMatchObject({ ok: false });
  });

  it("the sentence listing the values matches the features in use", () => {
    const said = (features: Feature[]) => {
      const v = S.checkStep(stepNode("E-AppAbs", "(λx:Nat. x) (pred 0)", "pred 0"), { features });
      if (v.ok) throw new Error("accepted");
      return v.message;
    };
    expect(said(["nat"])).toMatch(/number/);
    expect(said(["nat"])).not.toMatch(/`true`|pair|location|unit/);
    expect(said(["bool", "nat"])).toMatch(/`true`/);
    expect(said([...ALL_FEATURES])).toMatch(/pair/);
    expect(said([...ALL_FEATURES])).toMatch(/unit/);
  });

  it("lambda's E-AppAbs message puts the variable in code quotes", () => {
    const from = L.app(L.lam("x", L.v("x")), L.lam("y", L.v("y")));
    const v = L.checkStep({ rule: "E-AppAbs", conclusion: { from, to: L.v("x") }, premises: [] });
    expect(v).toMatchObject({ ok: false });
    if (!v.ok) expect(v.message).toMatch(/`x`/);
  });

  it("T-Var says that the rightmost binding counts when a name is listed twice", () => {
    const v = S.checkTyping({ rule: "T-Var", conclusion: { ctx: pc("x:Nat, x:Bool"), term: p("x"), type: S.Nat }, premises: [] });
    expect(v).toMatchObject({ ok: false, condition: "result-type" });
    if (!v.ok) expect(v.message).toMatch(/rightmost/);
    const plain = S.checkTyping({ rule: "T-Var", conclusion: { ctx: pc("x:Bool"), term: p("x"), type: S.Nat }, premises: [] });
    if (!plain.ok) expect(plain.message).not.toMatch(/rightmost/);
  });

  it("long terms inside a message are cut in the middle", () => {
    const big = p(`(λx:Nat. x) (${"succ (".repeat(150)}pred 0${")".repeat(150)})`);
    const v = S.checkStep({ rule: "E-AppAbs", conclusion: { from: big, to: big }, premises: [] });
    expect(v).toMatchObject({ ok: false });
    if (!v.ok) {
      expect(v.message.length).toBeLessThan(700);
      expect(v.message).toContain("…");
    }
    const r = S.typeOf([], p(`iszero (λx:Nat. ${"succ (".repeat(150)}x${")".repeat(150)})`));
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.message.length).toBeLessThan(700);
  });

  it("the empty context is always shown as ∅", () => {
    expect(S.printTyping({ ctx: [], term: S.zero, type: S.Nat })).toBe("∅ ⊢ 0 : Nat");
    expect(S.printContext([])).toBe("∅");
    expect(S.typeOf([], p("x"))).toMatchObject({ ok: false, message: expect.stringContaining("the context `∅`") });
    const v = S.checkTyping({ rule: "T-Var", conclusion: { ctx: [], term: p("x"), type: S.Nat }, premises: [] });
    if (!v.ok) expect(v.message).toContain("`∅`");
  });

  it("the blame goes to the node that makes a wrong claim, not to the rule that uses it", () => {
    const ctx = pc("f:Nat→Nat");
    const d: S.TypingDeriv = {
      rule: "T-App",
      conclusion: { ctx, term: p("f 0"), type: S.Nat },
      premises: [
        { rule: "T-Var", conclusion: { ctx, term: p("f"), type: S.Nat }, premises: [] },
        { rule: "T-Zero", conclusion: { ctx, term: p("0"), type: S.Nat }, premises: [] },
      ],
    };
    expect(S.checkTyping(d)).toMatchObject({ ok: false, path: [0], rule: "T-Var", condition: "result-type" });
  });
});

// ---- Slips found in a review -------------------------------------------------

/** `let v0 = {0,0} in let v1 = {v0,v0} in … in 0`: each `let` doubles the size of the type before it. */
const doubling = (lets: number): S.Term => {
  let src = "let v0 = {0,0} in ";
  for (let i = 1; i < lets; i++) src += `let v${i} = {v${i - 1},v${i - 1}} in `;
  return p(src + "0");
};
/** What `f` gives and how many milliseconds it took. */
const timed = <X,>(f: () => X): [X, number] => {
  const start = performance.now();
  const x = f();
  return [x, performance.now() - start];
};

describe("types that double in size are stopped, not followed", () => {
  it("a short chain of doubling lets is typed and checked as usual", () => {
    const r = S.typeOf([], doubling(12));
    expect(r.ok && S.printType(r.type)).toBe("Nat");
    if (r.ok) expect(S.checkTyping(r.deriv)).toMatchObject({ ok: true });
  });

  for (const lets of [22, 40])
    it(`${lets} doubling lets: typeOf, findViolation and evaluate each answer too-large well within a second`, () => {
      const t = doubling(lets);
      const [typed, ms1] = timed(() => S.typeOf([], t));
      expect(typed).toMatchObject({ ok: false, condition: "too-large", message: "A type in this term is too large to work with here. Try a smaller term." });
      const [found, ms2] = timed(() => findViolation(null, t));
      expect(found).toMatchObject({ kind: "none", why: "too-large" });
      const [ran, ms3] = timed(() => S.evaluate(t));
      expect(ran.outcome).toBe("too-large");
      for (const ms of [ms1, ms2, ms3]) expect(ms).toBeLessThan(1000);
    });

  /** A type with 2^40 nodes that takes forty objects: every pair uses the one before it twice. */
  const huge = Array.from({ length: 40 }).reduce<S.Type>((ty) => S.prod(ty, ty), S.Nat);

  for (const lets of [22, 40])
    it(`a derivation for ${lets} doubling lets, built by hand with shared types, is refused by checkTyping within a second`, () => {
      // The derivation a student's page could hold: T-Let all the way down, each claim made with the doubled type.
      let ctx: S.Ctx = [];
      let ty: S.Type = S.prod(S.Nat, S.Nat);
      const pair = (c: S.Ctx, term: S.Term, type: S.Type, of: S.Type | null, name: string): S.TypingDeriv => {
        const part = (): S.TypingDeriv => (of ? { rule: "T-Var", conclusion: { ctx: c, term: S.v(name), type: of }, premises: [] } : { rule: "T-Zero", conclusion: { ctx: c, term: p("0"), type: S.Nat }, premises: [] });
        return { rule: "T-Pair", conclusion: { ctx: c, term, type }, premises: [part(), part()] };
      };
      const levels: { ctx: S.Ctx; bound: S.TypingDeriv; name: string; type: S.Type }[] = [];
      for (let i = 0; i < lets; i++) {
        const prev = i === 0 ? null : levels[i - 1]!;
        const term = prev ? S.pair(S.v(prev.name), S.v(prev.name)) : p("{0,0}");
        levels.push({ ctx, bound: pair(ctx, term, ty, prev ? prev.type : null, prev?.name ?? ""), name: `v${i}`, type: ty });
        ctx = [...ctx, { name: `v${i}`, type: ty }];
        ty = S.prod(ty, ty);
      }
      let d: S.TypingDeriv = { rule: "T-Zero", conclusion: { ctx, term: p("0"), type: S.Nat }, premises: [] };
      for (let i = lets - 1; i >= 0; i--) {
        const l = levels[i]!;
        d = { rule: "T-Let", conclusion: { ctx: l.ctx, term: S.letIn(l.name, l.bound.conclusion.term, d.conclusion.term), type: S.Nat }, premises: [l.bound, d] };
      }
      const [v, ms] = timed(() => S.checkTyping(d));
      expect(v).toMatchObject({ ok: false, condition: "too-large" });
      expect(ms).toBeLessThan(1000);
    });

  it("a huge type made of shared parts is measured, compared and printed at once", () => {
    const [facts, ms] = timed(() => [S.typeTooLarge(huge), S.typeTooLarge(S.prod(S.Nat, S.Nat)), S.typeEq(huge, huge), S.wellFormedType(huge), S.printType(huge)]);
    expect(facts).toEqual([true, false, true, false, "(a type too large to show)"]);
    expect(ms).toBeLessThan(1000);
    expect(S.printTyping({ ctx: [{ name: "x", type: huge }], term: p("x"), type: huge })).toBe("x:(a type too large to show) ⊢ x : (a type too large to show)");
  });

  it("a huge type in a context, a store typing or a claim is too large, whatever the rule", () => {
    const [verdicts, ms] = timed(() => [
      S.typeOf([{ name: "x", type: huge }], p("x")),
      S.typeOf([], S.loc("l0"), { storeTyping: [{ loc: "l0", type: huge }] }),
      S.checkTyping({ rule: "T-Var", conclusion: { ctx: [{ name: "x", type: huge }], term: p("x"), type: huge }, premises: [] }),
      S.checkTyping({ rule: "T-Zero", conclusion: { ctx: [], term: p("0"), type: S.Nat, storeTyping: [{ loc: "l0", type: huge }] }, premises: [] }),
      S.storeWellTyped([], [{ loc: "l0", type: huge }], [{ loc: "l0", value: p("0") }]),
    ]);
    for (const v of verdicts.slice(0, 4)) expect(v).toMatchObject({ ok: false, condition: "too-large" });
    expect(verdicts[4]!.ok).toBe(false);
    expect(ms).toBeLessThan(1000);
  });

  it("the cap is far above any type a lesson uses", () => {
    expect(S.MAX_TYPE_SIZE).toBeGreaterThanOrEqual(5000);
    const r = S.typeOf([], doubling(11));
    expect(r.ok).toBe(true);
  });
});

describe("a wrong rule is reported at the root before its premises are filled in", () => {
  const blankT = null as unknown as S.TypingDeriv;
  const blankE = null as unknown as S.StepDeriv;
  const emptyT: S.TypingDeriv = { rule: "", conclusion: { ctx: [], term: p("0"), type: S.Nat }, premises: [] };

  it("T-App on `0`, with blank, missing or unfinished premises", () => {
    const c = { ctx: [], term: p("0"), type: S.Nat };
    for (const premises of [[], [blankT, blankT], [emptyT, emptyT], [blankT]])
      expect(S.checkTyping({ rule: "T-App", conclusion: c, premises })).toEqual({
        ok: false,
        path: [],
        rule: "T-App",
        condition: "conclusion-shape",
        message: "T-App only gives a type to a term that looks like `t1 t2`. The term below the line is `0`.",
      });
  });

  it("E-Pair2 on a pair whose first part is not finished, and E-App1 on `pred 0`", () => {
    const pair2 = { from: p("{pred 0, pred 0}"), to: p("{pred 0, 0}") };
    for (const premises of [[], [blankE]]) {
      expect(S.checkStep({ rule: "E-Pair2", conclusion: pair2, premises })).toMatchObject({ ok: false, path: [], rule: "E-Pair2", condition: "first-is-value" });
      expect(S.checkStep({ rule: "E-App1", conclusion: { from: p("pred 0"), to: p("0") }, premises })).toMatchObject({ ok: false, path: [], rule: "E-App1", condition: "conclusion-shape" });
    }
    // A side condition on the store is part of the conclusion too.
    expect(S.checkStep({ rule: "E-Assign", conclusion: { from: S.assign(S.loc("l0"), p("0")), to: p("unit"), storeFrom: [], storeTo: [] }, premises: [blankE] })).toMatchObject({
      path: [],
      condition: "location-in-store",
    });
  });

  it("a rule that does fit is asked for its premises, and what depends on a premise still comes after the premise", () => {
    expect(S.checkTyping({ rule: "T-App", conclusion: { ctx: [], term: p("(λx:Nat. x) 0"), type: S.Nat }, premises: [] })).toMatchObject({ path: [], condition: "premise-count" });
    expect(S.checkTyping({ rule: "T-App", conclusion: { ctx: [], term: p("(λx:Nat. x) 0"), type: S.Nat }, premises: [blankT, blankT] })).toMatchObject({ path: [0], condition: "incomplete" });
    expect(S.checkStep({ rule: "E-Pair2", conclusion: { from: p("{0, pred 0}"), to: p("{0, 0}") }, premises: [blankE] })).toMatchObject({ path: [0], condition: "incomplete" });
    // The claim `Bool` is wrong for this application, but that is only known from the premises: the bad premise is blamed first.
    const bad: S.TypingDeriv = { rule: "T-Zero", conclusion: { ctx: [], term: p("0"), type: S.Bool }, premises: [] };
    const fn = S.typeOf([], p("λx:Nat. x"));
    if (!fn.ok) throw new Error("no type");
    expect(S.checkTyping({ rule: "T-App", conclusion: { ctx: [], term: p("(λx:Nat. x) 0"), type: S.Bool }, premises: [fn.deriv, bad] })).toMatchObject({ path: [1], rule: "T-Zero" });
  });

  it("blanking every premise of a sound derivation never blames the rule at its root", () =>
    prop(stateArb, (s) => {
      const typed = S.typeOf([], s.t, { storeTyping: s.sigma });
      if (typed.ok && typed.deriv.premises.length)
        expect(S.checkTyping({ ...typed.deriv, premises: typed.deriv.premises.map(() => blankT) })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
      const d = S.step(s.t, { store: s.store });
      if (d?.premises.length) expect(S.checkStep({ ...d, premises: [blankE] })).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    }));

  it("the rule of another construct is refused at the root for every generated term", () =>
    prop(fc.tuple(termArb, fc.constantFrom("E-App1", "E-If", "E-Pair2", "E-Proj1", "E-Case", "E-Let", "E-Seq", "E-Assign1", "E-Fix")), ([t, rule]) => {
      const shape: Record<string, string> = { "E-App1": "app", "E-If": "if", "E-Pair2": "pair", "E-Proj1": "proj", "E-Case": "case", "E-Let": "let", "E-Seq": "seq", "E-Assign1": "assign", "E-Fix": "fix" };
      if (t.tag === shape[rule]) return;
      expect(S.checkStep({ rule, conclusion: { from: t, to: t }, premises: [blankE] })).toMatchObject({ ok: false, path: [], rule, condition: "conclusion-shape" });
    }));
});

describe("nothing public throws on a half-built or damaged value", () => {
  const junk = fc.oneof(
    fc.anything(),
    fc.constantFrom<unknown>(null, undefined, 0, "", [], {}, { tag: "app" }, { tag: "abs", param: "x" }, { tag: "succ" }, { tag: "if", guard: { tag: "true" } }, { tag: "pair", fst: { tag: "zero" } }, { tag: "nope" }),
    // A real term with one part knocked out.
    fc.tuple(termArb, fc.nat(40), fc.constantFrom<unknown>(undefined, null, 7, {}, { tag: "succ" })).map(([t, at, by]) => {
      let n = 0;
      const damage = (x: unknown): unknown => {
        if (!x || typeof x !== "object") return x;
        if (n++ === at) return by;
        return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, damage(v)]));
      };
      return damage(t);
    }),
  );
  const outcomes = ["value", "stuck", "out-of-fuel", "too-large"];
  const kinds = ["value", "steps", "stuck"];

  it("simple: printers give text, and the evaluator, the typechecker and the checkers give an ordinary answer", () =>
    prop(fc.tuple(junk, junk), ([x, y]) => {
      const t = x as S.Term;
      const ty = y as S.Type;
      for (const text of [
        S.print(t),
        S.print(t, { ascii: true }),
        S.printType(ty),
        S.printTyping({ ctx: y, term: x, type: y, storeTyping: y } as S.Typing),
        S.printTyping(x as S.Typing),
        S.printStep({ from: x, to: y, storeFrom: y, storeTo: x } as S.Step),
        S.printStep(x as S.Step, { ascii: true }),
        S.printStore(x as S.Store),
        S.printContext(x as S.Ctx),
        S.printStoreTyping(x as S.StoreTyping),
        S.explainStuck(t).message,
        S.explainStuck(p("pred 0"), { store: x as S.Store }).message,
      ]) {
        expect(typeof text).toBe("string");
        expect(text).not.toMatch(/undefined|\[object/);
      }
      expect(typeof S.isValue(t)).toBe("boolean");
      expect(kinds).toContain(S.classify(t));
      expect(kinds).toContain(S.classify(p("pred 0"), { store: x as S.Store }));
      expect(outcomes).toContain(S.evaluate(t, 20).outcome);
      expect(outcomes).toContain(S.evaluate(p("pred 0"), 20, 100, { store: x as S.Store }).outcome);
      expect(S.typeOf(x as S.Ctx, t, { storeTyping: y as S.StoreTyping }).ok).toBe(false);
      expect(S.checkClaimedStep(t, y as S.Term, "E-App1", { store: x as S.Store, storeTo: y as S.Store }).ok).toBe(false);
      expect(S.storeWellTyped(x as S.Ctx, y as S.StoreTyping, x as S.Store)).toBeDefined();
      expect(S.inferStoreTyping(x as S.Store, { storeTyping: y as S.StoreTyping })).toBeDefined();
      expect(findViolation(null, t)).toMatchObject({ kind: "none" });
      if (!S.wellFormed(t)) {
        expect(S.step(t)).toBeNull();
        expect(S.classify(t)).toBe("stuck");
        expect(S.explainStuck(t).kind).toBe("not-a-term");
      }
    }));

  it("arith, lambda and tyarith: the same", () =>
    prop(fc.tuple(junk, junk), ([x, y]) => {
      for (const text of [
        A.print(x as A.Term),
        A.explainStuck(x as A.Term).message,
        L.print(x as L.Term),
        L.explainStuck(x as L.Term).message,
        T.printType(x as T.Type),
        T.printTyping({ term: x, type: y } as T.Typing),
        T.printTyping(x as T.Typing),
        T.explainStuck(x as A.Term).message,
      ]) {
        expect(typeof text).toBe("string");
        expect(text).not.toMatch(/undefined|\[object/);
      }
      expect(kinds).toContain(A.classify(x as A.Term));
      expect(kinds).toContain(L.classify(x as L.Term));
      expect(kinds).toContain(T.classify(x as A.Term));
      expect(outcomes).toContain(A.evaluate(x as A.Term, 20).outcome);
      expect(outcomes).toContain(L.evaluate(x as L.Term, 20).outcome);
      expect(outcomes).toContain(T.evaluate(x as A.Term, 20).outcome);
      expect(typeof A.isValue(x as A.Term)).toBe("boolean");
      expect(typeof A.isNumeric(x as A.Term)).toBe("boolean");
      expect(typeof L.isValue(x as L.Term)).toBe("boolean");
      expect(A.checkClaimedStep(x as A.Term, y as A.Term, "E-If")).toBeDefined();
      expect(L.checkClaimedStep(x as L.Term, y as L.Term, "E-App1")).toBeDefined();
      expect(T.checkClaimedStep(x as A.Term, y as A.Term, "E-If")).toBeDefined();
      expect(T.typeOf(x as A.Term)).toBeDefined();
      if (!A.wellFormed(x)) {
        expect(A.step(x as A.Term)).toBeNull();
        expect(A.classify(x as A.Term)).toBe("stuck");
        expect(T.typeOf(x as A.Term).ok).toBe(false);
      }
      if (!L.wellFormed(x)) {
        expect(L.step(x as L.Term)).toBeNull();
        expect(L.classify(x as L.Term)).toBe("stuck");
      }
    }));

  it("a missing part prints as `?`, and the rest prints as usual", () => {
    const half = (x: unknown) => x as S.Term;
    expect(S.print(half({ tag: "app" }))).toBe("? ?");
    expect(S.print(half({ tag: "abs", param: "x" }))).toBe("λx:?. ?");
    expect(S.print(half({ tag: "pair", first: p("0") }))).toBe("{0, ?}");
    expect(S.print(half(null))).toBe("?");
    expect(S.printType({ tag: "Arrow", from: S.Nat } as unknown as S.Type)).toBe("Nat→?");
    expect(S.printTyping({ term: { tag: "succ" } } as unknown as S.Typing)).toBe("? ⊢ succ ? : ?");
    expect(S.printStep({ from: { tag: "if" } } as unknown as S.Step)).toBe("if ? then ? else ? ⟶ ?");
    expect(S.printStep({ from: p("0"), to: p("0"), storeFrom: [{ loc: "l0" }] } as unknown as S.Step)).toBe("0 | l0 ↦ ? ⟶ 0 | ∅");
    expect(S.printContext([{ name: "x" }] as unknown as S.Ctx)).toBe("x:?");
    expect(A.print({ tag: "if", guard: A.tru } as unknown as A.Term)).toBe("if true then ? else ?");
    expect(L.print({ tag: "app", fn: { tag: "var", name: "x" } } as unknown as L.Term)).toBe("x ?");
    expect(L.print({ tag: "abs" } as unknown as L.Term)).toBe("λ?. ?");
    // A half-built term cannot step and is never classed as a value. (`isValue` itself only looks at the outside of a term.)
    expect([S.step(half({ tag: "app" })), S.classify(half({ tag: "abs" })), S.evaluate(half({ tag: "app" })).outcome, S.isValue(half(null)), S.isValue(half({ tag: "pair" }))]).toEqual([null, "stuck", "stuck", false, false]);
  });
});

describe("messages for slips found in a review", () => {
  const bn: Feature[] = ["bool", "nat"];

  it("two store entries with no comma, or with `;`, are told to use a comma", () => {
    const store = (src: string) => failure(S.parseStore(src));
    expect(store("l0 ↦ 0 l1 ↦ 1")).toBe("Put a comma between the entries of the list, before `l1`.");
    expect(store("l0 ↦ λx:Nat. x l1 ↦ 0")).toBe("Put a comma between the entries of the list, before `l1`.");
    expect(store("l0 ↦ 0; l1 ↦ 1")).toBe("The entries of a store are separated by commas, not by `;`. Write a comma before `l1`.");
    // The same family of message as a context and a store typing give.
    expect(failure(S.parseStoreTyping("l0:Nat l1:Nat"))).toBe("Put a comma between the entries of the list, before `l1`.");
    expect(failure(S.parseContext("x:Nat y:Nat"))).toBe("Put a comma between the entries of the list, before `y`.");
    expect(failure(S.parseContext("x:Nat; y:Nat"))).toMatch(/separated by commas, not by `;`/);
    expect(S.parseStore("l0 ↦ 0, l1 ↦ l0").ok).toBe(true);
  });

  it("a store entry that is not a value is described truthfully", () => {
    const variable = failure(S.parseStore("l0 ↦ x"));
    expect(variable).toMatch(/^A store only holds values, the finished answers such as `0` or a function\. `x` is a variable, not a value\./);
    expect(variable).not.toMatch(/step/);
    expect(failure(S.parseStore("l0 ↦ pred 0"))).toMatch(/`pred 0` is not a value: it is a term that has not been worked out to a finished answer\./);
    expect(failure(S.parseStore("l0 ↦ succ true"))).not.toMatch(/could still take a step/);
  });

  it("a store or a store typing may not list a location twice", () => {
    expect(failure(S.parseStore("l0 ↦ 0, l0 ↦ 1"))).toBe("The location `l0` is listed twice. Each location appears once.");
    expect(failure(S.parseStoreTyping("l0:Nat, l0:Bool"))).toBe("The location `l0` is listed twice. Each location appears once.");
  });

  it("names like `l0` are kept for store locations whenever references are on", () => {
    const binder = (after: string) =>
      `Names like \`l0\` stand for store locations (the places where reference cells are kept while a program runs), so \`l0\` cannot be a variable name. Pick another name after \`${after}\`, such as \`x\`.`;
    expect(err("λl0:Nat. l0")).toBe(binder("λ"));
    expect(err("let l0 = 0 in l0")).toBe(binder("let"));
    expect(err("case x of inl l0 ⇒ 0 | inr y ⇒ 0")).toBe(binder("inl"));
    expect(err("case x of inl y ⇒ 0 | inr l0 ⇒ 0")).toBe(binder("inr"));
    expect(err("λl0:Nat. l0", { features: ["nat", "ref"] })).toBe(binder("λ"));
    expect(err("succ l0")).toBe(
      "`l0` is the name of a store location: a place where a reference cell is kept while a program runs. A program cannot mention one directly, and a variable cannot have such a name. Use another name, such as `x`.",
    );
    expect(err("λl12:Nat. 0")).toMatch(/^Names like `l12` stand for store locations/);
    // Without references the names are ordinary, and so are names that only start that way.
    expect(S.parse("λl0:Nat. l0", { features: bn }).ok).toBe(true);
    for (const src of ["λl:Nat. l", "λl0x:Nat. l0x", "λlo:Nat. lo", "λx1:Nat. x1"]) expect(S.parse(src).ok, src).toBe(true);
  });

  it("every state the machine prints reads back, even for a program that tries to bind `l0`", () => {
    // Before the fix `λl0:Nat. l0` parsed, and its printed form read back as a location.
    for (const src of ["(λx:Ref Nat. !x) (ref 0)", "let r = ref (λx:Nat. x) in (!r) 0", "(λx:Ref Nat. λy:Nat. x := y) (ref 0) 0"]) {
      const run = S.evaluate(p(src));
      for (const d of run.steps) {
        const { to, storeTo } = d.conclusion;
        const back = S.parse(S.print(to), { locations: true });
        expect(back.ok && S.alphaEq(back.value, to), S.print(to)).toBe(true);
        const store = S.parseStore(S.printStore(storeTo ?? []));
        expect(store.ok && S.storeEq(store.value, storeTo ?? []), S.printStore(storeTo ?? [])).toBe(true);
      }
    }
  });
  it("any printed state reads back", () =>
    prop(stateArb, (s) => {
      for (const ascii of [false, true]) {
        const back = S.parse(S.print(s.t, { ascii }), { locations: true });
        expect(back.ok && S.alphaEq(back.value, s.t)).toBe(true);
        const store = S.parseStore(S.printStore(s.store, { ascii }));
        expect(store.ok && S.storeEq(store.value, s.store)).toBe(true);
        const sigma = S.parseStoreTyping(S.printStoreTyping(s.sigma, { ascii }));
        expect(sigma.ok && S.storeTypingEq(sigma.value, s.sigma)).toBe(true);
      }
    }));

  it("a location is only read where references are part of the language", () => {
    expect(S.parse("l0", { locations: true }).ok).toBe(true);
    expect(S.parse("l0", { locations: true, features: ["nat", "ref"] }).ok).toBe(true);
    expect(err("l0", { locations: true, features: bn })).toBe("`l0` cannot be used here: references (`ref`, `!`, `:=` and the types `Ref T`) are not part of the language in use.");
    expect(S.parse("l0 0", { features: bn })).toMatchObject({ ok: true, value: S.app(S.v("l0"), S.zero) });
  });

  it("a capital letter on any keyword of the language in use gets the lower-case hint", () => {
    const lower = (word: string) => `\`${word}\` is not a word of this language. Write \`${word.toLowerCase()}\`, all in lower case.`;
    expect(err("Inl 0 as Nat+Nat")).toBe(lower("Inl"));
    expect(err("Inr 0 as Nat+Nat")).toBe(lower("Inr"));
    expect(err("Fix f")).toBe(lower("Fix"));
    expect(err("Let x = 0 in x")).toBe(lower("Let"));
    expect(err("Case x of inl y ⇒ y | inr z ⇒ z")).toBe(lower("Case"));
    expect(err("let x = 0 In x")).toBe(lower("In"));
    expect(err("case x Of inl y ⇒ y | inr z ⇒ z")).toBe(lower("Of"));
    expect(err("0 As Nat")).toBe(lower("As"));
    expect(err("FIX f")).toBe("`FIX` is not a word of this language. Write `fix`, all in lower case.");
    expect(err("Ref 0")).toBe("`Ref` is the name of a type. To make a new reference cell, write `ref t`, in lower case.");
    expect(err("Unit")).toBe("`Unit` is the name of a type. The value of that type is written `unit`, in lower case.");
    expect(err("Fst x")).toBe("The parts of a pair `p` are written `p.1` and `p.2` here, not with `Fst`.");
    expect(err("Snd x")).toBe("The parts of a pair `p` are written `p.1` and `p.2` here, not with `Snd`.");
    // Every word of the full language, with its first letter or all letters in capitals.
    for (const word of ["true", "false", "if", "then", "else", "succ", "pred", "iszero", "unit", "as", "let", "in", "inl", "inr", "case", "of", "fix", "ref"])
      for (const spelt of [word[0]!.toUpperCase() + word.slice(1), word.toUpperCase()]) {
        const r = S.parse(`${spelt} x`);
        expect(r.ok, spelt).toBe(false);
        if (!r.ok && !["Unit", "Ref"].includes(spelt)) expect(r.message, spelt).toContain(`\`${word}\``);
      }
  });

  it("`.1` and `.2` with pairs off are named as outside the language in use", () => {
    const gate = (n: number) => `\`.${n}\` cannot be used here: pairs (\`{t1, t2}\`, \`t.1\`, \`t.2\` and the types \`T1×T2\`) are not part of the language in use.`;
    expect(err("x.1", { features: bn })).toBe(gate(1));
    expect(err("x.2", { features: bn })).toBe(gate(2));
    expect(err("inl x.1 as Nat+Nat", { features: ["nat", "sum"] })).toBe(gate(1));
    expect(err("(λx:Nat. x).2 0", { features: bn })).toBe(gate(2));
    // The same family as the other constructs that are switched off.
    expect(err("{0, 0}", { features: bn })).toMatch(/pairs \(.*\) are not part of the language in use\.$/);
    expect(S.parse("x.1", { features: ["nat", "pair"] }).ok).toBe(true);
  });

  it("a pair in round brackets points at the curly brackets", () => {
    expect(err("(0, true)")).toBe("Parentheses only group one term. A pair is written with curly brackets: `{0, true}`.");
    expect(err("(λx:Nat. x) (succ 0, 0)")).toBe("Parentheses only group one term. A pair is written with curly brackets: `{succ 0, 0}`.");
    expect(err("(x, y, z)")).toMatch(/^Parentheses only group one term\. A pair is written with curly brackets: `\{/);
    // With pairs off there is no pair to point at.
    expect(err("(0, true)", { features: bn })).not.toMatch(/curly/);
  });

  it("`;` where a `let` needs `in`", () => {
    const shape = "A `let` is written `let x = t1 in t2`: after the term that `x` stands for comes the word `in`, and then the term that uses `x`.";
    expect(err("let x = 0; x")).toBe(`${shape} If the \`;\` was meant to end the first part, write \`in\` there instead. Expected \`in\` here but found the end of the input.`);
    expect(err("let x = 0; x", { features: ["nat", "let"] })).toBe(`${shape} Write \`in\` here instead of \`;\`.`);
    expect(err("let x = 0 x")).toMatch(/Expected `in` here/);
    // A `;` that really is a sequence is left alone.
    expect(S.parse("let x = unit; 0 in x").ok).toBe(true);
    expect(S.parse("let x = 0 in unit; x").ok).toBe(true);
  });

  it("an empty store, context or store typing has a name in plain ASCII", () => {
    const ascii = { ascii: true };
    expect([S.printStore([], ascii), S.printContext([], ascii), S.printStoreTyping([], ascii)]).toEqual(["empty", "empty", "empty"]);
    expect(S.printStep({ from: p("ref 0"), to: S.loc("l0"), storeFrom: [], storeTo: [{ loc: "l0", value: p("0") }] }, ascii)).toBe("ref 0 | empty --> l0 | l0 |-> 0");
    expect(S.printStep({ from: p("pred 0"), to: p("0"), storeFrom: [], storeTo: [] }, { ascii: true, stores: true })).toBe("pred 0 | empty --> 0 | empty");
    expect(S.printTyping({ ctx: [], term: p("0"), type: S.Nat }, ascii)).toBe("empty |- 0 : Nat");
    expect(S.printTyping({ ctx: [], term: p("0"), type: S.Nat, storeTyping: [] }, { ascii: true, stores: true })).toBe("empty | empty |- 0 : Nat");
    expect(S.printTyping({ ctx: [], term: p("0"), type: S.Nat, storeTyping: [] }, { stores: true })).toBe("∅ | ∅ ⊢ 0 : Nat");
    // Each of them reads back, and so does the book's symbol and a blank.
    for (const src of ["empty", "∅", "", "  "]) {
      expect(S.parseStore(src)).toMatchObject({ ok: true, value: [] });
      expect(S.parseContext(src)).toMatchObject({ ok: true, value: [] });
      expect(S.parseStoreTyping(src)).toMatchObject({ ok: true, value: [] });
    }
    // A variable may still be called `empty`.
    expect(S.parseContext("empty:Nat")).toMatchObject({ ok: true, value: [{ name: "empty", type: S.Nat }] });
    expect(S.parse("λempty:Nat. empty").ok).toBe(true);
  });
});
