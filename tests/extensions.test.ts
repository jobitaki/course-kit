// The simple extensions of the textbook, chapter 11 (unit, sequencing, ascription,
// let, pairs, sums, fix) and the references of chapter 13, by example. The
// properties that hold for every term (safety, agreement with a reference
// typechecker, the checkers accepting exactly the right derivations) are in
// simple.test.ts, which runs them over the whole language.
import { describe, expect, it } from "vitest";
import katex from "katex";
import * as fc from "fast-check";
import * as S from "../src/core/simple/index.ts";
import * as T from "../src/core/tyarith/index.ts";
import type { Feature } from "../src/core/simple/index.ts";
import { prop } from "../testing/support/choices";
import { nearMissArb, p, pc, pl, ps, pst, pt, stateArb, termArb } from "../testing/support/simpleGen";

const err = (src: string, opts: S.LanguageOptions = {}): string => {
  const r = S.parse(src, opts);
  if (r.ok) throw new Error(`${src} parsed as ${S.print(r.value)}`);
  return r.message;
};
/** The source printed back, to show how it was read. */
const read = (src: string, opts: S.LanguageOptions = {}) => S.print(opts.locations ? pl(src) : p(src));
const typeOf = (src: string, sigma = "", ctx = "") => {
  const r = S.typeOf(pc(ctx), pl(src), { storeTyping: pst(sigma) });
  return r.ok ? S.printType(r.type) : `${r.rule}/${r.condition}`;
};
const message = (r: { ok: boolean; message?: string }) => (r.ok ? "accepted" : r.message!);
/** Runs a term and gives the rules used (with the rule at the top of each derivation in brackets), the result and the store. */
function run(src: string, fuel = 100) {
  const ev = S.evaluate(p(src), fuel);
  const top = (d: S.StepDeriv): string => (d.premises[0] ? top(d.premises[0]) : d.rule);
  return {
    rules: ev.steps.map((d) => (d.premises.length ? `${d.rule}[${top(d)}]` : d.rule)),
    final: S.print(ev.final),
    store: S.printStore(ev.store),
    outcome: ev.outcome,
  };
}
const ev = (rule: string, from: string, to: string, sf = "", st = sf, premises: S.StepDeriv[] = []): S.StepDeriv => ({
  rule,
  conclusion: { from: pl(from), to: pl(to), storeFrom: ps(sf), storeTo: ps(st) },
  premises,
});
const ty = (rule: string, ctx: string, term: string, type: string, premises: S.TypingDeriv[] = [], sigma = ""): S.TypingDeriv => ({
  rule,
  conclusion: { ctx: pc(ctx), term: pl(term), type: pt(type), storeTyping: pst(sigma) },
  premises,
});

describe("extensions: types", () => {
  it("→ binds loosest, then +, then ×, then Ref; all group to the right", () => {
    expect(pt("Nat×Bool+Unit→Ref Nat")).toEqual(S.arrow(S.sum(S.prod(S.Nat, S.Bool), S.Unit), S.refTo(S.Nat)));
    expect(pt("Ref Nat×Bool")).toEqual(S.prod(S.refTo(S.Nat), S.Bool));
    expect(pt("Ref Ref Nat")).toEqual(S.refTo(S.refTo(S.Nat)));
    expect(pt("Nat×Bool×Unit")).toEqual(S.prod(S.Nat, S.prod(S.Bool, S.Unit)));
    expect(pt("Nat+Bool+Unit")).toEqual(S.sum(S.Nat, S.sum(S.Bool, S.Unit)));
    expect(pt("Nat*Bool")).toEqual(pt("Nat×Bool"));
    expect(pt("Nat->Nat+Nat")).toEqual(S.arrow(S.Nat, S.sum(S.Nat, S.Nat)));
  });

  it("prints with the fewest parentheses that keep the type", () => {
    for (const [src, shown] of [
      ["(Nat×Bool)+Unit", "Nat×Bool+Unit"],
      ["Nat×(Bool+Unit)", "Nat×(Bool+Unit)"],
      ["(Nat×Bool)×Unit", "(Nat×Bool)×Unit"],
      ["Nat×(Bool×Unit)", "Nat×Bool×Unit"],
      ["(Nat+Bool)+Unit", "(Nat+Bool)+Unit"],
      ["Ref (Nat→Nat)", "Ref (Nat→Nat)"],
      ["Ref (Nat×Nat)", "Ref (Nat×Nat)"],
      ["(Ref Nat)×Nat", "Ref Nat×Nat"],
      ["Ref (Ref Nat)", "Ref Ref Nat"],
      ["(Nat→Nat)×Nat", "(Nat→Nat)×Nat"],
      ["Nat+(Nat→Nat)", "Nat+(Nat→Nat)"],
      ["Nat→(Nat+Nat)", "Nat→Nat+Nat"],
    ] as const) {
      expect(S.printType(pt(src)), src).toBe(shown);
      expect(pt(shown)).toEqual(pt(src));
    }
    expect(S.printType(pt("Nat×Bool→Ref Unit"), { ascii: true })).toBe("Nat*Bool->Ref Unit");
  });

  it("explains a type that is cut short or misspelt", () => {
    const bad = (src: string) => message(S.parseType(src));
    expect(bad("Ref")).toMatch(/type/);
    expect(bad("Nat×")).toMatch(/Expected a type/);
    expect(bad("Nat+")).toMatch(/Expected a type/);
    expect(bad("Nat=>Nat")).toBe("The arrow in a function type is written `→` or `->`, not `=>`.");
    expect(bad("unit")).toMatch(/written `Unit`, with a capital letter/);
  });
});

