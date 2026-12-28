// The derivation editor's model and the fading stages, against the core.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import * as A from "../src/core/arith/index.ts";
import * as L from "../src/core/lambda/index.ts";
import * as S from "../src/core/simple/index.ts";
import * as T from "../src/core/tyarith/index.ts";
import type { Lang } from "../src/calculi/types.ts";
import { blankCount, blanksOf, fadeLevels, fillFromSolution, maxBlanks, solutionOf, stageHints, stageLabel, stageTree, workedNotes, type SolutionNode } from "../src/calculi/fading.ts";
import { judgmentOps, langOps, ruleGroups, type AnyDeriv, type JudgmentOps } from "../src/calculi/lang.ts";
import { allPaths, blankNode, checkTree, countNodes, fitsStage, fullyGiven, getNode, nodeName, parsePathKey, parseTree, pathKey, printTree, setRule, setText, treePicture, type EditNode } from "../src/calculi/tree.ts";
import { closedArb as simpleClosedArb, openArb, stateArb } from "../testing/support/simpleGen";

const ARITH: Lang = { calculus: "arith" };
const LAMBDA: Lang = { calculus: "lambda" };
const TY: Lang = { calculus: "tyarith" };
const SIMPLE: Lang = { calculus: "simple" };

const arithArb: fc.Arbitrary<A.Term> = fc.letrec<{ t: A.Term }>((tie) => ({
  t: fc.oneof(
    { maxDepth: 5, depthSize: "small" },
    fc.constantFrom<A.Term>(A.tru, A.fls, A.zero),
    tie("t").map(A.succ),
    tie("t").map(A.pred),
    tie("t").map(A.iszero),
    fc.tuple(tie("t"), tie("t"), tie("t")).map(([g, a, b]) => A.ite(g, a, b)),
  ),
})).t;
const nameArb = fc.constantFrom("x", "y", "z", "f");
const lambdaArb: fc.Arbitrary<L.Term> = fc
  .letrec<{ t: L.Term }>((tie) => ({
    t: fc.oneof({ maxDepth: 6, depthSize: "small" }, nameArb.map(L.v), fc.tuple(nameArb, tie("t")).map(([x, b]) => L.lam(x, b)), fc.tuple(tie("t"), tie("t")).map(([a, b]) => L.app(a, b))),
  }))
  .t.map((t) => [...L.freeVars(t)].reduce((acc, x) => L.lam(x, acc), t));
/** Closed terms that are calls, so that most of them can step. */
const callArb: fc.Arbitrary<L.Term> = fc.tuple(lambdaArb, lambdaArb, lambdaArb, fc.nat(2)).map(([a, b, c, shape]) => (shape === 0 ? L.app(a, b) : shape === 1 ? L.app(L.app(a, b), c) : L.app(a, L.app(b, c))));

/** Every fading stage of a derivation the core built: blank it, fill it back in as a student would, and check it. */
function everyStageChecks(d: AnyDeriv, j: JudgmentOps): void {
  const sol = solutionOf(d, j);
  const max = maxBlanks(sol);
  expect(max).toBe(countNodes(sol as unknown as EditNode) === 1 ? 1 : countNodes(sol as unknown as EditNode) + 1);
  for (const blanks of [...Array(max + 1).keys(), "all" as const]) {
    const start = stageTree(sol, blanks);
    const n = blankCount(sol, blanks);
    if (n === 0) {
      expect(fullyGiven(start)).toBe(true);
      expect(checkTree(start, j)).toEqual({ ok: true, nodes: countNodes(start) });
    } else {
      // Something is missing, so the checker cannot accept it yet, and it says so at a real node.
      const v = checkTree(start, j);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(getNode(start, v.path)).not.toBeNull();
    }
    // The bottom line is always given.
    expect(start.given?.text).toBe(true);
    expect(start.text).toBe(sol.text);
    const filled = fillFromSolution(start, sol, j);
    expect(checkTree(filled, j), `stage ${blanks} of ${sol.text}`).toEqual({ ok: true, nodes: countNodes(filled) });
    expect(fitsStage(filled, start)).toBe(true);
  }
  expect(blanksOf(sol, "all").length).toBe(2 * countNodes(sol as unknown as EditNode) - 1);
}

