// The proof builder without its page: stages, editing, undo, names, grading,
// hints, forms, what is stored and what the professor is told.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyMove, MOVES, SIMILAR } from "../src/core/logic/index.ts";
import { FIXTURES } from "../testing/support/logicFixtures";
import { randomArgs, Rng } from "../testing/support/logicGen";
import { proofExercises } from "../testing/support/proofExercises";
import { nodeBlockId, parseNodeKey } from "../src/app/exercises/anchors.ts";
import { decodeSession, encodeSession } from "../src/app/exercises/session.ts";
import { proofContext, stepQuote } from "../src/logic/context.ts";
import { boxValue, earlierCases, fillBox, formOf, offers, openDraft, partsOf, symbolsFor, UNTAUGHT } from "../src/logic/form.ts";
import { hintsAt } from "../src/logic/hints.ts";
import { blankCount, firstMoves, reportOf, setUp, setupOf, solutionMoves, stageStart, type ProofFamily, type Setup } from "../src/logic/setup.ts";
import { countMoves, fitsStart, getAt, movesOf, parseArgs, parseTree, pathKey, tidyArgs, toCore, type PNode } from "../src/logic/tree.ts";
import { moveTitle, showing, outline, progressOf, progressText, stepAt } from "../src/logic/words.ts";
import { dropLost, goTo, parseWork, placeOf, redo, removeStep, startWork, stepCheck, submit, undo, type ProofWork } from "../src/logic/work.ts";
import { buildContext, buildProfessorInput } from "../src/professor/prompt.ts";
import { PROOF_RULE } from "../src/logic/professor.ts";
import { MAX_WORK_LENGTH } from "../src/app/drafts.ts";

const samples = proofExercises.filter((e): e is ProofFamily => e.kind === "proof");
const ok = (s: Setup | string): Setup => {
  if (typeof s === "string") throw new Error(s);
  return s;
};
const setups: { name: string; s: Setup }[] = [
  ...FIXTURES.filter((f) => f.proof).map((f) => ({
    name: f.name,
    s: ok(setUp({ theory: f.theory.id, autoClose: f.autoClose, moves: f.moves }, { goal: f.goal, vars: f.vars, givens: f.givens, lemmas: f.lemmas?.map(({ name, statement }) => ({ name, statement })), solution: f.proof! })),
  })),
  ...samples.flatMap((e) => e.stages.map((_, i) => ({ name: `${e.id} stage ${i}`, s: ok(setupOf(e, i)) }))),
];
const byName = (name: string): Setup => setups.find((x) => x.name.startsWith(name))!.s;

/** Puts the stored proof's steps in, the way the page does. */
function complete(s: Setup, from: PNode | null): ProofWork {
  let w = startWork(from);
  for (const m of solutionMoves(s)) {
    if (getAt(w.tree, m.path)) continue;
    w = { ...w, at: m.path, draft: { move: m.node.move, args: m.node.args } };
    const done = submit(s.problem, w);
    expect(done?.graded, `${pathKey(m.path)} ${m.node.move}`).toMatchObject({ ok: true });
    w = done!.work;
  }
  return w;
}

describe("stages", () => {
  it.each(setups)("$name: every number of blanks completes to a proof when filled from the solution", ({ s }) => {
    for (let blanks = 0; blanks <= s.size; blanks++) {
      const start = stageStart(s, blanks);
      expect(countMoves(start)).toBe(s.size - blanks);
      expect(movesOf(start).every((m) => m.node.given)).toBe(true);
      const r = reportOf(s.problem, start);
      expect(r.status).toBe(blanks === 0 ? "proved" : "unfinished");
      if (blanks > 6 && blanks < s.size && blanks % 5) continue;
      const w = complete(s, start);
      expect(reportOf(s.problem, w.tree).status).toBe("proved");
      expect(fitsStart(w.tree, start)).toBe(true);
    }
  });
  it("the samples have the shapes the page has to cope with", () => {
    expect(byName("px-long").size).toBeGreaterThanOrEqual(30);
    expect(byName("px-repeat").size).toBeGreaterThanOrEqual(18);
    for (const e of samples) for (const st of e.stages) expect(blankCount(100, st.blanks)).toBeLessThanOrEqual(100);
  });
  it("the first moves of a proof never have a step without the one before it", () => {
    for (const { s } of setups) for (let k = 0; k <= s.size; k++) expect(countMoves(firstMoves(s.solution, k))).toBe(k);
  });
});