describe("extensions: parser and printer", () => {
  it("a sequence binds loosest and groups to the right", () => {
    expect(p("a; b; c")).toEqual(S.seq(S.v("a"), S.seq(S.v("b"), S.v("c"))));
    expect(read("(a; b); c")).toBe("(a; b); c");
    // The body of a λ, an else, a let and the last branch of a case reach as far right as they can, across `;`.
    expect(p("λx:Unit. a; b")).toEqual(S.lam("x", S.Unit, S.seq(S.v("a"), S.v("b"))));
    expect(read("(λx:Unit. a); b")).toBe("(λx:Unit. a); b");
    expect(p("if a then b else c; d")).toEqual(S.ite(S.v("a"), S.v("b"), S.seq(S.v("c"), S.v("d"))));
    expect(read("if a then b; c else d")).toBe("if a then (b; c) else d");
    expect(p("let x = 0 in x; x")).toEqual(S.letIn("x", S.zero, S.seq(S.v("x"), S.v("x"))));
    expect(read("{a; b, c}")).toBe("{a; b, c}");
    expect(err("x;")).toMatch(/Expected a term/);
    expect(err("; x")).toMatch(/Expected a term/);
  });

  it("a sequence or an assignment that is a body is printed in parentheses, and reads back the same", async () => {
    // The parser does not need them, but a reader may take the `;` or `:=` to end the body.
    expect(read("λc:Ref Bool. c := true; !c")).toBe("λc:Ref Bool. (c := true; !c)");
    expect(read("λc:Ref Bool. c := true")).toBe("λc:Ref Bool. (c := true)");
    expect(read("let x = 0 in x; x")).toBe("let x = 0 in (x; x)");
    expect(read("let c = ref 0 in c := 0")).toBe("let c = ref 0 in (c := 0)");
    expect(read("if a then b else c; d")).toBe("if a then b else (c; d)");
    expect(read("if a then b else c := d")).toBe("if a then b else (c := d)");
    expect(read("case s of inl x ⇒ x := 0 | inr y ⇒ y := 0")).toBe("case s of inl x ⇒ (x := 0) | inr y ⇒ (y := 0)");
    expect(read("case s of inl x ⇒ (x; x) | inr y ⇒ y; y")).toBe("case s of inl x ⇒ (x; x) | inr y ⇒ (y; y)");
    expect(S.print(p("λx:Unit. x; x"), { ascii: true })).toBe("lambda x:Unit. (x; x)");
    // Nothing else gains parentheses: a body of any other shape, and a sequence that is not a body.
    expect(read("λx:Nat. succ x")).toBe("λx:Nat. succ x");
    expect(read("λx:Nat. λy:Nat. x")).toBe("λx:Nat. λy:Nat. x");
    expect(read("let x = 0 in let y = x in y")).toBe("let x = 0 in let y = x in y");
    expect(read("a := b; !a")).toBe("a := b; !a");
    expect(read("(λx:Unit. x); y")).toBe("(λx:Unit. x); y");
    // For every pair of terms: each body form shows the parentheses, and parse inverts print.
    await prop(fc.tuple(termArb, termArb, fc.boolean(), fc.boolean()), ([a, b, isSeq, ascii]) => {
      const inner = isSeq ? S.seq(a, b) : S.assign(a, b);
      const shown = `(${S.print(inner, { ascii })})`;
      const hosts = [S.lam("x", S.Nat, inner), S.letIn("x", S.zero, inner), S.ite(S.tru, S.zero, inner), S.caseOf(S.v("s"), "x", inner, "y", inner)];
      for (const host of hosts) {
        const printed = S.print(host, { ascii });
        expect(printed.endsWith(shown)).toBe(true);
        expect(S.parse(printed, { locations: true })).toEqual({ ok: true, value: host });
      }
      expect(S.print(hosts[3]!, { ascii })).toContain(`${shown} | inr y`);
    });
  });

  it("ascription is looser than application and may repeat", () => {
    expect(p("f x as Nat")).toEqual(S.ascribe(S.app(S.v("f"), S.v("x")), S.Nat));
    expect(p("x as Nat as Nat")).toEqual(S.ascribe(S.ascribe(S.v("x"), S.Nat), S.Nat));
    expect(p("f (x as Nat)")).toEqual(S.app(S.v("f"), S.ascribe(S.v("x"), S.Nat)));
    expect(read("(λx:Nat. x) as Nat→Nat")).toBe("(λx:Nat. x) as Nat→Nat");
    expect(p("λx:Nat. x as Nat")).toEqual(S.lam("x", S.Nat, S.ascribe(S.v("x"), S.Nat)));
  });

  it("let", () => {
    expect(p("let x = 0 in succ x")).toEqual(S.letIn("x", S.zero, S.succ(S.v("x"))));
    expect(read("let x = (let y = 0 in y) in x")).toBe("let x = (let y = 0 in y) in x");
    expect(read("let x = 0 in let y = x in y")).toBe("let x = 0 in let y = x in y");
    expect(read("f (let x = 0 in x)")).toBe("f (let x = 0 in x)");
    expect(err("let x 0 in x")).toBe("After `let x` comes `=` and the term that `x` stands for, as in `let x = … in …`. Found `0` instead.");
    expect(err("let = 0 in x")).toMatch(/Expected a variable name after `let`/);
    expect(err("let x = 0 x")).toMatch(/`in`/);
    expect(err("let in = 0 in x")).toMatch(/word of the language/);
  });

  it("pairs and their parts", () => {
    expect(p("{0, true}")).toEqual(S.pair(S.zero, S.tru));
    expect(p("p.1.2")).toEqual(S.proj(S.proj(S.v("p"), 1), 2));
    // A projection belongs to the atom just before it.
    expect(p("f p.1")).toEqual(S.app(S.v("f"), S.proj(S.v("p"), 1)));
    expect(p("(f p).2")).toEqual(S.proj(S.app(S.v("f"), S.v("p")), 2));
    expect(p("succ p.1")).toEqual(S.succ(S.proj(S.v("p"), 1)));
    expect(p("{0, true}.1")).toEqual(S.proj(S.pair(S.zero, S.tru), 1));
    expect(read("(λx:Nat. x).1")).toBe("(λx:Nat. x).1");
    expect(read("(!r).1")).toBe("(!r).1");
    expect(p("!r.1")).toEqual(S.deref(S.proj(S.v("r"), 1)));
    expect(err("{a}")).toBe("A pair is written `{t1, t2}`, with a comma between its two parts. Expected `,` here but found `}`.");
    expect(err("{a, b, c}")).toBe("A pair has exactly two parts. For three things, put a pair inside a pair: `{a, {b, c}}`.");
    expect(err("p.3")).toBe("A pair has just two parts: write `.1` for the first or `.2` for the second, not `.3`.");
    expect(err("p.x")).toMatch(/before `1` or `2` to take one part of a pair/);
    expect(err("{a, b")).toMatch(/`}`/);
  });

  it("sums: `inl t as T` always takes the first `as` after it for itself", () => {
    const NB = S.sum(S.Nat, S.Bool);
    expect(p("inl 0 as Nat+Bool")).toEqual(S.inl(S.zero, NB));
    expect(p("inr true as Nat+Bool")).toEqual(S.inr(S.tru, NB));
    // To ascribe the term inside, or the whole thing, use parentheses or a second `as`.
    expect(p("inl (x as Nat) as Nat+Bool")).toEqual(S.inl(S.ascribe(S.v("x"), S.Nat), NB));
    expect(p("inl x as Nat+Bool as Nat+Bool")).toEqual(S.ascribe(S.inl(S.v("x"), NB), NB));
    expect(read("inl x as Nat+Bool as Nat+Bool")).toBe("(inl x as Nat+Bool) as Nat+Bool");
    expect(p("inl inl 0 as Nat+Bool as (Nat+Bool)+Unit")).toEqual(S.inl(S.inl(S.zero, NB), S.sum(NB, S.Unit)));
    expect(err("inl 0")).toBe("`inl` must say which sum type it builds, as in `inl t as T1+T2`. Expected `as` and a sum type here but found the end of the input.");
    expect(err("f inl 0 as Nat+Bool")).toMatch(/`inl` and the term after it need parentheses when they are an argument/);
    expect(read("f (inl 0 as Nat+Bool)")).toBe("f (inl 0 as Nat+Bool)");
    // With sums on but ascription off, `as` still works after inl and inr, and only there.
    expect(S.parse("inl 0 as Nat+Nat", { features: ["nat", "sum"] }).ok).toBe(true);
    expect(err("x as Nat", { features: ["nat", "sum"] })).toMatch(/type ascriptions \(`t as T`\) are not part of the language in use/);
  });

  it("case", () => {
    const t = p("case s of inl x ⇒ x | inr y ⇒ 0");
    expect(t).toEqual(S.caseOf(S.v("s"), "x", S.v("x"), "y", S.zero));
    expect(p("case s of inl x => x | inr y => 0")).toEqual(t);
    expect(S.print(t, { ascii: true })).toBe("case s of inl x => x | inr y => 0");
    // A branch that is itself open on the right is put in parentheses so the `|` is not swallowed.
    expect(read("case s of inl x ⇒ λz:Nat. z | inr y ⇒ y; y")).toBe("case s of inl x ⇒ (λz:Nat. z) | inr y ⇒ (y; y)");
    expect(read("case s of inl x ⇒ (case t of inl a ⇒ a | inr b ⇒ b) | inr y ⇒ y")).toBe("case s of inl x ⇒ (case t of inl a ⇒ a | inr b ⇒ b) | inr y ⇒ y");
    expect(read("(case s of inl x ⇒ f | inr y ⇒ f) 0")).toBe("(case s of inl x ⇒ f | inr y ⇒ f) 0");
    expect(err("case s of inr y ⇒ 0")).toBe("A `case` has two branches, written `inl x ⇒ …` first and then `| inr y ⇒ …`. Expected `inl` here but found `inr`.");
    expect(err("case s of inl x ⇒ 0")).toMatch(/`\|`/);
    expect(err("case s inl x ⇒ 0 | inr y ⇒ 0")).toBe("After `case` and the term to examine comes `of`, as in `case t of inl x ⇒ … | inr y ⇒ …`. Found `inl` instead.");
    expect(err("case s x ⇒ 0")).toMatch(/comes `of`/);
    expect(err("case s of inl x -> 0 | inr y ⇒ 0")).toMatch(/`⇒`|`=>`/);
  });

  it("prefix forms take one argument: fix, ref, !, inl, inr, and succ, pred, iszero as before", () => {
    expect(p("fix (λf:Nat→Nat. f)")).toEqual(S.fix(S.lam("f", S.arrow(S.Nat, S.Nat), S.v("f"))));
    expect(p("ref ref 0")).toEqual(S.ref(S.ref(S.zero)));
    expect(p("!!r")).toEqual(S.deref(S.deref(S.v("r"))));
    expect(read("!!r")).toBe("!(!r)");
    expect(p("ref !r")).toEqual(S.ref(S.deref(S.v("r"))));
    expect(read("(fix f) x")).toBe("(fix f) x");
    expect(err("fix f x")).toBe(
      "`fix` takes one argument. Add parentheses to say what you mean: `fix (f x)` gives it the result of an application, `(fix f) x` applies its result.",
    );
    expect(err("!r x")).toMatch(/`!` takes one argument/);
    expect(err("ref f x")).toMatch(/`ref` takes one argument/);
    expect(err("f !r")).toBe("`!` and the term after it need parentheses when they are an argument, as in `f (!x)`.");
    expect(err("f ref 0")).toMatch(/`ref` and the term after it need parentheses/);
  });

  it("assignment sits between `;` and `as`, and does not chain", () => {
    expect(p("r := succ (!r)")).toEqual(S.assign(S.v("r"), S.succ(S.deref(S.v("r")))));
    expect(p("r := 1; !r")).toEqual(S.seq(S.assign(S.v("r"), S.succ(S.zero)), S.deref(S.v("r"))));
    expect(p("f x := g y")).toEqual(S.assign(S.app(S.v("f"), S.v("x")), S.app(S.v("g"), S.v("y"))));
    expect(p("p.1 := 2")).toEqual(S.assign(S.proj(S.v("p"), 1), S.succ(S.succ(S.zero))));
    expect(read("x := λy:Nat. y")).toBe("x := (λy:Nat. y)");
    expect(read("x := (y := z)")).toBe("x := (y := z)");
    expect(read("(x := y) := z")).toBe("(x := y) := z");
    expect(err("a := b := c")).toBe("Assignments do not chain. Put the second one in parentheses if that is what you mean: `a := (b := c)`.");
    expect(p("let r = ref 0 in r := succ (!r); !r")).toEqual(
      S.letIn("r", S.ref(S.zero), S.seq(S.assign(S.v("r"), S.succ(S.deref(S.v("r")))), S.deref(S.v("r")))),
    );
  });

  it("locations are read only when asked for", () => {
    // Without references a name like `l0` is an ordinary variable.
    expect(S.parse("l0", { features: ["bool", "nat"] })).toEqual({ ok: true, value: S.v("l0") });
    expect(pl("l0")).toEqual(S.loc("l0"));
    expect(pl("l12 := !l0")).toEqual(S.assign(S.loc("l12"), S.deref(S.loc("l0"))));
    expect(pl("l")).toEqual(S.v("l"));
    expect(pl("lx")).toEqual(S.v("lx"));
    expect(S.print(S.loc("l3"))).toBe("l3");
    expect(err("λl0:Nat. l0", { locations: true })).toBe(
      "Names like `l0` stand for store locations (the places where reference cells are kept while a program runs), so `l0` cannot be a variable name. Pick another name after `λ`, such as `x`.",
    );
    expect(S.parse("λl0:Nat. l0", { features: ["bool", "nat"] }).ok).toBe(true);
    expect(S.isValue(S.loc("l0"))).toBe(true);
    expect([...S.locations(pl("{l1, !l0}; l1"))].sort()).toEqual(["l0", "l1"]);
  });

  it("each feature can be turned off, and then its syntax is named as outside the language", () => {
    const core: Feature[] = ["bool", "nat"];
    const gated: [Feature, string, RegExp][] = [
      ["unit", "unit", /the value `unit` and its type `Unit`/],
      ["seq", "x; y", /sequences/],
      ["ascribe", "x as Nat", /type ascriptions/],
      ["let", "let x = 0 in x", /`let` bindings/],
      ["pair", "{x, y}", /pairs/],
      ["sum", "inl 0 as Nat+Nat", /sums/],
      ["fix", "fix f", /recursive definitions/],
      ["ref", "ref 0", /references/],
    ];
    for (const [feature, src, what] of gated) {
      const m = err(src, { features: core });
      expect(m, src).toMatch(what);
      expect(m, src).toMatch(/not part of the language in use/);
      expect(S.parse(src, { features: [...core, feature] }).ok, src).toBe(true);
      expect(S.FEATURE_NAMES[feature].length).toBeGreaterThan(3);
    }
    expect(err("x.1", { features: core })).toMatch(/`\.1` cannot be used here: pairs .* are not part of the language in use/);
    expect(err("x.y", { features: core })).toMatch(/A `\.` only comes right after `λx:T`/);
    expect(err("case s of inl x ⇒ 0 | inr y ⇒ 0", { features: core })).toMatch(/sums/);
    expect(err("!x", { features: core })).toMatch(/references/);
    expect(err("x := y", { features: core })).toMatch(/references/);
    // The rule tables follow the features too.
    expect(Object.keys(S.evalRules({ features: core }))).toEqual(
      ["E-App1", "E-App2", "E-AppAbs", "E-IfTrue", "E-IfFalse", "E-If", "E-Succ", "E-PredZero", "E-PredSucc", "E-Pred", "E-IszeroZero", "E-IszeroSucc", "E-IsZero"],
    );
    expect(Object.keys(S.typingRulesFor({ features: ["nat", "ref"] }))).toEqual(
      ["T-Var", "T-Abs", "T-App", "T-Zero", "T-Succ", "T-Pred", "T-IsZero", "T-Unit", "T-Loc", "T-Ref", "T-Deref", "T-Assign"],
    );
    expect(S.checkStep(ev("E-RefV", "ref 0", "l0", "", "l0 ↦ 0"), { features: core })).toMatchObject({ ok: false, condition: "unknown-rule" });
    expect(S.checkTyping(ty("T-Unit", "", "unit", "Unit"), { features: ["bool"] })).toMatchObject({ ok: false, condition: "unknown-rule" });
  });
});