const isPrefix = (a: readonly number[], b: readonly number[]) => a.length <= b.length && a.every((x, i) => x === b[i]);

/** Changing one node of a right derivation is caught, at that node or at one below it (an ancestor in the tree). */
function corruptionIsCaught(d: AnyDeriv, j: JudgmentOps, pick: number, how: number): void {
  const sol = solutionOf(d, j);
  const full = fillFromSolution(stageTree(sol, "all"), sol, j);
  const paths = allPaths(sol);
  const path = paths[pick % paths.length]!;
  const node = getNode(full, path)!;
  const edit = (f: (n: EditNode) => EditNode): EditNode => {
    const go = (n: EditNode, rest: readonly number[]): EditNode => (rest.length === 0 ? f(n) : { ...n, premises: n.premises.map((p, i) => (i === rest[0] ? go(p, rest.slice(1)) : p)) });
    return go(full, path);
  };
  let bad: EditNode;
  if (how % 3 === 0) {
    // Another rule's name on the same line.
    const names = Object.keys(j.rules).filter((r) => r !== node.rule);
    const other = names[how % names.length]!;
    bad = edit((n) => ({ ...n, rule: other }));
  } else if (how % 3 === 1) {
    // Another node's statement on this line.
    const others = paths.map((p) => getNode(full, p)!.text).filter((t) => t !== node.text);
    if (others.length === 0) return;
    bad = edit((n) => ({ ...n, text: others[how % others.length]! }));
  } else {
    bad = edit((n) => ({ ...n, text: "" }));
  }
  const v = checkTree(bad, j);
  expect(v.ok, `${printTree(bad)}`).toBe(false);
  if (!v.ok) expect(isPrefix(v.path, path), `changed ${pathKey(path)}, blamed ${pathKey(v.path)}: ${v.message}\n${printTree(bad)}`).toBe(true);
}

const runs = { numRuns: 300 };

describe("derivation editor against the core", () => {
  it("accepts the evaluator's own derivation at every fading stage (arith)", async () => {
    const j = judgmentOps(ARITH, "eval")!;
    let seen = 0;
    await fc.assert(
      fc.property(arithArb, (t) => {
        const d = A.step(t);
        if (!d) return;
        seen += 1;
        everyStageChecks(d as AnyDeriv, j);
      }),
      runs,
    );
    expect(seen).toBeGreaterThan(30);
  });

  it("accepts the evaluator's own derivation at every fading stage (lambda, up to bound names)", async () => {
    const j = judgmentOps(LAMBDA, "eval")!;
    let seen = 0;
    await fc.assert(
      fc.property(callArb, (t) => {
        const d = L.step(t);
        if (!d) return;
        seen += 1;
        everyStageChecks(d as AnyDeriv, j);
      }),
      runs,
    );
    expect(seen).toBeGreaterThan(20);
  });

  it("accepts the typechecker's own derivation at every fading stage (tyarith and simple)", async () => {
    const ty = judgmentOps(TY, "typing")!;
    await fc.assert(
      fc.property(arithArb, (t) => {
        const r = T.typeOf(t);
        if (r.ok) everyStageChecks(r.deriv as AnyDeriv, ty);
      }),
      runs,
    );
    const st = judgmentOps(SIMPLE, "typing")!;
    await fc.assert(
      fc.property(openArb, ({ ctx, t }) => {
        const r = S.typeOf(ctx, t);
        expect(r.ok).toBe(true);
        if (r.ok && S.size(t) < 40) everyStageChecks(r.deriv as AnyDeriv, st);
      }),
      { numRuns: 120 },
    );
  });

  it("accepts the evaluator's own derivation with stores (simple)", async () => {
    const j = judgmentOps(SIMPLE, "eval")!;
    let seen = 0;
    await fc.assert(
      fc.property(stateArb, ({ t, store }) => {
        const d = S.step(t, { store });
        if (!d || S.size(t) > 40) return;
        seen += 1;
        everyStageChecks(d as AnyDeriv, j);
      }),
      { numRuns: 150 },
    );
    expect(seen).toBeGreaterThan(20);
    await fc.assert(
      fc.property(simpleClosedArb, ({ t }) => {
        const d = S.step(t);
        if (d && S.size(t) < 40) everyStageChecks(d as AnyDeriv, j);
      }),
      { numRuns: 100 },
    );
  });

  it("blames a changed node, or a node below it, never an untouched branch", async () => {
    const arith = judgmentOps(ARITH, "eval")!;
    await fc.assert(
      fc.property(arithArb, fc.nat(50), fc.nat(50), (t, pick, how) => {
        const d = A.step(t);
        if (d) corruptionIsCaught(d as AnyDeriv, arith, pick, how);
      }),
      runs,
    );
    const lam = judgmentOps(LAMBDA, "eval")!;
    await fc.assert(
      fc.property(callArb, fc.nat(50), fc.nat(50), (t, pick, how) => {
        const d = L.step(t);
        // A term that steps to itself has lines that say the same thing twice; changing one for the other changes nothing.
        if (d && !L.alphaEq(d.conclusion.from, d.conclusion.to)) corruptionIsCaught(d as AnyDeriv, lam, pick, how);
      }),
      runs,
    );
    const ty = judgmentOps(TY, "typing")!;
    await fc.assert(
      fc.property(arithArb, fc.nat(50), fc.nat(50), (t, pick, how) => {
        const r = T.typeOf(t);
        if (r.ok) corruptionIsCaught(r.deriv as AnyDeriv, ty, pick, how);
      }),
      runs,
    );
  });
});