describe("names", () => {
  it("writes out every name that a move with name fields brings in", () => {
    for (const { s } of setups)
      for (const m of solutionMoves(s)) {
        const place = stepAt(reportOf(s.problem, s.solution), m.path)!;
        const r = m.node.move === SIMILAR ? null : applyMove(s.problem, place.state, m.node.move, m.node.args);
        if (!r || "condition" in r) continue;
        const f = MOVES.get(m.node.move)!.fields.find((x) => x.kind === "name" || x.kind === "names");
        if (!f) continue;
        const names = [m.node.args[f.name] ?? []].flat() as string[];
        for (const g of r.subgoals.flatMap((x) => x.state.givens)) if (!place.state.givens.some((y) => y.name === g.name)) expect(names, `${m.node.move} brings in ${g.name}`).toContain(g.name);
      }
  });
  it("leaves later steps alone when an earlier given gets another name", () => {
    const s = byName("contrapositive");
    let w = complete(s, null);
    w = submit(s.problem, { ...goTo(w, []), at: [], draft: { move: "assume", args: { names: ["a", "b", "c"] } } })!.work;
    expect(reportOf(s.problem, w.tree).status).toBe("proved");
    expect(getAt(w.tree, [0])!.args).toMatchObject({ given: "a", facts: ["c"] });
    expect(movesOf(w.tree).some((m) => m.node.lost)).toBe(false);
  });
  it("keeps the later steps and marks them when what they name goes away", () => {
    const s = byName("contrapositive");
    const done = complete(s, null);
    // Only one given is brought in now: the others are gone.
    const w = submit(s.problem, { ...done, at: [], draft: { move: "assume", args: { names: ["pq"] } } })!.work;
    const step = getAt(w.tree, [0])!;
    expect(step.move).toBe("use");
    expect(step.lost).toEqual([{ name: "p", kind: "given", was: "P" }]);
    expect(reportOf(s.problem, w.tree).status).toBe("wrong");
    // Putting it back makes the whole proof good again.
    const back = submit(s.problem, { ...w, at: [], draft: { move: "assume", args: { names: ["pq", "nq", "x"] } } })!.work;
    expect(reportOf(s.problem, back.tree).status).toBe("proved");
    expect(movesOf(back.tree).some((m) => m.node.lost)).toBe(false);
    const quiet = dropLost(w, [0]);
    expect(getAt(quiet.tree, [0])!.lost).toBeUndefined();
  });
  it("sets aside the work of a case that is gone, and brings it back with the case", () => {
    const s = byName("depth is at most size");
    const done = complete(s, null);
    const strong = submit(s.problem, { ...done, at: [], draft: { move: "take", args: {} } })!.work;
    const top = strong.tree!;
    expect(countMoves(top) + (top.aside ?? []).reduce((n, a) => n + countMoves(a.node), 0)).toBe(s.size);
    const back = submit(s.problem, { ...strong, at: [], draft: { move: "induction", args: { on: "t" } } })!.work;
    expect(reportOf(s.problem, back.tree).status).toBe("proved");
  });
});