describe("extensions: typeOf", () => {
  it("gives each construct its type", () => {
    expect(typeOf("unit")).toBe("Unit");
    expect(typeOf("unit; true")).toBe("Bool");
    expect(typeOf("0 as Nat")).toBe("Nat");
    expect(typeOf("let x = 0 in iszero x")).toBe("Bool");
    expect(typeOf("let x = true in let x = 0 in succ x")).toBe("Nat");
    expect(typeOf("{0, true}")).toBe("Nat×Bool");
    expect(typeOf("{0, true}.1")).toBe("Nat");
    expect(typeOf("{0, true}.2")).toBe("Bool");
    expect(typeOf("inl 0 as Nat+Bool")).toBe("Nat+Bool");
    expect(typeOf("inr true as Nat+Bool")).toBe("Nat+Bool");
    expect(typeOf("case inl 0 as Nat+Bool of inl x ⇒ succ x | inr y ⇒ if y then 0 else 1")).toBe("Nat");
    expect(typeOf("fix (λf:Nat→Nat. λn:Nat. if iszero n then 0 else f (pred n))")).toBe("Nat→Nat");
    expect(typeOf("fix (λx:Nat. x)")).toBe("Nat");
    expect(typeOf("ref 0")).toBe("Ref Nat");
    expect(typeOf("!(ref 0)")).toBe("Nat");
    expect(typeOf("(ref 0) := 1")).toBe("Unit");
    expect(typeOf("let r = ref 0 in r := succ (!r); !r")).toBe("Nat");
    expect(typeOf("λr:Ref (Nat→Nat). (!r) 0")).toBe("Ref (Nat→Nat)→Nat");
    expect(typeOf("l1", "l1:Nat")).toBe("Ref Nat");
    expect(typeOf("!l1", "l0:Bool, l1:Nat")).toBe("Nat");
    expect(typeOf("x := !y", "", "x:Ref Nat, y:Ref Nat")).toBe("Unit");
  });

  it("says which condition of which rule fails", () => {
    expect(typeOf("0; true")).toBe("T-Seq/first-is-unit");
    expect(typeOf("true as Nat")).toBe("T-Ascribe/ascription-matches");
    expect(typeOf("0.1")).toBe("T-Proj1/projection-from-pair");
    expect(typeOf("0.2")).toBe("T-Proj2/projection-from-pair");
    expect(typeOf("inl true as Nat+Bool")).toBe("T-Inl/tagged-type");
    expect(typeOf("inr 0 as Nat+Bool")).toBe("T-Inr/tagged-type");
    expect(typeOf("inl 0 as Nat")).toBe("T-Inl/annotation-is-sum");
    expect(typeOf("case 0 of inl x ⇒ x | inr y ⇒ y")).toBe("T-Case/case-on-sum");
    expect(typeOf("case inl 0 as Nat+Bool of inl x ⇒ x | inr y ⇒ y")).toBe("T-Case/branches-agree");
    expect(typeOf("case inl 0 as Nat+Bool of inl x ⇒ iszero x | inr y ⇒ iszero y")).toBe("T-IsZero/argument-is-nat");
    expect(typeOf("fix (λx:Nat. true)")).toBe("T-Fix/fix-function-type");
    expect(typeOf("fix 0")).toBe("T-Fix/fix-function-type");
    expect(typeOf("!0")).toBe("T-Deref/deref-of-ref");
    expect(typeOf("(ref 0) := true")).toBe("T-Assign/assigned-type");
    expect(typeOf("0 := 0")).toBe("T-Assign/assign-to-ref");
    expect(typeOf("l0")).toBe("T-Loc/location-in-store-typing");
    expect(typeOf("let x = succ true in x")).toBe("T-Succ/argument-is-nat");
  });

  it("explains in plain words, showing the terms and types involved", () => {
    const why = (src: string, sigma = "") => message(S.typeOf([], pl(src), { storeTyping: pst(sigma) }));
    expect(why("0; true")).toBe(
      "The part before a `;` is run for what it does and its answer is thrown away, so it must have type `Unit`. Here `0` has type `Nat`.",
    );
    expect(why("true as Nat")).toBe("`as` claims that `true` has type `Nat`, and the claim must be true. Here `true` has type `Bool`.");
    expect(why("0.1")).toBe("Only a pair has a first part, so the term before `.1` must have a pair type, written `T1×T2`. Here `0` has type `Nat`.");
    expect(why("inl true as Nat+Bool")).toBe("`inl` makes the left kind of `Nat+Bool`, so the term after `inl` must have type `Nat`. Here `true` has type `Bool`.");
    expect(why("case 0 of inl x ⇒ x | inr y ⇒ y")).toBe(
      "A `case` asks which of two kinds a value is, so the term between `case` and `of` must have a sum type, written `T1+T2`. Here `0` has type `Nat`.",
    );
    expect(why("fix (λx:Nat. true)")).toBe(
      "The term after `fix` must be a function that gives back the same type it takes, written `T→T`. Here `λx:Nat. true` has type `Nat→Bool`.",
    );
    expect(why("!0")).toBe("`!` reads what a reference cell holds, so the term after it must have a reference type, written `Ref T`. Here `0` has type `Nat`.");
    expect(why("(ref 0) := true")).toBe(
      "The cell `ref 0` has type `Ref Nat`, so it only holds values of type `Nat`. Here the term being put in, `true`, has type `Bool`.",
    );
    expect(why("l0", "l1:Nat")).toBe(
      "The location `l0` is not in the store typing `l1:Nat`, so nothing says what type of value it holds. (A store typing lists, for each location in the store, the type of value kept there. It is written between the `|` and the `⊢`; `∅` is the empty list.)",
    );
  });

  it("types the body of a let and the branches of a case in a context that depends on an earlier premise", () => {
    const r = S.typeOf(pc("s:Nat+Bool"), p("case s of inl x ⇒ let y = succ x in iszero y | inr b ⇒ b"));
    if (!r.ok) throw new Error(r.message);
    expect(r.type).toEqual(S.Bool);
    const [scrut, left, right] = r.deriv.premises;
    expect(S.printTyping(scrut!.conclusion)).toBe("s:Nat+Bool ⊢ s : Nat+Bool");
    expect(S.printTyping(left!.conclusion)).toBe("s:Nat+Bool, x:Nat ⊢ let y = succ x in iszero y : Bool");
    expect(S.printTyping(left!.premises[1]!.conclusion)).toBe("s:Nat+Bool, x:Nat, y:Nat ⊢ iszero y : Bool");
    expect(S.printTyping(right!.conclusion)).toBe("s:Nat+Bool, b:Bool ⊢ b : Bool");
    expect(S.checkTyping(r.deriv)).toEqual({ ok: true, nodes: 8 });
    // When the earlier premise fails, the failure is reported there and the later contexts are never made up.
    expect(S.typeOf([], p("let x = succ true in x"))).toMatchObject({ ok: false, rule: "T-Succ", path: [0] });
    expect(S.typeOf([], p("case 0 of inl x ⇒ x | inr y ⇒ y"))).toMatchObject({ ok: false, rule: "T-Case", path: [] });
  });

  it("shows the store typing in a judgment only when there is one, or when asked", () => {
    expect(S.printTyping(ty("T-Loc", "x:Nat", "l0", "Ref Nat", [], "l0:Nat").conclusion)).toBe("x:Nat | l0:Nat ⊢ l0 : Ref Nat");
    expect(S.printTyping(ty("T-Zero", "", "0", "Nat").conclusion)).toBe("∅ ⊢ 0 : Nat");
    expect(S.printTyping(ty("T-Zero", "", "0", "Nat").conclusion, { stores: true })).toBe("∅ | ∅ ⊢ 0 : Nat");
    expect(S.printTyping(ty("T-Loc", "x:Nat", "l0", "Ref Nat", [], "l0:Nat").conclusion, { ascii: true })).toBe("x:Nat | l0:Nat |- l0 : Ref Nat");
    expect(S.typingRules["T-Let"]!.tex).toContain(String.raw`\Sigma`);
    expect(S.typingRulesFor({ features: ["nat", "let"] })["T-Let"]!.tex).not.toContain(String.raw`\Sigma`);
  });
});

describe("extensions: evaluation", () => {
  it("chapter 11, one construct at a time", () => {
    expect(run("unit; 0")).toMatchObject({ rules: ["E-SeqNext"], final: "0" });
    expect(run("(unit; unit); 0")).toMatchObject({ rules: ["E-Seq[E-SeqNext]", "E-SeqNext"], final: "0" });
    expect(run("(true as Bool) as Bool")).toMatchObject({ rules: ["E-Ascribe1[E-Ascribe]", "E-Ascribe"], final: "true" });
    expect(run("pred 1 as Nat")).toMatchObject({ rules: ["E-Ascribe1[E-PredSucc]", "E-Ascribe"], final: "0" });
    expect(run("let x = pred 1 in succ x")).toMatchObject({ rules: ["E-Let[E-PredSucc]", "E-LetV"], final: "succ 0" });
    expect(run("{pred 1, iszero 0}")).toMatchObject({ rules: ["E-Pair1[E-PredSucc]", "E-Pair2[E-IszeroZero]"], final: "{0, true}", outcome: "value" });
    expect(run("{pred 1, iszero 0}.2")).toMatchObject({ rules: ["E-Proj2[E-PredSucc]", "E-Proj2[E-IszeroZero]", "E-PairBeta2"], final: "true" });
    expect(run("{0, true}.1")).toMatchObject({ rules: ["E-PairBeta1"], final: "0" });
    expect(run("inl pred 1 as Nat+Bool")).toMatchObject({ rules: ["E-Inl[E-PredSucc]"], final: "inl 0 as Nat+Bool", outcome: "value" });
    expect(run("inr iszero 0 as Nat+Bool")).toMatchObject({ rules: ["E-Inr[E-IszeroZero]"], final: "inr true as Nat+Bool", outcome: "value" });
    expect(run("case inl 0 as Nat+Bool of inl x ⇒ succ x | inr y ⇒ 0")).toMatchObject({ rules: ["E-CaseInl"], final: "succ 0" });
    expect(run("case inr (pred 1) as Bool+Nat of inl x ⇒ 0 | inr y ⇒ succ y")).toMatchObject({ rules: ["E-Case[E-PredSucc]", "E-CaseInr"], final: "succ 0" });
    expect(run("fix ((λg:Nat→Nat. g) (λx:Nat. 0))")).toMatchObject({ rules: ["E-Fix[E-AppAbs]", "E-FixBeta"], final: "0" });
  });

  it("fix unfolds a recursive function for as long as it is needed", () => {
    const even = "fix (λe:Nat→Bool. λn:Nat. if iszero n then true else if iszero (pred n) then false else e (pred (pred n)))";
    expect(run(`(${even}) 4`).final).toBe("true");
    expect(run(`(${even}) 3`).final).toBe("false");
    const r = run(`(${even}) 2`);
    expect(r.rules.filter((x) => x === "E-App1[E-FixBeta]").length).toBe(2);
    // A definition that only refers to itself never finishes; evaluation stops when the fuel runs out.
    expect(run("fix (λx:Nat. x)", 25)).toMatchObject({ outcome: "out-of-fuel", final: "fix (λx:Nat. x)" });
    expect(S.step(p("fix (λx:Nat. succ x)"))!.conclusion.to).toEqual(p("succ (fix (λx:Nat. succ x))"));
  });

  it("substitution under let and case respects their binders", () => {
    // The bound term is outside the let's own binder, so nothing needs renaming here…
    expect(S.subst("x", p("y"), p("let y = x in y"))).toEqual(p("let y = y in y"));
    // …but in the body the binder is renamed so the `y` put in is not captured.
    const renamed = S.subst("x", p("y"), p("let y = 0 in x y"));
    expect(renamed.tag === "let" && renamed.name).not.toBe("y");
    expect([...S.freeVars(renamed)]).toEqual(["y"]);
    const inCase = S.subst("x", p("y"), p("case s of inl y ⇒ x | inr z ⇒ y"));
    expect(inCase.tag === "case" && inCase.lname !== "y" && S.termEq(inCase.lbody, S.v("y")) && S.termEq(inCase.rbody, S.v("y"))).toBe(true);
    expect(S.subst("x", S.zero, p("let x = x in x"))).toEqual(p("let x = 0 in x"));
    expect(S.subst("x", p("z"), p("case x of inl x ⇒ x | inr z ⇒ x"))).toSatisfy((t: S.Term) => S.alphaEq(t, p("case z of inl a ⇒ a | inr b ⇒ z")));
    expect(S.alphaEq(p("let a = 0 in a"), p("let b = 0 in b"))).toBe(true);
    expect(S.alphaEq(p("case s of inl a ⇒ a | inr b ⇒ 0"), p("case s of inl c ⇒ c | inr d ⇒ 0"))).toBe(true);
    expect(S.alphaEq(p("case s of inl a ⇒ a | inr b ⇒ 0"), p("case s of inl a ⇒ s | inr b ⇒ 0"))).toBe(false);
    expect([...S.freeVars(p("let x = x in case y of inl a ⇒ a x | inr b ⇒ z"))].sort()).toEqual(["x", "y", "z"]);
  });

  it("references: allocation, reading and writing go through the store", () => {
    expect(run("let r = ref 0 in r := succ (!r); !r")).toEqual({
      rules: ["E-Let[E-RefV]", "E-LetV", "E-Seq[E-DerefLoc]", "E-Seq[E-Assign]", "E-SeqNext", "E-DerefLoc"],
      final: "succ 0",
      store: "l0 ↦ succ 0",
      outcome: "value",
    });
    expect(run("ref (pred 1)")).toMatchObject({ rules: ["E-Ref[E-PredSucc]", "E-RefV"], final: "l0", store: "l0 ↦ 0" });
    expect(run("!(ref (ref true))")).toMatchObject({ rules: ["E-Deref[E-Ref[E-RefV]]".replace("[E-Ref[E-RefV]]", "[E-RefV]"), "E-Deref[E-RefV]", "E-DerefLoc"], final: "l0", store: "l0 ↦ true, l1 ↦ l0" });
    expect(run("(ref 0) := pred 1")).toMatchObject({ rules: ["E-Assign1[E-RefV]", "E-Assign2[E-PredSucc]", "E-Assign"], final: "unit", store: "l0 ↦ 0" });
    // Two names for one cell: a write through one is seen through the other.
    expect(run("let r = ref 0 in let s = r in s := 5; !r")).toMatchObject({ final: "succ (succ (succ (succ (succ 0))))", store: "l0 ↦ succ (succ (succ (succ (succ 0))))" });
    // A cell can hold a function, and a function can use a cell made outside it.
    expect(run("let c = ref 0 in let inc = λu:Unit. c := succ (!c) in inc unit; inc unit; !c")).toMatchObject({ final: "succ (succ 0)", outcome: "value" });
    expect(run("!0")).toMatchObject({ rules: [], outcome: "stuck" });
  });

  it("a new cell gets the lowest location not in use, and a run can start from a given store", () => {
    const store = ps("l0 ↦ 0, l2 ↦ true");
    expect(S.freshLoc(store)).toBe("l1");
    expect(S.freshLoc([])).toBe("l0");
    const d = S.step(p("ref unit"), { store })!;
    expect(d.conclusion).toEqual({ from: p("ref unit"), to: S.loc("l1"), storeFrom: store, storeTo: [...store, { loc: "l1", value: S.unit }] });
    const r = S.evaluate(pl("l2 := iszero (!l0); !l2"), 100, 1000, { store });
    expect(r).toMatchObject({ outcome: "value", final: S.tru });
    expect(S.printStore(r.store)).toBe("l0 ↦ 0, l2 ↦ true");
    expect(S.classify(pl("!l0"))).toBe("stuck");
    expect(S.classify(pl("!l0"), { store })).toBe("steps");
    expect(S.classify(pl("l7 := 0"), { store })).toBe("stuck");
    // A term that never mentions references runs without any store being mentioned.
    const plain = S.step(p("pred 0"))!;
    expect(plain.conclusion.storeFrom ?? []).toEqual([]);
    expect(S.printStep(plain.conclusion)).toBe("pred 0 ⟶ 0");
  });

  it("prints a step with its stores when either is not empty, or when asked", () => {
    expect(S.printStep(ev("E-RefV", "ref 0", "l0", "", "l0 ↦ 0").conclusion)).toBe("ref 0 | ∅ ⟶ l0 | l0 ↦ 0");
    expect(S.printStep(ev("E-PredZero", "pred 0", "0").conclusion)).toBe("pred 0 ⟶ 0");
    expect(S.printStep(ev("E-PredZero", "pred 0", "0").conclusion, { stores: true })).toBe("pred 0 | ∅ ⟶ 0 | ∅");
    expect(S.printStep(ev("E-DerefLoc", "!l0", "0", "l0 ↦ 0").conclusion, { ascii: true })).toBe("!l0 | l0 |-> 0 --> 0 | l0 |-> 0");
  });
});