describe("statements as typed", () => {
  it("reads a step with any of the arrows, and prints it in the book's notation", () => {
    const j = judgmentOps(ARITH, "eval")!;
    for (const text of ["pred 0 ⟶ 0", "pred 0 --> 0", "pred 0 -> 0", "pred 0 → 0", "  pred 0-->0 "]) {
      const r = j.parse(text);
      expect(r.ok && j.print(r.value), text).toBe("pred 0 ⟶ 0");
    }
    const lam = judgmentOps(LAMBDA, "eval")!;
    const r = lam.parse("(\\x. x) (\\y. y) --> \\y. y");
    expect(r.ok && lam.print(r.value)).toBe("(λx. x) (λy. y) ⟶ λy. y");
    expect(lam.symbols).toEqual(expect.arrayContaining(["λ", "⟶"]));
  });

  it("says what is wrong with a statement that does not read", () => {
    const j = judgmentOps(ARITH, "eval")!;
    expect(j.parse("   ")).toEqual({ ok: false, message: "" });
    expect(j.parse("pred 0")).toMatchObject({ ok: false, message: expect.stringContaining("t ⟶ t′") });
    expect(j.parse("pred 0 --> 0 --> 0")).toMatchObject({ ok: false, message: expect.stringContaining("more than one arrow") });
    expect(j.parse("pred --> 0")).toMatchObject({ ok: false, message: expect.stringContaining("left side") });
    expect(j.parse("pred 0 --> ")).toMatchObject({ ok: false, message: expect.stringContaining("right side") });
  });

  it("reads typing statements, with the context and the last colon found correctly", () => {
    const ty = judgmentOps(TY, "typing")!;
    const a = ty.parse("succ 0 : Nat");
    expect(a.ok && ty.print(a.value)).toBe("succ 0 : Nat");
    expect(ty.parse("∅ ⊢ 0 : Nat").ok).toBe(true);
    expect(ty.parse("x:Nat ⊢ 0 : Nat")).toMatchObject({ ok: false, message: expect.stringContaining("no variables") });
    expect(ty.parse("succ 0")).toMatchObject({ ok: false, message: expect.stringContaining("colon") });
    expect(ty.parse("succ 0 : Int")).toMatchObject({ ok: false, message: expect.stringContaining("type") });

    const st = judgmentOps(SIMPLE, "typing")!;
    for (const text of ["x:Bool ⊢ λy:Nat. x : Nat→Bool", "x:Bool |- \\y:Nat. x : Nat->Bool"]) {
      const r = st.parse(text);
      expect(r.ok && st.print(r.value), text).toBe("x:Bool ⊢ λy:Nat. x : Nat→Bool");
    }
    const empty = st.parse("empty |- 0 : Nat");
    expect(empty.ok && st.print(empty.value)).toBe("∅ ⊢ 0 : Nat");
    const sigma = st.parse("∅ | l0:Nat ⊢ !l0 : Nat");
    expect(sigma.ok && st.print(sigma.value)).toBe("∅ | l0:Nat ⊢ !l0 : Nat");
    expect(st.parse("0 : Nat")).toMatchObject({ ok: false, message: expect.stringContaining("⊢") });
    expect(st.parse("∅ ⊢ 0")).toMatchObject({ ok: false, message: expect.stringContaining("colon") });
    expect(st.lead((st.parse("x:Bool ⊢ x : Bool") as { ok: true; value: unknown }).value)).toBe("x:Bool ⊢ x : …");
  });

  it("reads steps with stores, including a case term and the ASCII store arrow", () => {
    const j = judgmentOps(SIMPLE, "eval")!;
    const r = j.parse("!l0 | l0 |-> succ 0 --> succ 0 | l0 ↦ succ 0");
    expect(r.ok && j.print(r.value)).toBe("!l0 | l0 ↦ succ 0 ⟶ succ 0 | l0 ↦ succ 0");
    const c = j.parse("case inl 0 as Nat+Bool of inl x ⇒ x | inr y ⇒ 0 --> 0");
    expect(c.ok && j.print(c.value)).toBe("case inl 0 as Nat+Bool of inl x ⇒ x | inr y ⇒ 0 ⟶ 0");
    const fresh = j.parse("ref 0 | ∅ ⟶ l0 | l0 ↦ 0");
    expect(fresh.ok && j.print(fresh.value)).toBe("ref 0 | ∅ ⟶ l0 | l0 ↦ 0");
    // The round trip holds for whatever the evaluator produces.
    expect(j.lead((fresh as { ok: true; value: unknown }).value)).toBe("ref 0 | ∅ ⟶ …");
  });

  it("prints what it reads, for every statement of a derivation the core builds", async () => {
    const j = judgmentOps(SIMPLE, "eval")!;
    await fc.assert(
      fc.property(stateArb, ({ t, store }) => {
        const d = S.step(t, { store });
        if (!d) return;
        const text = j.print(d.conclusion);
        const back = j.parse(text);
        expect(back.ok && j.print(back.value), text).toBe(text);
      }),
      { numRuns: 200 },
    );
  });

  it("groups rules for a picker by what they are about", () => {
    const small = ruleGroups(langOps(LAMBDA).eval.rules);
    expect(small.map((g) => g.rules)).toEqual([["E-App1", "E-App2"], ["E-AppAbs"]]);
    const arith = ruleGroups(langOps(ARITH).eval.rules);
    expect(arith.map((g) => g.label)).toEqual(["Truth values and if", "Numbers"]);
    expect(arith.flatMap((g) => g.rules)).toHaveLength(10);
    const all = ruleGroups(langOps(SIMPLE).typing!.rules);
    expect(all.length).toBeGreaterThan(6);
    expect(new Set(all.flatMap((g) => g.rules)).size).toBe(Object.keys(S.typingRules).length);
  });
});