describe("random editing", () => {
  const any = fc.record({ which: fc.nat(), seed: fc.integer(), moves: fc.integer({ min: 1, max: 14 }), from: fc.nat() });
  const all = [...MOVES.keys(), SIMILAR];

  it("never crashes, never loses a step outside the place edited, and undo and redo restore exactly", async () => {
    await fc.assert(
      fc.asyncProperty(any, async ({ which, seed, moves, from }) => {
        const { s } = setups[which % setups.length]!;
        const p = s.problem;
        const r = new Rng(seed);
        let w = startWork(firstMoves(s.solution, from % (s.size + 1)));
        const trail: (PNode | null)[] = [w.tree];
        for (let i = 0; i < moves; i++) {
          const rep = reportOf(p, w.tree);
          const place = r.pick(rep.steps);
          const before = w;
          if (r.chance(0.15)) w = removeStep(w, place.path);
          else {
            const move = r.pick(all);
            const args = move === SIMILAR ? { to: r.pick(earlierCases(rep, place.path).map((c) => c.to).concat("x")) } : (parseArgs(JSON.parse(JSON.stringify(randomArgs(r, p, place.state, move)))) ?? {});
            const done = submit(p, { ...w, at: place.path, draft: { move, args } }, { anyway: r.chance(0.3) });
            w = done!.work;
            if (done!.outcome === "pending") expect(w.tree).toBe(before.tree);
          }
          if (w.tree === before.tree) continue;
          trail.push(w.tree);
          // Everything outside the place is as it was.
          for (const m of movesOf(before.tree)) {
            const inside = m.path.length >= place.path.length && place.path.every((x, k) => x === m.path[k]);
            const above = m.path.length < place.path.length && m.path.every((x, k) => x === place.path[k]);
            if (!inside && !above) expect(getAt(w.tree, m.path)).toEqual(m.node);
            if (above) expect(getAt(w.tree, m.path)!.args).toEqual(m.node.args);
          }
          reportOf(p, w.tree);
          // What is stored comes back the same.
          expect(parseTree(JSON.parse(JSON.stringify(w.tree)))).toEqual(w.tree);
          expect(parseWork(JSON.parse(JSON.stringify(w)))).toEqual(w);
          expect(encodeSession({ work: w, run: { checks: 0, hints: 0, done: false } }, startWork(null)).length).toBeLessThan(MAX_WORK_LENGTH);
        }
        const last = w;
        const steps = w.past.length;
        for (let i = 0; i < steps; i++) {
          w = undo(w);
          expect(w.tree).toEqual(trail[trail.length - 2 - i]);
        }
        for (let i = 0; i < steps; i++) w = redo(w);
        expect(w.tree).toEqual(last.tree);
      }),
      { numRuns: 250 },
    );
  });

  it("no name in a later step quietly comes to stand for another statement", async () => {
    await fc.assert(
      fc.asyncProperty(any, async ({ which, seed }) => {
        const { s } = setups[which % setups.length]!;
        const p = s.problem;
        const r = new Rng(seed);
        const places = solutionMoves(s).filter((m) => m.node.sub.length);
        if (!places.length) return;
        const at = r.pick(places).path;
        const w = { ...startWork(s.solution), at };
        const was = reportOf(p, w.tree);
        const move = r.chance(0.6) ? getAt(w.tree, at)!.move : r.pick([...MOVES.keys()]);
        const args = parseArgs(JSON.parse(JSON.stringify(randomArgs(r, p, stepAt(was, at)!.state, move)))) ?? {};
        const done = submit(p, { ...w, draft: { move, args } });
        if (!done?.graded.ok) return;
        const now = reportOf(p, done.work.tree);
        for (const m of movesOf(done.work.tree)) {
          if (m.path.length <= at.length || !at.every((x, k) => x === m.path[k]) || typeof m.node.args.given !== "string") continue;
          const old = getAt(s.solution, m.path);
          const [a, b] = [stepAt(was, m.path), stepAt(now, m.path)];
          if (!old || !a || !b || old.move !== m.node.move || m.node.args.given !== old.args.given) continue;
          const [f, g] = [a, b].map((x) => x.state.givens.find((y) => y.name === m.node.args.given));
          // The same name in the same step: the same kind of thing, or marked, or gone and so refused by the checker.
          if (f && g && !m.node.lost?.some((l) => l.name === f.name)) expect(g.statement.tag).toBe(f.statement.tag);
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe("grading", () => {
  const swap = ok(setupOf(samples[0]!, 3));
  const at = (w: ProofWork, move: string, args = {}): ProofWork => ({ ...w, draft: { move, args } });

  it("a step that works is part of the way, the last one is right, one that does not work is wrong and stays out", () => {
    const one = submit(swap.problem, at(startWork(null), "assume", { names: ["h"] }))!;
    expect(one).toMatchObject({ outcome: "partial", graded: { ok: true } });
    expect(one.work.at).toEqual([0]);
    const bad = submit(swap.problem, at(one.work, "exact", { given: "h" }))!;
    expect(bad).toMatchObject({ outcome: "wrong", graded: { ok: false } });
    expect(bad.work.tree).toBe(one.work.tree);
    expect(bad.work.draft).toEqual({ move: "exact", args: { given: "h" } });
    const w = complete(swap, null);
    expect(reportOf(swap.problem, w.tree).status).toBe("proved");
  });
  it("nothing filled in, or text that does not read, is not judged", () => {
    const one = submit(swap.problem, at(startWork(null), "assume"))!.work;
    for (const [move, args] of [["exact", {}], ["claim", { statement: "" }], ["claim", { statement: "P ∧" }], ["claim", { statement: "P (" }], ["claim", { statement: "P", name: "h1" }], [SIMILAR, {}]] as const)
      expect(submit(swap.problem, at(one, move, args)), `${move} ${JSON.stringify(args)}`).toMatchObject({ outcome: "pending", graded: { pending: true }, work: { tree: one.tree } });
  });
  it("in an exam a step that does not work goes in, and one with a blank does not", () => {
    const one = submit(swap.problem, at(startWork(null), "assume"))!.work;
    const bad = submit(swap.problem, at(one, "choose", { side: "left" }), { anyway: true })!;
    expect(getAt(bad.work.tree, [0])?.move).toBe("choose");
    expect(submit(swap.problem, at(one, "exact"), { anyway: true })!.work.tree).toBe(one.tree);
  });
  it("shows the last verdict only where it belongs, and says when the step has changed since", () => {
    const one = submit(swap.problem, at(startWork(null), "assume", { names: ["h"] }))!;
    const r1 = reportOf(swap.problem, one.work.tree);
    expect(stepCheck(swap.problem, one.work, r1, one.checked)).toMatchObject({ about: "accepted", stale: false, verdict: { ok: true } });
    const bad = submit(swap.problem, at(one.work, "choose", { side: "left" }))!;
    const see = (w: ProofWork) => stepCheck(swap.problem, w, reportOf(swap.problem, w.tree), bad.checked);
    expect(see(bad.work)).toMatchObject({ about: "current", stale: false, verdict: { ok: false } });
    expect(see(at(bad.work, "choose", { side: "right" }))).toMatchObject({ stale: true });
    expect(see(goTo(bad.work, []))).toBeNull();
    expect(see(undo(bad.work))).toBeNull();
    expect(stepCheck(swap.problem, one.work, r1, { at: "x" })).toBeNull();
  });
  it("steps the exercise gave cannot be changed or taken away", () => {
    const w = startWork(stageStart(swap, 1));
    expect(removeStep(w, [])).toBe(w);
    expect(submit(swap.problem, { ...w, at: [], draft: { move: "assume", args: {} } })).toBeNull();
  });
  it("damaged storage gives nothing rather than something odd", async () => {
    await fc.assert(
      fc.asyncProperty(fc.anything(), async (x) => {
        parseWork(x);
        parseTree(x);
        const s = decodeSession(JSON.stringify({ w: x }) ?? "", startWork(null), parseWork);
        reportOf(swap.problem, s.work.tree);
      }),
    );
    expect(parseTree({ move: "nonsense", args: {}, sub: [] })).toBeUndefined();
    expect(fitsStart(null, stageStart(swap, 1))).toBe(false);
  });
});

describe("the form of a move", () => {
  it("has a box for everything the stored proofs fill in, and filling the boxes gives the same step", () => {
    for (const { s } of setups) {
      const rep = reportOf(s.problem, s.solution);
      for (const m of solutionMoves(s)) {
        const place = stepAt(rep, m.path)!;
        let args = {};
        // The names of the cases of a split are written by the checker and have no box.
        const { names: _names, ...boxed } = m.node.args;
        const want = MOVES.get(m.node.move)?.pins ? boxed : m.node.args;
        for (let round = 0; round < 6; round++)
          for (const b of formOf(s.problem, place.state, m.node.move, args, earlierCases(rep, m.path))) {
            const x = want[b.name];
            const value = b.index === undefined ? x : [x ?? []].flat()[b.index];
            if (value !== undefined && boxValue(args, b) !== [value].flat().join(", ")) args = fillBox(args, b, value);
          }
        const norm = (a: object) => tidyArgs(Object.fromEntries(Object.entries(a).map(([k, x]) => [k, k === "terms" || k === "facts" || k === "names" || k === "what" ? [x].flat() : x])));
        expect(norm(args), `${m.node.move} at ${pathKey(m.path)}`).toEqual(norm(want));
        // Everything filled in from a list is in that list.
        for (const b of formOf(s.problem, place.state, m.node.move, want, earlierCases(rep, m.path))) {
          const v = boxValue(want, b);
          if (v && b.options && b.kind !== "several") expect(b.options.map((o) => o.value)).toContain(v);
        }
        expect(offers(s.problem, place.state, earlierCases(rep, m.path)).find((o) => o.id === m.node.move)?.fits, m.node.move).toBe(true);
      }
    }
  });
  it("offers parts of what is on the page, and never a bound variable", () => {
    const s = byName("one for all gives");
    const rep = reportOf(s.problem, s.solution);
    expect(partsOf(s.problem, s.problem.state, [s.problem.state.goal], { sort: "Thing" })).toEqual([]);
    const later = stepAt(rep, [0, 0, 0])!.state;
    expect(partsOf(s.problem, later, [later.goal], { sort: "Thing" }).sort()).toEqual(["a", "b"]);
  });
  it("writes the names of every case into an induction, and chooses them again when the step changes", () => {
    const s = byName("px-long");
    const p = s.problem;
    const first = submit(p, { ...startWork(null), at: [], draft: { move: "derivation", args: {} } })!;
    const names = first.work.tree!.args.names;
    expect(Array.isArray(names) && names[2]).toContain("IH1");
    // They are not in the form; another given to work on makes them void.
    const boxes = formOf(p, p.state, "derivation", first.work.tree!.args);
    expect(boxes.some((b) => b.name === "names")).toBe(false);
    expect(fillBox(first.work.tree!.args, boxes.find((b) => b.name === "on")!, "x")).toEqual({ on: "x" });
  });
  it("says 'just like' by the name of a constructor or rule, which a renaming leaves alone", () => {
    const s = byName("px-long");
    const rep = reportOf(s.problem, s.solution);
    expect(earlierCases(rep, [3]).map((c) => c.to)).toEqual(["T-True", "T-False", "T-If"]);
    const d = byName("px-depth");
    const cases = earlierCases(reportOf(d.problem, d.solution), [5]);
    expect(cases.at(-1)).toMatchObject({ key: "pred t1", to: "pred" });
  });
  it("offers every move the core has and a lesson teaches, the one that puts a given back too", () => {
    const s = byName("px-swap");
    const st = stepAt(reportOf(s.problem, s.solution), [0])!.state;
    const ids = offers(s.problem, st, []).map((o) => o.id);
    expect([...ids].sort()).toEqual([...MOVES.keys()].filter((id) => !UNTAUGHT.has(id)).sort());
    expect(formOf(s.problem, st, "putBack", {})[0]).toMatchObject({ kind: "several" });
  });
  it("offers symbols the theory has", () => {
    const s = byName("subset is transitive");
    expect(symbolsFor(s.problem, "statement")).toEqual(expect.arrayContaining(["∀", "⊆", "∈"]));
    expect(symbolsFor(byName("contrapositive").problem, "term")).not.toContain("∪");
  });
  it("fills in a given only when just one has the right shape", () => {
    const s = byName("px-swap");
    const st = stepAt(reportOf(s.problem, s.solution), [0])!.state;
    expect(openDraft(s.problem, st, "apart").args).toEqual({ given: "h" });
    expect(openDraft(s.problem, st, "exact").args).toEqual({});
  });
});

describe("progress and outline", () => {
  it("counts closed branches", () => {
    const s = byName("depth is at most size");
    const w = submit(s.problem, { ...startWork(null), draft: { move: "induction", args: { on: "t" } } })!.work;
    expect(progressText(reportOf(s.problem, w.tree))).toBe("0 of 7 cases done · 1 step");
    const r = reportOf(s.problem, s.solution);
    expect(progressOf(r)).toMatchObject({ cases: 7, done: 7, open: 0 });
    const o = outline(s.problem, r.root, s.solution);
    expect(o.cases.map((c) => c.name)).toContain("case `succ t1`");
    expect(o.cases.every((c) => c.done)).toBe(true);
  });
});

describe("the outline of a broken proof", () => {
  it("still shows every step, also below one that no longer works", () => {
    const rows = (b: ReturnType<typeof outline>): number => b.rows.length + b.cases.reduce((n, c) => n + rows(c.block), 0);
    for (const { s } of setups) {
      const broken: PNode = { ...s.solution, args: { zzz: "1" }, move: "exact" };
      const r = reportOf(s.problem, broken);
      expect(rows(outline(s.problem, r.root, broken))).toBeGreaterThanOrEqual(countMoves(broken));
      expect(progressOf(r, broken).moves).toBe(s.size);
    }
  });
});

describe("hints and the professor", () => {
  const written = (n: PNode): string[] => Object.values(n.args).flatMap((x) => [x].flat()).filter((x): x is string => typeof x === "string" && x.length > 12);
  it("three hints at every place of every sample: the third names the move, none says what to fill in", () => {
    for (const { s } of setups) {
      const moves = solutionMoves(s);
      for (let k = 0; k < s.size; k++) {
        const tree = firstMoves(s.solution, k);
        const r = reportOf(s.problem, tree);
        const h = hintsAt(s, tree, r, placeOf(r, null));
        expect(h.every((x) => x.length > 10)).toBe(true);
        const next = moves[k]!.node;
        const title = next.move === SIMILAR ? "Just like an earlier case" : moveTitle(next.move, showing(s.problem, stepAt(reportOf(s.problem, s.solution), moves[k]!.path)!.state));
        if (pathKey(moves[k]!.path) === pathKey(r.open[0]!.path)) expect(h[2]).toContain(title);
        expect(h[0]).not.toContain(`"${title}"`);
        expect(h[1]).not.toContain(`"${title}"`);
        const here = JSON.stringify(r.steps.map((x) => x.say)) + JSON.stringify(stateText(s, r.open[0]!.state));
        for (const t of written(next)) if (!here.includes(t)) expect(h.join(" ")).not.toContain(t);
      }
    }
  });
  const stateText = (s: Setup, st: ReturnType<typeof reportOf>["root"]["state"]) => hintsAt(s, null, reportOf(s.problem, null), null).join() + JSON.stringify(st);

  it("an unfinished proof reaches the professor with its state and never with the stored solution", () => {
    for (const ex of samples)
      ex.stages.forEach((stage, i) => {
        const s = ok(setupOf(ex, i));
        const model = proofContext(ex, s, { stage: i, tree: s.solution, at: null, draft: null, check: null }).modelAnswer!;
        expect(model).toContain("Proof.");
        for (let k = s.size - blankCount(s.size, stage.blanks); k < s.size; k++) {
          const tree = firstMoves(s.solution, k);
          const c = proofContext(ex, s, { stage: i, tree, at: null, draft: null, check: null, shown: { steps: k, of: s.size } });
          expect(c.finished).toBe(false);
          expect(c.modelAnswer).toBeUndefined();
          const text = buildContext({ passage: { id: "x", section: "Handbook, page 3", text: "t" }, quote: "q", exercise: { ...c, modelAnswer: model }, earlier: [], question: "?" });
          expect(text).not.toContain("Model answer");
          expect(text).toContain("Wanted:");
          // No name that only a later step of the stored proof uses.
          const seen = JSON.stringify(toCore(tree)) + text;
          expect(seen).toContain("UNFINISHED");
          // The title of the next move is not given away.
          const { node: next, path } = solutionMoves(s)[k]!;
          const used = movesOf(tree).some((m) => m.node.move === next.move);
          const title = next.move === SIMILAR ? "Just like an earlier case" : moveTitle(next.move, showing(s.problem, stepAt(reportOf(s.problem, s.solution), path)!.state));
          if (!used) expect(c.state + c.verdict).not.toContain(`"${title}"`);
        }
      });
  });
  it("a long proof fits what the professor reads, with the place asked about first", () => {
    const ex = samples.find((e) => e.id === "px-long")!;
    const s = ok(setupOf(ex, 2));
    const tree = firstMoves(s.solution, s.size - 1);
    const c = proofContext(ex, s, { stage: 2, tree, at: null, draft: null, check: null, node: [2, 0] });
    expect(c.state.slice(0, 2600)).toContain("The student is asking about");
    expect(stepQuote(s, tree, [2, 0])).toContain("Case T-If › `t1 is a value` › step 1");
    const long = [2, 0, 0, 0, 0];
    expect(parseNodeKey(nodeBlockId("px-long", long, 2).split("@")[1]!)).toEqual({ stage: 2, path: long });
  });
  it("the rule for proofs goes along with proofs only", () => {
    const ask = (exercise?: ReturnType<typeof proofContext>) => buildProfessorInput({ passage: { id: "x", section: "s", text: "t" }, exercise, earlier: [], question: "?" })[0]!.content;
    const s = ok(setupOf(samples[0]!, 3));
    expect(ask(proofContext(samples[0]!, s, { stage: 3, tree: null, at: null, draft: null, check: null }))).toContain(PROOF_RULE);
    expect(ask({ state: "s", verdict: "v", finished: false })).not.toContain("10.");
    expect(ask()).not.toContain("10.");
  });
});