describe("extensions: stores and store typings", () => {
  it("reads and prints stores", () => {
    expect(ps("l0 ↦ 0, l1 |-> λx:Nat. x")).toEqual([
      { loc: "l0", value: S.zero },
      { loc: "l1", value: p("λx:Nat. x") },
    ]);
    expect(S.printStore(ps("l0 ↦ 0, l1 ↦ {l0, unit}"))).toBe("l0 ↦ 0, l1 ↦ {l0, unit}");
    expect(S.printStore(ps("l0 ↦ 0"), { ascii: true })).toBe("l0 |-> 0");
    expect(S.printStore([])).toBe("∅");
    for (const src of ["", "∅", "  "]) expect(S.parseStore(src)).toEqual({ ok: true, value: [] });
    const bad = (src: string) => message(S.parseStore(src));
    expect(bad("l0 ↦ pred 0")).toBe(
      "A store only holds values, the finished answers such as `0` or a function. `pred 0` is not a value: it is a term that has not been worked out to a finished answer. (A store is the memory of a running program: it lists what is kept at each location `l0`, `l1`, ….)",
    );
    expect(bad("x ↦ 0")).toMatch(/Expected a store location here, written `l0`, `l1`, `l2` and so on, but found `x`/);
    expect(bad("l0 ↦ 0, l0 ↦ 1")).toBe("The location `l0` is listed twice. Each location appears once.");
    expect(bad("l0 0")).toBe("After the location `l0` comes `↦` (or `|->`) and the value kept there, as in `l0 ↦ 0`. Found `0` instead.");
    expect(bad("{}")).toBe("To write the empty store, leave this blank or write `∅`.");
    expect(bad("l0 ↦ x")).toMatch(/x/);
  });

  it("reads and prints store typings", () => {
    expect(pst("l0:Nat, l1:Ref Nat")).toEqual([
      { loc: "l0", type: S.Nat },
      { loc: "l1", type: S.refTo(S.Nat) },
    ]);
    expect(S.printStoreTyping(pst("l0:Nat→Nat, l1:Ref Nat"))).toBe("l0:Nat→Nat, l1:Ref Nat");
    expect(S.printStoreTyping(pst("l0:Nat→Nat"), { ascii: true })).toBe("l0:Nat->Nat");
    expect(S.printStoreTyping([])).toBe("∅");
    const bad = (src: string) => message(S.parseStoreTyping(src));
    expect(bad("l0 Nat")).toBe("Expected `:` and the type of value kept at `l0`, as in `l0:Nat`, but found `Nat`");
    expect(bad("x:Nat")).toMatch(/Expected a store location/);
    expect(bad("l0:Nat, l0:Bool")).toBe("The location `l0` is listed twice. Each location appears once.");
  });

  it("stores and store typings are compared by what each location holds, values up to bound names", () => {
    expect(S.storeEq(ps("l0 ↦ 0, l1 ↦ true"), ps("l1 ↦ true, l0 ↦ 0"))).toBe(true);
    expect(S.storeEq(ps("l0 ↦ λx:Nat. x"), ps("l0 ↦ λy:Nat. y"))).toBe(true);
    expect(S.storeEq(ps("l0 ↦ λx:Nat. x"), ps("l0 ↦ λx:Bool. x"))).toBe(false);
    expect(S.storeEq(ps("l0 ↦ 0"), ps("l0 ↦ 0, l1 ↦ 0"))).toBe(false);
    expect(S.storeEq(ps("l0 ↦ 0"), ps("l1 ↦ 0"))).toBe(false);
    expect(S.storeTypingEq(pst("l0:Nat, l1:Bool"), pst("l1:Bool, l0:Nat"))).toBe(true);
    expect(S.storeTypingEq(pst("l0:Nat"), pst("l0:Bool"))).toBe(false);
    expect(S.storeTypingEq(pst("l0:Nat"), [])).toBe(false);
    expect(S.storeSet(ps("l0 ↦ 0, l1 ↦ true"), "l0", S.unit)).toEqual(ps("l0 ↦ unit, l1 ↦ true"));
    expect(S.storeLookup(ps("l0 ↦ 0"), "l1")).toBeNull();
    // The checker uses the same comparison.
    expect(S.checkStep(ev("E-DerefLoc", "!l1", "λa:Nat. a", "l0 ↦ 0, l1 ↦ λx:Nat. x", "l1 ↦ λz:Nat. z, l0 ↦ 0"))).toEqual({ ok: true, nodes: 1 });
  });

  it("a store is well typed when each cell holds a value of the type listed for it", () => {
    const check = (sigma: string, mu: string) => S.storeWellTyped([], pst(sigma), ps(mu));
    expect(check("", "")).toEqual({ ok: true });
    expect(check("l0:Nat", "l0 ↦ 0")).toEqual({ ok: true });
    expect(check("l0:Ref Nat, l1:Nat", "l0 ↦ l1, l1 ↦ 0")).toEqual({ ok: true });
    // A cell may refer to itself through a function: the store typing is what makes that checkable.
    expect(check("l0:Nat→Nat", "l0 ↦ λx:Nat. (!l0) x")).toEqual({ ok: true });
    expect(check("l0:Nat", "l0 ↦ true")).toEqual({
      ok: false, loc: "l0", message: "The store typing says `l0` holds a value of type `Nat`, but the value kept there, `true`, has type `Bool`.",
    });
    expect(check("l0:Nat", "")).toEqual({ ok: false, loc: "l0", message: "The store typing lists the location `l0`, but the store has no cell there." });
    expect(check("", "l0 ↦ 0")).toEqual({
      ok: false, loc: "l0", message: "The store has a cell at `l0`, but the store typing does not say what type of value it holds.",
    });
    expect(check("l0:Nat", "l0 ↦ λx:Nat. succ true")).toMatchObject({ ok: false, loc: "l0" });
    expect(() => S.storeWellTyped([], 3 as unknown as S.StoreTyping, "x" as unknown as S.Store)).not.toThrow();
  });
});