describe("the tree a student edits", () => {
  const j = judgmentOps(ARITH, "eval")!;
  const root = (): EditNode => ({ rule: "", text: "if iszero 0 then 0 else succ 0 ⟶ if true then 0 else succ 0", premises: [], given: { text: true } });

  it("gives a node one slot per premise of its rule, and keeps work when the rule changes back", () => {
    let t = setRule(root(), [], "E-If", 1);
    expect(t.premises).toHaveLength(1);
    t = setText(t, [0], "iszero 0 --> true");
    t = setRule(t, [0], "E-IszeroZero", 0);
    expect(checkTree(t, j)).toEqual({ ok: true, nodes: 2 });
    const without = setRule(t, [], "E-IfTrue", 0);
    expect(without.premises).toHaveLength(0);
    expect(without.spare).toHaveLength(1);
    const back = setRule(without, [], "E-If", 1);
    expect(back.premises[0]).toEqual(t.premises[0]);
    expect(back.spare).toBeUndefined();
    // Blank slots are not worth keeping.
    expect(setRule(setRule(root(), [], "E-If", 1), [], "E-IfTrue", 0).spare).toBeUndefined();
  });

  it("does not let a given part be changed", () => {
    const t = root();
    expect(setText(t, [], "0 --> 0")).toBe(t);
    const locked: EditNode = { ...t, rule: "E-If", premises: [blankNode()], given: { text: true, rule: true } };
    expect(setRule(locked, [], "E-IfTrue", 0)).toBe(locked);
    expect(setText(locked, [0, 3], "x")).toBe(locked);
  });

  it("reports the first failing node with the checker's own message, in the checker's order", () => {
    // No rule yet: reported before anything else.
    expect(checkTree(root(), j)).toMatchObject({ ok: false, path: [], condition: "incomplete", message: expect.stringContaining("no rule yet") });
    // A rule that does not fit the term: reported at the root while the premise is still blank.
    expect(checkTree(setRule(root(), [], "E-Succ", 1), j)).toMatchObject({ ok: false, path: [], condition: "conclusion-shape" });
    // The right rule, a blank premise: the premise is the failing node.
    let t = setRule(root(), [], "E-If", 1);
    expect(checkTree(t, j)).toMatchObject({ ok: false, path: [0], condition: "incomplete" });
    // A premise about the wrong part: the rule below it says so.
    t = setRule(setText(t, [0], "pred 0 --> 0"), [0], "E-PredZero", 0);
    expect(checkTree(t, j)).toMatchObject({ ok: false, path: [], condition: "premise-from", message: expect.stringContaining("iszero 0") });
    // A premise with a false result: the premise itself is blamed.
    t = setRule(setText(t, [0], "iszero 0 --> false"), [0], "E-IszeroZero", 0);
    expect(checkTree(t, j)).toMatchObject({ ok: false, path: [0], rule: "E-IszeroZero", condition: "result" });
    // Text that does not read: the reader's message, at that node.
    t = setText(t, [0], "iszero 0 --> tru");
    const v = checkTree(t, j);
    expect(v).toMatchObject({ ok: false, path: [0], condition: "does-not-read" });
    expect(!v.ok && v.message).toContain("right side");
  });

  it("prints the tree with its blanks, for the professor", () => {
    const t = setRule(root(), [], "E-If", 1);
    expect(printTree(t)).toBe("if iszero 0 then 0 else succ 0 ⟶ if true then 0 else succ 0   by E-If\n  its premise:\n    ____   by ____");
    expect(nodeName([])).toBe("the bottom line");
    expect(nodeName([0, 1])).toBe("premise 2 of premise 1");
  });

  it("draws the picture of what is built so far, blanks included", () => {
    const t = setRule(root(), [], "E-If", 1);
    const p = treePicture(t, j);
    expect(p.tex).toContain(String.raw`\dfrac{\texttt{?}}`);
    expect(p.tex).toContain("E-If");
    expect(p.words).toContain("premise 1: blank, by no rule yet");
    expect(treePicture(root(), j).tex).not.toContain("dfrac");
    // Only plain text reaches TeX, whatever is typed as a rule name.
    expect(treePicture({ ...t, rule: "E-If}\\evil{" }, j).tex).toContain("E-Ifevil");
  });

  it("reads a draft back only if it is a tree, and only if it still fits its stage", () => {
    const t = setRule(root(), [], "E-If", 1);
    expect(parseTree(JSON.parse(JSON.stringify(t)))).toEqual(t);
    for (const bad of [null, 3, "x", {}, { rule: 1, text: "", premises: [] }, { rule: "", text: "", premises: [{}] }, { rule: "", text: "x".repeat(3000), premises: [] }]) expect(parseTree(bad)).toBeNull();
    let deep: unknown = { rule: "", text: "", premises: [] };
    for (let i = 0; i < 60; i++) deep = { rule: "", text: "", premises: [deep] };
    expect(parseTree(deep)).toBeNull();
    expect(fitsStage(t, root())).toBe(true);
    expect(fitsStage({ ...t, text: "0 ⟶ 0" }, root())).toBe(false);
    expect(fitsStage({ ...t, given: undefined }, root())).toBe(false);
    expect(parsePathKey("")).toEqual([]);
    expect(parsePathKey("0.1")).toEqual([0, 1]);
    expect(parsePathKey("0.x")).toBeNull();
  });
});