describe("extensions: evaluation derivation checker", () => {
  const verdict = (d: S.StepDeriv) => {
    const v = S.checkStep(d);
    return v.ok ? "ok" : `${v.path.join(".")}|${v.rule}/${v.condition}`;
  };

  it("E-RefV accepts any location that is not in use, and insists the store gains exactly that cell", () => {
    expect(verdict(ev("E-RefV", "ref 0", "l0", "", "l0 ↦ 0"))).toBe("ok");
    expect(verdict(ev("E-RefV", "ref 0", "l5", "", "l5 ↦ 0"))).toBe("ok");
    expect(verdict(ev("E-RefV", "ref 0", "l0", "l0 ↦ true", "l0 ↦ 0"))).toBe("|E-RefV/fresh-location");
    expect(verdict(ev("E-RefV", "ref 0", "l0", "", ""))).toBe("|E-RefV/store-result");
    expect(verdict(ev("E-RefV", "ref 0", "l0", "", "l0 ↦ 1"))).toBe("|E-RefV/store-result");
    expect(verdict(ev("E-RefV", "ref 0", "l1", "", "l0 ↦ 0"))).toBe("|E-RefV/store-result");
    expect(verdict(ev("E-RefV", "ref 0", "l1", "l0 ↦ true", "l1 ↦ 0"))).toBe("|E-RefV/store-result");
    expect(verdict(ev("E-RefV", "ref (pred 0)", "l0", "", "l0 ↦ 0"))).toBe("|E-RefV/ref-is-value");
    expect(message(S.checkStep(ev("E-RefV", "ref 0", "l0", "l0 ↦ true", "l0 ↦ 0")))).toBe(
      "The new cell needs a location that is not in the store yet. `l0` is already there; `l1` is free.",
    );
  });

  it("reading and writing", () => {
    expect(verdict(ev("E-DerefLoc", "!l0", "0", "l0 ↦ 0"))).toBe("ok");
    expect(verdict(ev("E-DerefLoc", "!l0", "1", "l0 ↦ 0"))).toBe("|E-DerefLoc/result");
    expect(verdict(ev("E-DerefLoc", "!l1", "0", "l0 ↦ 0"))).toBe("|E-DerefLoc/location-in-store");
    expect(verdict(ev("E-DerefLoc", "!l0", "0", "l0 ↦ 0", "l0 ↦ 1"))).toBe("|E-DerefLoc/store-unchanged");
    expect(verdict(ev("E-Assign", "l0 := 1", "unit", "l0 ↦ 0", "l0 ↦ 1"))).toBe("ok");
    expect(verdict(ev("E-Assign", "l0 := 1", "unit", "l0 ↦ 0", "l0 ↦ 0"))).toBe("|E-Assign/store-result");
    expect(verdict(ev("E-Assign", "l0 := 1", "1", "l0 ↦ 0", "l0 ↦ 1"))).toBe("|E-Assign/result");
    expect(verdict(ev("E-Assign", "l3 := 1", "unit", "l0 ↦ 0", "l0 ↦ 0, l3 ↦ 1"))).toBe("|E-Assign/location-in-store");
    expect(verdict(ev("E-Assign", "l0 := pred 0", "unit", "l0 ↦ 0", "l0 ↦ 0"))).toMatch(/\|E-Assign\/.*value/);
    expect(message(S.checkStep(ev("E-Assign", "l0 := 1", "1", "l0 ↦ 0", "l0 ↦ 1")))).toBe("After this step the right side should be `unit`. It is `succ 0`.");
    expect(message(S.checkStep(ev("E-Assign", "l0 := 1", "unit", "l0 ↦ 0", "l0 ↦ 0")))).toBe(
      "After this step the store should be `l0 ↦ succ 0`. It is `l0 ↦ 0`. (A store is the memory of a running program: it lists what is kept at each location `l0`, `l1`, ….)",
    );
    const alloc = ev("E-RefV", "ref 0", "l0", "", "l0 ↦ 0");
    expect(verdict(ev("E-Assign1", "(ref 0) := 1", "l0 := 1", "", "l0 ↦ 0", [alloc]))).toBe("ok");
    expect(verdict(ev("E-Assign1", "(ref 0) := 1", "l0 := 1", "", "", [alloc]))).toBe("|E-Assign1/premise-store-to");
    expect(verdict(ev("E-Assign2", "(ref 0) := pred 0", "(ref 0) := 0", "", "", [ev("E-PredZero", "pred 0", "0")]))).toBe("|E-Assign2/target-is-value");
  });

  it("a rule that does not touch the store must leave it alone, and a rule with a step above the line must carry that step's stores", () => {
    expect(verdict(ev("E-IfTrue", "if true then 0 else 1", "0", "l0 ↦ 0", "l0 ↦ 0"))).toBe("ok");
    expect(verdict(ev("E-IfTrue", "if true then 0 else 1", "0", "l0 ↦ 0", "l0 ↦ 1"))).toBe("|E-IfTrue/store-unchanged");
    expect(verdict(ev("E-AppAbs", "(λx:Nat. x) 0", "0", "l0 ↦ 0", ""))).toBe("|E-AppAbs/store-unchanged");
    expect(verdict(ev("E-PredZero", "pred 0", "0", "", "l0 ↦ 0"))).toBe("|E-PredZero/store-unchanged");
    expect(verdict(ev("E-LetV", "let x = 0 in x", "0", "l0 ↦ 0", "l0 ↦ unit"))).toBe("|E-LetV/store-unchanged");
    expect(verdict(ev("E-PairBeta1", "{0, true}.1", "0", "", "l0 ↦ 0"))).toBe("|E-PairBeta1/store-unchanged");
    const read = ev("E-DerefLoc", "!l0", "0", "l0 ↦ 0", "l0 ↦ 0");
    expect(verdict(ev("E-Succ", "succ (!l0)", "succ 0", "l0 ↦ 0", "l0 ↦ 0", [read]))).toBe("ok");
    expect(verdict(ev("E-Succ", "succ (!l0)", "succ 0", "l0 ↦ 0", "l0 ↦ 1", [read]))).toBe("|E-Succ/premise-store-to");
    expect(verdict(ev("E-Succ", "succ (pred 0)", "succ 0", "l0 ↦ 0", "l0 ↦ 0", [ev("E-PredZero", "pred 0", "0", "", "")]))).toBe("|E-Succ/premise-store-from");
    expect(verdict(ev("E-App2", "(λx:Nat. x) (!l0)", "(λx:Nat. x) 0", "l0 ↦ 0", "", [read]))).toBe("|E-App2/premise-store-to");
    expect(verdict(ev("E-Seq", "(l0 := 1); !l0", "unit; !l0", "l0 ↦ 0", "l0 ↦ 0", [ev("E-Assign", "l0 := 1", "unit", "l0 ↦ 0", "l0 ↦ 1")]))).toBe("|E-Seq/premise-store-to");
    // A wrong store inside the step above the line is blamed there.
    expect(verdict(ev("E-Seq", "(l0 := 1); !l0", "unit; !l0", "l0 ↦ 0", "l0 ↦ 0", [ev("E-Assign", "l0 := 1", "unit", "l0 ↦ 0", "l0 ↦ 0")]))).toBe("0|E-Assign/store-result");
    expect(message(S.checkStep(ev("E-IfTrue", "if true then 0 else 1", "0", "l0 ↦ 0", "l0 ↦ 1")))).toBe(
      "E-IfTrue does not touch the store, so the store must be the same on both sides of the arrow. Before the step it is `l0 ↦ 0`; after it, `l0 ↦ succ 0`. (A store is the memory of a running program: it lists what is kept at each location `l0`, `l1`, ….)",
    );
  });

  it("chapter 11 rules name their side conditions", () => {
    expect(verdict(ev("E-LetV", "let x = 0 in succ x", "succ 0"))).toBe("ok");
    expect(verdict(ev("E-LetV", "let x = pred 0 in x", "pred 0"))).toBe("|E-LetV/bound-is-value");
    expect(verdict(ev("E-PairBeta1", "{0, true}.1", "true"))).toBe("|E-PairBeta1/result");
    expect(verdict(ev("E-PairBeta2", "{0, true}.2", "0"))).toBe("|E-PairBeta2/result");
    expect(verdict(ev("E-PairBeta1", "{0, pred 0}.1", "0"))).toBe("|E-PairBeta1/pair-is-value");
    expect(verdict(ev("E-Pair2", "{pred 0, pred 0}", "{pred 0, 0}", "", "", [ev("E-PredZero", "pred 0", "0")]))).toBe("|E-Pair2/first-is-value");
    expect(verdict(ev("E-CaseInl", "case inl 0 as Nat+Bool of inl x ⇒ succ x | inr y ⇒ 0", "succ 0"))).toBe("ok");
    expect(verdict(ev("E-CaseInl", "case inr true as Nat+Bool of inl x ⇒ succ x | inr y ⇒ 0", "0"))).toBe("|E-CaseInl/conclusion-shape");
    expect(verdict(ev("E-CaseInr", "case inr true as Nat+Bool of inl x ⇒ succ x | inr y ⇒ y", "true"))).toBe("ok");
    expect(verdict(ev("E-CaseInr", "case inr true as Nat+Bool of inl x ⇒ succ x | inr y ⇒ y", "y"))).toBe("|E-CaseInr/result");
    expect(verdict(ev("E-SeqNext", "unit; 1", "1"))).toBe("ok");
    expect(verdict(ev("E-SeqNext", "0; 1", "1"))).toBe("|E-SeqNext/conclusion-shape");
    expect(verdict(ev("E-Ascribe", "0 as Nat", "0"))).toBe("ok");
    expect(verdict(ev("E-Ascribe", "pred 0 as Nat", "pred 0"))).toBe("|E-Ascribe/ascribed-is-value");
    expect(verdict(ev("E-FixBeta", "fix (λx:Nat. succ x)", "succ (fix (λx:Nat. succ x))"))).toBe("ok");
    expect(verdict(ev("E-FixBeta", "fix (λx:Nat. succ x)", "succ x"))).toBe("|E-FixBeta/result");
    expect(verdict(ev("E-FixBeta", "fix 0", "0"))).toBe("|E-FixBeta/conclusion-shape");
    expect(message(S.checkStep(ev("E-FixBeta", "fix (λx:Nat. succ x)", "succ x")))).toBe(
      "After this step the right side should be the function's body with the whole `fix` term put in place of its variable, which is `succ (fix (λx:Nat. succ x))`. It is `succ x`.",
    );
    expect(message(S.checkStep(ev("E-LetV", "let x = pred 0 in x", "pred 0")))).toBe(
      "E-LetV only applies once the term that `x` stands for is a value. `pred 0` is not one yet: it can still be worked on. (A value is a finished answer, one that needs no more work.)",
    );
  });
});