describe("fading", () => {
  const j = judgmentOps(ARITH, "eval")!;
  const sol = (src: string): SolutionNode => solutionOf(j.solve(src)!, j);
  const three = sol("if iszero (pred 0) then 0 else succ 0");

  it("takes away one more piece per level, from the top of the derivation down", () => {
    expect(fadeLevels(three)).toEqual([
      [{ path: [0, 0], part: "rule" }],
      [{ path: [0, 0], part: "text" }],
      [
        { path: [0], part: "rule" },
        { path: [0], part: "text" },
      ],
      [{ path: [], part: "rule" }],
    ]);
    expect(fadeLevels(sol("pred 0"))).toEqual([[{ path: [], part: "rule" }]]);
    // One rule name missing: everything else is given, and the slot is there.
    const one = stageTree(three, 1);
    expect(one.premises[0]!.premises[0]).toEqual({ rule: "", text: "pred 0 ⟶ 0", premises: [], given: { text: true } });
    // One step missing: the slot is there because the rule below is given.
    expect(stageTree(three, 2).premises[0]!.premises[0]).toEqual({ rule: "", text: "", premises: [] });
    // Two steps missing: the middle rule is blank, so the top slot does not exist yet.
    expect(stageTree(three, 3).premises[0]).toEqual({ rule: "", text: "", premises: [] });
    expect(stageTree(three, "all")).toEqual({ rule: "", text: three.text, premises: [], given: { text: true } });
    expect(stageTree(three, 99)).toEqual(stageTree(three, "all"));
    expect(fullyGiven(stageTree(three, 0))).toBe(true);
  });

  it("labels stages and explains the worked one from the rule table", () => {
    expect([0, 1, 2, 3, "all" as const].map((b) => stageLabel(three, b))).toEqual([
      "worked example to read",
      "one rule name is missing",
      "one step is missing",
      "2 steps are missing",
      "only the bottom line is given",
    ]);
    const notes = workedNotes(three, j);
    expect(notes).toHaveLength(3);
    expect(notes[0]).toMatch(/step to justify.*E-If.*one premise/);
    expect(notes[2]).toMatch(/premise that E-IsZero asks for.*E-PredZero has no premise/);
    // The page shows a derivation as a stack with premises under their line: no note may point "above" or "below".
    for (const n of notes) expect(n).not.toMatch(/above|below/);
    expect(workedNotes(three, j, ["mine"])[0]).toBe("mine");
  });

  it("makes three hints from the known solution: where to look, the rule, nearly the next move", () => {
    const rule = stageHints(three, 1, j);
    expect(rule[0]).toContain("pred 0 ⟶ 0");
    expect(rule[0]).not.toContain("E-PredZero");
    // On a stage where one rule name is all that is missing, the name is the whole answer: only the third hint gives it.
    expect(rule[1]).not.toContain("E-PredZero");
    expect(rule[1]).toContain("The number before `0`");
    expect(rule[2]).toContain("E-PredZero");
    const text = stageHints(three, 2, j);
    expect(text[0]).toContain("E-IsZero");
    expect(text[2]).toContain("pred 0 ⟶ …");
    // The third hint never gives the whole missing line.
    expect(text.join(" ")).not.toContain("pred 0 ⟶ 0");
    const all = stageHints(three, "all", j);
    expect(all[1]).toContain("E-If");
    expect(all[2]).toContain("iszero (pred 0) ⟶ …");
    expect(all.join(" ")).not.toContain("iszero (pred 0) ⟶ iszero 0");
    for (const h of [...rule, ...text, ...all, ...stageHints(three, 0, j)]) expect(h.trim().length).toBeGreaterThan(20);
    // Typing statements too.
    const ty = judgmentOps(TY, "typing")!;
    const typed = solutionOf(ty.solve("if true then 0 else succ 0")!, ty);
    expect(stageHints(typed, "all", ty)[1]).toContain("T-If");
    expect(stageHints(typed, 2, ty)[2]).toContain("`0 : …`");
  });
});