describe("extensions: typing derivation checker", () => {
  const verdict = (d: S.TypingDeriv) => {
    const v = S.checkTyping(d);
    return v.ok ? "ok" : `${v.path.join(".")}|${v.rule}/${v.condition}`;
  };
  const zero = (ctx = "", type = "Nat") => ty("T-Zero", ctx, "0", type);

  it("T-Let: the body's context gains the variable at the type the first statement gives", () => {
    const body = (ctx: string) => ty("T-IsZero", ctx, "iszero x", "Bool", [ty("T-Var", ctx, "x", ctx.endsWith("Nat") ? "Nat" : "Bool")]);
    expect(verdict(ty("T-Let", "", "let x = 0 in iszero x", "Bool", [zero(), body("x:Nat")]))).toBe("ok");
    expect(verdict(ty("T-Let", "", "let x = 0 in iszero x", "Bool", [zero(), body("x:Bool")]))).toBe("|T-Let/premise-context");
    expect(verdict(ty("T-Let", "", "let x = 0 in 0", "Nat", [zero(), zero()]))).toBe("|T-Let/premise-context");
    // A wrong claim in the first statement is blamed on the first statement, before the body's context is judged against it.
    expect(verdict(ty("T-Let", "", "let x = 0 in x", "Bool", [zero("", "Bool"), ty("T-Var", "x:Bool", "x", "Bool")]))).toBe("0|T-Zero/result-type");
    expect(message(S.checkTyping(ty("T-Let", "", "let x = 0 in 0", "Nat", [zero(), zero()])))).toBe(
      "The second statement above the line must use the context of the statement below the line with `x:Nat` added at the end (the type the first statement gives to what `x` stands for): `x:Nat`. It uses `∅`. (A context is the list of variables in scope with their types, written before the `⊢`; `∅` is the empty list. If a name is listed twice, the rightmost one counts.)",
    );
  });

  it("T-Case: each branch's context gains its variable at its own side of the sum", () => {
    const scr = ty("T-Inl", "", "inl 0 as Nat+Bool", "Nat+Bool", [zero()]);
    const term = "case inl 0 as Nat+Bool of inl x ⇒ x | inr y ⇒ 0";
    expect(verdict(ty("T-Case", "", term, "Nat", [scr, ty("T-Var", "x:Nat", "x", "Nat"), zero("y:Bool")]))).toBe("ok");
    expect(verdict(ty("T-Case", "", term, "Nat", [scr, ty("T-Var", "x:Bool", "x", "Bool"), zero("y:Nat")]))).toBe("|T-Case/premise-context");
    expect(verdict(ty("T-Case", "", term, "Nat", [scr, ty("T-Var", "x:Nat", "x", "Nat"), zero("y:Nat")]))).toBe("|T-Case/premise-context");
    expect(verdict(ty("T-Case", "", term, "Bool", [scr, ty("T-Var", "x:Nat", "x", "Nat"), zero("y:Bool")]))).toBe("|T-Case/result-type");
    expect(verdict(ty("T-Case", "", "case 0 of inl x ⇒ x | inr y ⇒ 0", "Nat", [zero(), ty("T-Var", "x:Nat", "x", "Nat"), zero("y:Bool")]))).toBe("|T-Case/case-on-sum");
    expect(
      verdict(ty("T-Case", "", "case inl 0 as Nat+Bool of inl x ⇒ x | inr y ⇒ y", "Nat", [scr, ty("T-Var", "x:Nat", "x", "Nat"), ty("T-Var", "y:Bool", "y", "Bool")])),
    ).toBe("|T-Case/branches-agree");
    expect(message(S.checkTyping(ty("T-Case", "", term, "Nat", [scr, ty("T-Var", "x:Nat", "x", "Nat"), zero("y:Nat")])))).toMatch(
      /^The third statement above the line must use the context of the statement below the line with `y:Bool` added at the end \(in this branch `y` stands for the value that was tagged `inr`\): `y:Bool`\. It uses `y:Nat`\./,
    );
  });

  it("references: the store typing is the same in every statement of a derivation", () => {
    const l0 = (sigma = "l0:Nat") => ty("T-Loc", "", "l0", "Ref Nat", [], sigma);
    expect(verdict(l0())).toBe("ok");
    expect(verdict(ty("T-Loc", "", "l0", "Nat", [], "l0:Nat"))).toBe("|T-Loc/result-type");
    expect(verdict(ty("T-Loc", "", "l1", "Ref Nat", [], "l0:Nat"))).toBe("|T-Loc/location-in-store-typing");
    expect(verdict(ty("T-Deref", "", "!l0", "Nat", [l0()], "l0:Nat"))).toBe("ok");
    expect(verdict(ty("T-Deref", "", "!l0", "Nat", [l0("l0:Nat, l1:Bool")], "l0:Nat"))).toBe("|T-Deref/premise-store-typing");
    expect(verdict(ty("T-Deref", "", "!l0", "Nat", [l0("l1:Bool, l0:Nat")], "l0:Nat, l1:Bool"))).toBe("ok");
    expect(verdict(ty("T-Deref", "", "!l0", "Ref Nat", [l0()], "l0:Nat"))).toBe("|T-Deref/result-type");
    expect(verdict(ty("T-Assign", "", "l0 := 0", "Unit", [l0(), ty("T-Zero", "", "0", "Nat", [], "l0:Nat")], "l0:Nat"))).toBe("ok");
    expect(verdict(ty("T-Assign", "", "l0 := 0", "Unit", [l0(), zero()], "l0:Nat"))).toBe("|T-Assign/premise-store-typing");
    expect(verdict(ty("T-Assign", "", "l0 := true", "Unit", [l0(), ty("T-True", "", "true", "Bool", [], "l0:Nat")], "l0:Nat"))).toBe("|T-Assign/assigned-type");
    expect(verdict(ty("T-Assign", "", "l0 := 0", "Nat", [l0(), ty("T-Zero", "", "0", "Nat", [], "l0:Nat")], "l0:Nat"))).toBe("|T-Assign/result-type");
    expect(verdict(ty("T-Ref", "", "ref 0", "Ref Nat", [zero()]))).toBe("ok");
    expect(verdict(ty("T-Ref", "", "ref 0", "Nat", [zero()]))).toBe("|T-Ref/result-type");
    expect(message(S.checkTyping(ty("T-Deref", "", "!l0", "Nat", [l0("l0:Nat, l1:Bool")], "l0:Nat")))).toBe(
      "The statement above the line must use the same store typing as the statement below the line: `l0:Nat`. It uses `l0:Nat, l1:Bool`. (A store typing lists, for each location in the store, the type of value kept there. It is written between the `|` and the `⊢`; `∅` is the empty list.)",
    );
  });

  it("the rest of chapter 11", () => {
    const pv = ty("T-Var", "p:Nat×Bool", "p", "Nat×Bool");
    expect(verdict(ty("T-Proj1", "p:Nat×Bool", "p.1", "Nat", [pv]))).toBe("ok");
    expect(verdict(ty("T-Proj2", "p:Nat×Bool", "p.2", "Bool", [pv]))).toBe("ok");
    expect(verdict(ty("T-Proj1", "p:Nat×Bool", "p.1", "Bool", [pv]))).toBe("|T-Proj1/result-type");
    expect(verdict(ty("T-Proj2", "p:Nat×Bool", "p.1", "Nat", [pv]))).toBe("|T-Proj2/conclusion-shape");
    expect(verdict(ty("T-Pair", "", "{0, true}", "Nat×Bool", [zero(), ty("T-True", "", "true", "Bool")]))).toBe("ok");
    expect(verdict(ty("T-Pair", "", "{0, true}", "Bool×Nat", [zero(), ty("T-True", "", "true", "Bool")]))).toBe("|T-Pair/result-type");
    expect(verdict(ty("T-Pair", "", "{0, true}", "Nat×Bool", [ty("T-True", "", "true", "Bool"), zero()]))).toBe("|T-Pair/premise-term");
    expect(verdict(ty("T-Inl", "", "inl 0 as Nat+Bool", "Nat", [zero()]))).toBe("|T-Inl/result-type");
    expect(verdict(ty("T-Inr", "", "inr 0 as Nat+Bool", "Nat+Bool", [zero()]))).toBe("|T-Inr/tagged-type");
    const id = ty("T-Abs", "", "λx:Nat. x", "Nat→Nat", [ty("T-Var", "x:Nat", "x", "Nat")]);
    expect(verdict(ty("T-Fix", "", "fix (λx:Nat. x)", "Nat", [id]))).toBe("ok");
    expect(verdict(ty("T-Fix", "", "fix (λx:Nat. x)", "Nat→Nat", [id]))).toBe("|T-Fix/result-type");
    expect(verdict(ty("T-Seq", "", "unit; true", "Bool", [ty("T-Unit", "", "unit", "Unit"), ty("T-True", "", "true", "Bool")]))).toBe("ok");
    expect(verdict(ty("T-Seq", "", "0; true", "Bool", [zero(), ty("T-True", "", "true", "Bool")]))).toBe("|T-Seq/first-is-unit");
    expect(verdict(ty("T-Ascribe", "", "0 as Nat", "Nat", [zero()]))).toBe("ok");
    expect(verdict(ty("T-Ascribe", "", "0 as Nat", "Bool", [zero()]))).toBe("|T-Ascribe/result-type");
    expect(verdict(ty("T-Ascribe", "", "0 as Bool", "Bool", [zero()]))).toBe("|T-Ascribe/ascription-matches");
    expect(verdict(ty("T-Unit", "", "unit", "Nat"))).toBe("|T-Unit/result-type");
  });
});

describe("extensions: the rules as shown to a student", () => {
  const E11 = ["E-Seq", "E-SeqNext", "E-Ascribe", "E-Ascribe1", "E-LetV", "E-Let", "E-PairBeta1", "E-PairBeta2", "E-Proj1", "E-Proj2", "E-Pair1", "E-Pair2", "E-CaseInl", "E-CaseInr", "E-Case", "E-Inl", "E-Inr", "E-FixBeta", "E-Fix"];
  const E13 = ["E-RefV", "E-Ref", "E-DerefLoc", "E-Deref", "E-Assign", "E-Assign1", "E-Assign2"];
  const T11 = ["T-Unit", "T-Seq", "T-Ascribe", "T-Let", "T-Pair", "T-Proj1", "T-Proj2", "T-Inl", "T-Inr", "T-Case", "T-Fix"];
  const T13 = ["T-Loc", "T-Ref", "T-Deref", "T-Assign"];

  it("every rule of the two chapters is there under the book's name", () => {
    for (const name of [...E11, ...E13]) expect(S.rules[name], name).toBeDefined();
    for (const name of [...T11, ...T13]) expect(S.typingRules[name], name).toBeDefined();
    expect(Object.keys(S.rules).length).toBe(13 + E11.length + E13.length);
    expect(Object.keys(S.typingRules).length).toBe(10 + T11.length + T13.length);
  });

  it("each has a plain summary and TeX that renders, with and without stores", () => {
    const tables = [S.rules, S.typingRules, S.evalRules({ features: ["bool", "nat", "unit", "seq", "ascribe", "let", "pair", "sum", "fix"] }), S.typingRulesFor({ features: ["bool", "nat", "unit", "seq", "ascribe", "let", "pair", "sum", "fix"] })];
    for (const table of tables)
      for (const rule of Object.values(table)) {
        expect(() => katex.renderToString(rule.tex, { throwOnError: true }), rule.name).not.toThrow();
        expect(rule.summary, rule.name).toMatch(/^[A-Z`].*\.$/s);
        expect(rule.summary.length, rule.name).toBeGreaterThan(30);
        expect(rule.summary, rule.name).not.toMatch(/\bundefined\b|μ|Σ|Γ/);
        expect(rule.section, rule.name).toMatch(/^§\d+\.\d+(, Figure \d+-\d+)?$/);
      }
    // Evaluation rules show the store exactly when references are in the language.
    expect(S.rules["E-IfTrue"]!.tex).toContain(String.raw`\mu`);
    expect(S.evalRules({ features: ["bool"] })["E-IfTrue"]!.tex).not.toContain(String.raw`\mu`);
    expect(S.rules["E-RefV"]!.tex).toContain(String.raw`l \notin \mathit{dom}(\mu)`);
    // Words a beginner has not met are explained where they first matter.
    expect(S.rules["E-RefV"]!.summary).toMatch(/the store \(the memory of the running program\)/);
    expect(S.typingRules["T-Loc"]!.summary).toMatch(/The store typing says, for each location, what type of value is kept there/);
  });
});

// ---- Additions that followed a review ----------------------------------------

describe("evaluate: the limits count the store and can be set", () => {
  /** `succ (succ (… 0))`, `n` deep: 31 constructs for n = 30. */
  const number = (n: number) => Array.from({ length: n }).reduce<S.Term>((t) => S.succ(t), S.zero);

  it("the size limit counts what the store holds, not only the term", () => {
    const store: S.Store = [
      { loc: "l0", value: number(30) },
      { loc: "l1", value: S.zero },
    ];
    // The term stays tiny; only the store is over the limit of 20 constructs.
    expect(S.evaluate(pl("l1 := 0"), 10, 20, { store }).outcome).toBe("too-large");
    expect(S.evaluate(pl("l1 := 0"), 10, 100, { store }).outcome).toBe("value");
    // A loop that makes a new cell every round: the term stays under 20 constructs and the store grows.
    const loop = p("(fix (λf:Nat→Nat. λn:Nat. (λr:Ref Nat. f n) (ref 0))) 0");
    const small = S.evaluate(loop, 400, 60);
    expect(small.outcome).toBe("too-large");
    expect(S.size(small.final)).toBeLessThan(60);
    expect(small.store.length).toBeGreaterThan(30);
    expect(S.evaluate(loop, 400).outcome).toBe("out-of-fuel");
  });

  it("the depth limit can be set, and counts the store too", () => {
    const deep = S.pred(number(30));
    expect(S.evaluate(deep, 10, 20_000, { maxDepth: 10 }).outcome).toBe("too-large");
    expect(S.evaluate(deep, 10, 20_000, { maxDepth: 100 }).outcome).toBe("value");
    expect(S.evaluate(deep, 10).outcome).toBe("value");
    const store: S.Store = [
      { loc: "l0", value: number(30) },
      { loc: "l1", value: S.zero },
    ];
    expect(S.evaluate(pl("l1 := 0"), 10, 20_000, { store, maxDepth: 10 }).outcome).toBe("too-large");
    expect(S.evaluate(pl("l1 := 0"), 10, 20_000, { store, maxDepth: 100 }).outcome).toBe("value");
  });

  it("a long run that fills the store does not slow down as the store grows", () => {
    const loop = p("(fix (λf:Nat→Nat. λn:Nat. (λr:Ref Nat. f n) (ref 0))) 0");
    const start = performance.now();
    const ran = S.evaluate(loop, 5000, 2_000_000);
    expect(ran).toMatchObject({ outcome: "out-of-fuel" });
    expect(ran.store.length).toBe(1250);
    // About 0.1 s; it took 1.3 s when every step measured the whole store again.
    expect(performance.now() - start).toBeLessThan(900);
  });
});

describe("rules: groups, kinds and the corrected pictures", () => {
  it("every rule names the feature it belongs to, and a language has exactly the rules of its features", () => {
    for (const table of [S.evalRulesFor(), S.typingRulesFor()])
      for (const r of Object.values(table)) expect(["core", ...S.ALL_FEATURES], r.name).toContain(r.feature);
    const sets: Feature[][] = [[], ["bool"], ["nat"], ["bool", "nat"], ["nat", "pair"], ["bool", "sum", "fix"], ["nat", "let", "ascribe"], ["nat", "ref"], ["nat", "seq"]];
    for (const features of sets) {
      const on = new Set<string>(["core", ...S.activeFeatures({ features })]);
      const names = (table: Record<string, { feature: string }>) => Object.keys(table).filter((name) => on.has(table[name]!.feature));
      expect(Object.keys(S.evalRulesFor({ features })), features.join()).toEqual(names(S.evalRulesFor()));
      expect(Object.keys(S.typingRulesFor({ features })), features.join()).toEqual(names(S.typingRulesFor()));
    }
    const of = (name: string) => (S.rules[name] ?? S.typingRules[name])!.feature;
    expect(["E-App1", "T-Var", "T-Abs", "E-IfTrue", "T-If", "E-PredSucc", "T-Zero", "E-Seq", "T-Unit", "E-Ascribe", "E-LetV", "T-Pair", "E-CaseInl", "T-Inr", "E-FixBeta", "E-RefV", "T-Loc"].map(of)).toEqual(
      ["core", "core", "core", "bool", "bool", "nat", "nat", "seq", "unit", "ascribe", "let", "pair", "sum", "sum", "fix", "ref", "ref"],
    );
  });

  it("every rule says what kind it is", () => {
    for (const r of Object.values(S.rules)) expect(r.kind, r.name).toBe(r.premises === 0 ? "computation" : "congruence");
    for (const r of Object.values(S.typingRules)) expect(r.kind, r.name).toBe(r.premises === 0 ? "axiom" : "inference");
    expect([S.rules["E-AppAbs"]!.kind, S.rules["E-App2"]!.kind, S.typingRules["T-True"]!.kind, S.typingRules["T-App"]!.kind]).toEqual(["computation", "congruence", "axiom", "inference"]);
    // A group for a rule picker: the computation rules of the pair feature.
    const group = Object.values(S.rules).filter((r) => r.feature === "pair" && r.kind === "computation");
    expect(group.map((r) => r.name)).toEqual(["E-PairBeta1", "E-PairBeta2"]);
  });

  it("E-Assign shows that the location must be in the store, as the checker requires", () => {
    const tex = S.rules["E-Assign"]!.tex;
    expect(tex).toContain("l \\in \\mathit{dom}(\\mu)");
    expect(() => katex.renderToString(tex, { throwOnError: true })).not.toThrow();
    expect(message(S.checkStep(ev("E-Assign", "l0 := 0", "unit", "", "")))).toBe("The store has no cell at the location `l0`, so there is nothing to overwrite.");
    expect(S.checkStep(ev("E-Assign", "l0 := 0", "unit", "l0 ↦ succ 0", "l0 ↦ 0"))).toMatchObject({ ok: true });
  });

  it("the evaluation rules for sums cite the figure with the annotated forms", () => {
    for (const name of ["E-CaseInl", "E-CaseInr", "E-Case", "E-Inl", "E-Inr"]) expect(S.rules[name]!.section, name).toBe("§11.9, Figure 11-10");
    for (const name of ["T-Inl", "T-Inr", "T-Case"]) expect(S.typingRules[name]!.section, name).toMatch(/Figure 11-10/);
  });
});

describe("a store lists each location once", () => {
  const twice: S.Store = [
    { loc: "l0", value: S.zero },
    { loc: "l0", value: S.succ(S.zero) },
  ];
  it("isStore, isStoreTyping and the checkers refuse a location listed twice", () => {
    expect(S.isStore(twice)).toBe(false);
    expect(S.isStore([twice[0]!])).toBe(true);
    expect(S.isStoreTyping([{ loc: "l0", type: S.Nat }, { loc: "l0", type: S.Bool }])).toBe(false);
    expect(S.repeatedLocation(twice)).toBe("l0");
    expect(S.repeatedLocation([twice[0]!])).toBeNull();
    const d: S.StepDeriv = { rule: "E-PredZero", conclusion: { from: p("pred 0"), to: p("0"), storeFrom: twice, storeTo: twice }, premises: [] };
    expect(S.checkStep(d)).toMatchObject({ ok: false, path: [], rule: "E-PredZero", condition: "store-repeats-location" });
    expect(message(S.checkStep(d))).toMatch(/^A store lists each location once, and this one lists `l0` twice\./);
    expect(S.checkStep({ ...d, conclusion: { ...d.conclusion, storeFrom: [twice[0]!], storeTo: [twice[0]!] } })).toMatchObject({ ok: true });
    const t: S.TypingDeriv = { rule: "T-Zero", conclusion: { ctx: [], term: p("0"), type: S.Nat, storeTyping: [{ loc: "l0", type: S.Nat }, { loc: "l0", type: S.Bool }] }, premises: [] };
    expect(S.checkTyping(t)).toMatchObject({ ok: false, path: [], condition: "store-typing-repeats-location" });
    expect(S.storeWellTyped([], [{ loc: "l0", type: S.Nat }], twice)).toMatchObject({ ok: false, loc: "l0", condition: "repeats-location" });
    expect(S.step(pl("!l0"), { store: twice })).toBeNull();
    expect(S.checkClaimedStep(p("pred 0"), p("0"), "E-PredZero", { store: twice })).toMatchObject({ ok: false, problem: "not-a-term", condition: "store-repeats-location" });
  });
});

describe("inferStoreTyping: a store typing read off the store", () => {
  const show = (r: S.InferredStoreTyping) => (r.ok ? S.printStoreTyping(r.storeTyping) : `${r.loc}/${r.condition}`);
  it("gives each cell the type of its value, in whatever order the cells refer to each other", () => {
    expect(show(S.inferStoreTyping([]))).toBe("∅");
    expect(show(S.inferStoreTyping(ps("l0 ↦ 0, l1 ↦ l0, l2 ↦ λx:Nat. !l1")))).toBe("l0:Nat, l1:Ref Nat, l2:Nat→Ref Nat");
    expect(show(S.inferStoreTyping(ps("l1 ↦ l0, l0 ↦ 0")))).toBe("l1:Ref Nat, l0:Nat");
  });
  it("says which cell is in the way when the store has no typing or none can be read off", () => {
    const circle = ps("l0 ↦ λx:Nat. (!l1) x, l1 ↦ λx:Nat. (!l0) x");
    const r = S.inferStoreTyping(circle);
    expect(show(r)).toBe("l0/needs-other-cells");
    expect(message(r)).toBe("The type of the value `λx:Nat. (!l1) x` kept at `l0` cannot be read off the store alone. It mentions a location that is not in the store, or whose own type depends on this cell in turn.");
    // Give the type of one cell and the rest follows.
    expect(show(S.inferStoreTyping(circle, { storeTyping: pst("l0:Nat→Nat") }))).toBe("l0:Nat→Nat, l1:Nat→Nat");
    expect(show(S.inferStoreTyping(ps("l0 ↦ l5")))).toBe("l0/needs-other-cells");
    expect(show(S.inferStoreTyping(ps("l0 ↦ 0, l1 ↦ λx:Nat. x 0")))).toBe("l1/ill-typed-value");
    expect(message(S.inferStoreTyping(ps("l0 ↦ λx:Nat. x 0")))).toMatch(/^The value `λx:Nat. x 0` kept at `l0` has no type\. Only a function can be applied/);
    expect(show(S.inferStoreTyping([{ loc: "l0", value: S.zero }, { loc: "l0", value: S.zero }]))).toBe("l0/repeats-location");
    expect(show(S.inferStoreTyping(null as unknown as S.Store))).toBe("/incomplete");
  });
  it("entries given to start from are kept, also for locations the store does not have", () => {
    expect(show(S.inferStoreTyping(ps("l1 ↦ l0"), { storeTyping: pst("l0:Bool") }))).toBe("l0:Bool, l1:Ref Bool");
  });
});

describe("checkClaimedStep: one claimed step, without a derivation", () => {
  const claim = (from: string, to: string, rule: string, o: { store?: string; storeTo?: string; features?: Feature[]; variant?: string } = {}) => {
    const v = S.checkClaimedStep(pl(from), pl(to), rule, {
      features: o.features,
      variant: o.variant,
      ...(o.store === undefined ? {} : { store: ps(o.store) }),
      ...(o.storeTo === undefined ? {} : { storeTo: ps(o.storeTo) }),
    });
    return v.ok ? "ok" : `${v.problem}/${v.condition}`;
  };
  const said = (from: string, to: string, rule: string, o: { store?: string; storeTo?: string } = {}) =>
    message(S.checkClaimedStep(pl(from), pl(to), rule, { ...(o.store === undefined ? {} : { store: ps(o.store) }), ...(o.storeTo === undefined ? {} : { storeTo: ps(o.storeTo) }) }));

  it("accepts the right rule with the right result, and tells a wrong rule from a wrong result", () => {
    expect(claim("pred 0", "0", "E-PredZero")).toBe("ok");
    expect(claim("(λx:Nat. x) (pred 0)", "(λx:Nat. x) 0", "E-App2")).toBe("ok");
    expect(claim("(λx:Nat. x) (pred 0)", "(λx:Nat. x) 0", "E-App1")).toBe("wrong-rule/wrong-rule");
    expect(claim("(λx:Nat. x) (pred 0)", "pred 0", "E-AppAbs")).toBe("wrong-rule/argument-is-value");
    expect(claim("(λx:Nat. x) (pred 0)", "(λx:Nat. x) (succ 0)", "E-App2")).toBe("wrong-result/premise-to");
    expect(claim("pred 0", "0", "E-If")).toBe("wrong-rule/conclusion-shape");
    expect(claim("pred 0", "0", "E-Nope")).toBe("unknown-rule/unknown-rule");
    expect(claim("0", "0", "E-PredZero")).toBe("no-step/no-step");
    expect(claim("0 0", "0", "E-AppAbs")).toBe("no-step/no-step");
    expect(said("0", "0", "E-PredZero")).toBe("`0` is a value: a finished answer. It takes no step, so no rule applies to it.");
    expect(said("!l0", "0", "E-DerefLoc")).toBe("`!l0` cannot take a step: no rule applies to it. It is stuck.");
  });

  it("names the rule that has the right shape but needs a step that cannot happen", () => {
    expect(claim("ref 0", "l0", "E-Ref", { storeTo: "l0 ↦ 0" })).toBe("wrong-rule/wrong-rule");
    expect(said("!l0", "0", "E-Deref", { store: "l0 ↦ 0" })).toBe(
      "E-Deref has the right shape for this term, but it needs a step above its line: the part it works on would have to take a step first, and here that part cannot. Another rule is the one that applies.",
    );
  });

  it("compares up to the names of bound variables", () => {
    expect(claim("(λx:Nat. λy:Nat. x) 0", "λz:Nat. 0", "E-AppAbs")).toBe("ok");
    expect(claim("(λx:Nat. λy:Nat. x) 0", "λz:Nat. z", "E-AppAbs")).toBe("wrong-result/result");
    expect(said("(λx:Nat. λy:Nat. x) 0", "λz:Nat. z", "E-AppAbs")).toBe("The right side should be the function's body with every `x` replaced by `0`, which is `λy:Nat. 0`. It is `λz:Nat. z`.");
  });

  it("accepts any location that is not in the store yet for a new cell", () => {
    expect(claim("ref 0", "l0", "E-RefV", { storeTo: "l0 ↦ 0" })).toBe("ok");
    expect(claim("ref 0", "l7", "E-RefV", { storeTo: "l7 ↦ 0" })).toBe("ok");
    expect(claim("ref 0", "l7", "E-RefV")).toBe("ok");
    expect(claim("ref 0", "l5", "E-RefV", { store: "l0 ↦ succ 0", storeTo: "l0 ↦ succ 0, l5 ↦ 0" })).toBe("ok");
    expect(claim("ref 0", "l5", "E-RefV", { store: "l0 ↦ succ 0", storeTo: "l5 ↦ 0, l0 ↦ succ 0" })).toBe("ok");
    // Also when the new cell is made deep inside the term.
    expect(claim("{ref 0, 0}", "{l3, 0}", "E-Pair1", { storeTo: "l3 ↦ 0" })).toBe("ok");
    expect(claim("(λx:Ref Nat. x) (ref 0)", "(λx:Ref Nat. x) l9", "E-App2", { storeTo: "l9 ↦ 0" })).toBe("ok");
    // But not a location that is taken, a wrong value, or a location other than the one put in the store.
    expect(claim("ref 0", "l0", "E-RefV", { store: "l0 ↦ succ 0", storeTo: "l0 ↦ 0" })).toBe("wrong-result/fresh-location");
    expect(said("ref 0", "l0", "E-RefV", { store: "l0 ↦ succ 0", storeTo: "l0 ↦ 0" })).toBe("The new cell needs a location that is not in the store yet. `l0` is already there; `l1` is free.");
    expect(claim("ref 0", "l7", "E-RefV", { storeTo: "l7 ↦ succ 0" })).toBe("wrong-result/store-result");
    expect(claim("ref 0", "l7", "E-RefV", { storeTo: "l8 ↦ 0" })).not.toBe("ok");
  });

  it("checks the store after the step when one is claimed, and only then", () => {
    expect(claim("!l0", "0", "E-DerefLoc", { store: "l0 ↦ 0" })).toBe("ok");
    expect(claim("!l0", "succ 0", "E-DerefLoc", { store: "l0 ↦ 0" })).toBe("wrong-result/result");
    expect(claim("l0 := succ 0", "unit", "E-Assign", { store: "l0 ↦ 0" })).toBe("ok");
    expect(claim("l0 := succ 0", "unit", "E-Assign", { store: "l0 ↦ 0", storeTo: "l0 ↦ succ 0" })).toBe("ok");
    expect(claim("l0 := succ 0", "unit", "E-Assign", { store: "l0 ↦ 0", storeTo: "l0 ↦ 0" })).toBe("wrong-result/store-result");
    expect(said("l0 := succ 0", "unit", "E-Assign", { store: "l0 ↦ 0", storeTo: "l0 ↦ 0" })).toMatch(/^After this step the store should be `l0 ↦ succ 0`\. It is `l0 ↦ 0`\./);
    expect(claim("pred 0", "0", "E-PredZero", { store: "l0 ↦ 0", storeTo: "" })).toBe("wrong-result/store-unchanged");
  });

  it("uses the rules of the language and of the variant in use", () => {
    expect(claim("pred 0", "0", "E-PredZero", { features: ["bool"] })).toBe("unknown-rule/unknown-rule");
    expect(claim("(λx:Nat. x) (pred 0)", "(λx:Nat. x) 0", "E-App2", { variant: "simple/no-app2" })).toBe("unknown-rule/unknown-rule");
    expect(claim("fix (λx:Nat. x)", "x", "E-FixBeta", { variant: "simple/fix-drops-substitution" })).toBe("ok");
    expect(claim("fix (λx:Nat. x)", "x", "E-FixBeta")).toBe("wrong-result/result");
    expect(claim("fix (λx:Nat. x)", "fix (λx:Nat. x)", "E-FixBeta")).toBe("ok");
    const t = { variant: "tyarith/pred-zero-false" };
    const pa = (src: string) => p(src) as Parameters<typeof T.checkClaimedStep>[0];
    expect(T.checkClaimedStep(pa("pred 0"), pa("false"), "E-PredZero", t)).toEqual({ ok: true, rule: "E-PredZero" });
    expect(T.checkClaimedStep(pa("pred 0"), pa("0"), "E-PredZero", t)).toMatchObject({ ok: false, problem: "wrong-result" });
    expect(T.checkClaimedStep(pa("pred 0"), pa("0"), "E-PredZero")).toEqual({ ok: true, rule: "E-PredZero" });
    expect(T.checkClaimedStep(pa("pred 0"), pa("0"), "E-PredZero", { variant: "tyarith/no-pred-zero" })).toMatchObject({ ok: false, problem: "unknown-rule" });
    expect(T.checkClaimedStep(pa("succ (pred 0)"), pa("succ 0"), "E-Succ", { variant: "tyarith/no-pred-zero" })).toMatchObject({ ok: false, problem: "no-step" });
  });

  it("accepts exactly the step the evaluator takes, from any state and with any fresh name for a new cell", () =>
    prop(fc.tuple(stateArb, fc.constantFrom(...Object.keys(S.rules)), fc.integer({ min: 20, max: 30 })), ([s, rule, n]) => {
      const d = S.step(s.t, { store: s.store });
      if (!d) {
        expect(S.checkClaimedStep(s.t, s.t, rule, { store: s.store })).toMatchObject({ ok: false, problem: "no-step" });
        return;
      }
      const c = d.conclusion;
      expect(S.checkClaimedStep(s.t, c.to, d.rule, { store: s.store, storeTo: c.storeTo })).toEqual({ ok: true, rule: d.rule });
      expect(S.checkClaimedStep(s.t, c.to, d.rule, { store: s.store })).toEqual({ ok: true, rule: d.rule });
      if (rule !== d.rule) expect(S.checkClaimedStep(s.t, c.to, rule, { store: s.store, storeTo: c.storeTo })).toMatchObject({ ok: false, problem: "wrong-rule" });
      // The same step with the new cell (if there is one) under another unused name.
      const made = (c.storeTo ?? []).find((cell) => S.storeLookup(s.store, cell.loc) === null);
      if (made) {
        const rename = (t: S.Term): S.Term => (t.tag === "loc" ? (t.name === made.loc ? S.loc(`l${n}`) : t) : S.withChildren(t, S.children(t).map(rename)));
        const storeTo = c.storeTo!.map((cell) => ({ loc: cell.loc === made.loc ? `l${n}` : cell.loc, value: rename(cell.value) }));
        expect(S.checkClaimedStep(s.t, rename(c.to), d.rule, { store: s.store, storeTo })).toEqual({ ok: true, rule: d.rule });
      }
      // A wrong right-hand side is a wrong result.
      const off = S.succ(c.to);
      expect(S.checkClaimedStep(s.t, off, d.rule, { store: s.store })).toMatchObject({ ok: false, problem: "wrong-result" });
    }));
});

describe("explainStuck: why a term cannot go on", () => {
  const why = (src: string, o: S.EvalOptions = {}) => {
    const e = S.explainStuck(pl(src), o);
    return { kind: e.kind, at: e.at && S.print(e.at), rules: e.rules };
  };
  it("names the nearest rules and the condition each one misses", () => {
    expect(S.explainStuck(p("pred true")).message).toBe(
      "`pred true` is stuck: it is not a finished answer, and no rule lets it take a step. E-PredZero needs `0` inside the `pred`, and E-PredSucc needs `succ` of a number there. E-Pred needs the part inside to take a step. Here the part inside is `true`: it is a value, so it cannot step, and it is not a number.",
    );
    expect(S.explainStuck(p("0 0")).message).toBe(
      "`0 0` is stuck: it is not a finished answer, and no rule lets it take a step. E-App1 and E-App2 each need one half of the application to take a step, and both halves are values already. E-AppAbs needs the left half to be a function, written `λx:T. …`. Here the left half is `0`, which is not a function.",
    );
    expect(S.explainStuck(p("true.1")).message).toBe(
      "`true.1` is stuck: it is not a finished answer, and no rule lets it take a step. E-PairBeta1 needs a term that looks like `{v1, v2}.1`. E-Proj1 needs the term before `.1` to take a step, and `true` is a value, so it cannot.",
    );
    expect(why("if 0 then 0 else 0")).toEqual({ kind: "stuck", at: "if 0 then 0 else 0", rules: ["E-IfTrue", "E-IfFalse", "E-If"] });
    expect(why("fix 0")).toEqual({ kind: "stuck", at: "fix 0", rules: ["E-FixBeta", "E-Fix"] });
    expect(why("0; 0")).toEqual({ kind: "stuck", at: "0; 0", rules: ["E-Seq", "E-SeqNext"] });
    expect(why("case 0 of inl x ⇒ 0 | inr y ⇒ 0")).toMatchObject({ kind: "stuck", rules: ["E-CaseInl", "E-CaseInr", "E-Case"] });
    expect(why("0 := 0")).toMatchObject({ kind: "stuck", rules: ["E-Assign", "E-Assign1", "E-Assign2"] });
    expect(why("!0")).toMatchObject({ kind: "stuck", rules: ["E-DerefLoc", "E-Deref"] });
  });

  it("points at the part of a bigger term that is in the way", () => {
    expect(why("{0, pred true}.1")).toEqual({ kind: "stuck", at: "pred true", rules: ["E-PredZero", "E-PredSucc", "E-Pred"] });
    expect(why("let x = pred true in x")).toMatchObject({ kind: "stuck", at: "pred true" });
    expect(why("ref (pred true)")).toMatchObject({ kind: "stuck", at: "pred true" });
    expect(S.explainStuck(p("(λx:Nat. x) y")).message).toBe(
      "`(λx:Nat. x) y` is stuck. The part that has to be worked on next is `y`, and no rule lets that part take a step. `y` is a variable that stands for nothing here: nothing around it says what it is. No rule lets a variable take a step by itself, and a variable is not a value.",
    );
  });

  it("looks in the store", () => {
    expect(why("!l0")).toEqual({ kind: "stuck", at: "!l0", rules: ["E-DerefLoc", "E-Deref"] });
    expect(S.explainStuck(pl("!l0")).message).toContain("The store has nothing at the location `l0`, so there is no value to read.");
    expect(S.explainStuck(pl("l0 := 0")).message).toContain("The store has no cell at the location `l0`, so there is nothing to overwrite.");
    expect(why("!l0", { store: ps("l0 ↦ 0") })).toEqual({ kind: "steps", at: null, rules: ["E-DerefLoc"] });
  });

  it("says so when the term is not stuck", () => {
    expect(S.explainStuck(p("succ 0"))).toEqual({ kind: "value", at: null, rules: [], message: "`succ 0` is a value: a finished answer. It needs no step, so it is not stuck." });
    expect(S.explainStuck(p("pred 0"))).toEqual({ kind: "steps", at: null, rules: ["E-PredZero"], message: "`pred 0` is not stuck: it can take a step, by the rule E-PredZero." });
    expect(S.explainStuck({ tag: "app" } as unknown as S.Term).kind).toBe("not-a-term");
  });

  it("under a variant it names the rule that was taken away", () => {
    const e = S.explainStuck(p("(λx:Nat. x) (pred 0)"), { variant: "simple/no-app2" });
    expect(e).toMatchObject({ kind: "stuck", rules: ["E-App2"] });
    expect(e.message).toBe(
      "`(λx:Nat. x) (pred 0)` is stuck: it is not a finished answer, and no rule lets it take a step. That is the effect of the changed rules. The rule E-App2 is removed. In an application `v1 t2` whose left half is finished, nothing lets the argument `t2` take a step any more.",
    );
    expect(S.explainStuck(p("(λx:Nat. x) (pred 0)")).kind).toBe("steps");
    const pa = (src: string) => p(src) as Parameters<typeof T.explainStuck>[0];
    expect(T.explainStuck(pa("pred 0"), { variant: "tyarith/no-pred-zero" })).toMatchObject({ kind: "stuck", at: pa("pred 0") });
    expect(T.explainStuck(pa("pred 0")).kind).toBe("steps");
    expect(T.explainStuck(pa("iszero false"), { variant: "tyarith/pred-zero-false" }).kind).toBe("stuck");
  });

  it("agrees with classify on every state, blames a stuck part, and names only real rules", () =>
    prop(fc.tuple(stateArb, nearMissArb), ([s, odd]) => {
      for (const [t, store] of [[s.t, s.store], [odd, []]] as const) {
        const e = S.explainStuck(t, { store });
        expect(e.kind).toBe(S.classify(t, { store }));
        expect(e.message).not.toMatch(/undefined/);
        if (e.kind === "stuck") {
          expect(S.classify(e.at!, { store })).toBe("stuck");
          for (const r of e.rules) expect(S.rules[r], r).toBeDefined();
        }
      }
    }));
});
