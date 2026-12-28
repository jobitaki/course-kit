// How an exam asks the exercises on terms, steps and types: the same fields as
// the practice exercises, but only the answer is taken down. Every verdict is
// the core's own, through the same graders.
import { useId, useMemo, useRef } from "react";
import type { Classification } from "../core/derivation";
import { getVariant, type Property } from "../core/variants";
import type { ExamItemProps, ExamSupport } from "../course/plugin";
import { examStage, lastStageOpen } from "../course/pool";
import type { ExerciseOf } from "../course/types";
import { answerText } from "../app/examText";
import { Choices, SymbolBar } from "../app/components/exercises/parts";
import { NodeView, Picture } from "./components/DerivationExercise";
import { BREAK_PROMPT, BreakFields, ClassifyTerm, classifyLabel, RuleToggle, ShortField, StepAnswerFields, TermShown, TYPE_PROMPT, TypeField, TypeSubject } from "./components/fields";
import { printSolution, stageSolution, stageTree } from "./fading";
import { CLASS_LABEL, exerciseLang, gradeBreak, gradeClassify, gradeShort, gradeStep, gradeType, PROPERTY_LABEL, ruleComparison, shortAnswer, withStore, type StepState } from "./grade";
import { judgmentOps, langOps } from "./lang";
import { checkTree, fitsStage, nodeName, parseTree, premisesOf, printTree, setRule, setText, type EditNode } from "./tree";

declare module "../course/plugin" {
  interface ExamAnswers {
    derivation: { kind: "derivation"; tree: EditNode };
    step: { kind: "step"; said: "step" | "value" | "stuck" | ""; to: string; rule: string; storeTo: string };
    classify: { kind: "classify"; picks: (Classification | null)[] };
    type: { kind: "type"; said: "type" | "none" | ""; text: string };
    break: { kind: "break"; property: Property | ""; term: string };
    short: { kind: "short"; text: string };
  }
}

const CLASSES: readonly Classification[] = ["value", "steps", "stuck"];
const NOTHING = "(no answer)";

// ---- Build a derivation

function examTree(ex: ExerciseOf<"derivation">): EditNode | null {
  const stage = ex.stages[examStage(ex)];
  const sol = stage ? stageSolution(ex, stage) : null;
  return stage && sol ? stageTree(sol, stage.blanks) : null;
}

const treeTouched = (n: EditNode): boolean => (!n.given?.rule && !!n.rule) || (!n.given?.text && !!n.text.trim()) || n.premises.some(treeTouched);

function DerivationItem({ ex, answer, set, env }: ExamItemProps<"derivation">) {
  const j = useMemo(() => judgmentOps(ex.lang, ex.judgment), [ex]);
  const box = useRef<HTMLDivElement | null>(null);
  if (!j) return <p className="notice">This question is not available.</p>;
  const tree = answer.tree;
  return (
    <div className="derive" ref={box}>
      <SymbolBar symbols={j.symbols} help={j.asciiHelp} scope={box} />
      <NodeView
        ex={ex}
        env={env}
        j={j}
        stage={ex.stages.length - 1}
        tree={tree}
        path={[]}
        node={tree}
        bad={null}
        onText={(path, text) => set({ kind: "derivation", tree: setText(tree, path, text) })}
        onRule={(path, rule) => set({ kind: "derivation", tree: setRule(tree, path, rule, premisesOf(j, rule)) })}
      />
      <Picture tree={tree} j={j} level={3} />
    </div>
  );
}

export const derivationExam: ExamSupport<"derivation"> = {
  eligible: lastStageOpen,
  blank: (ex) => ({ kind: "derivation", tree: examTree(ex) ?? { rule: "", text: "", premises: [] } }),
  parse(_, d, blank) {
    const tree = parseTree(d.tree);
    return tree && fitsStage(tree, blank.tree) ? { kind: "derivation", tree } : blank;
  },
  answered: (a) => treeTouched(a.tree),
  grade(ex, a) {
    const j = judgmentOps(ex.lang, ex.judgment);
    if (!j) return { none: NOTHING };
    const given = printTree(a.tree);
    if (!treeTouched(a.tree)) return { none: given };
    const v = checkTree(a.tree, j);
    return v.ok ? { ok: true, message: "The checker accepts every line of your derivation.", given } : { ok: false, message: `The first problem is at ${nodeName(v.path)}: ${v.message}`, given };
  },
  model(ex) {
    const stage = ex.stages[examStage(ex)];
    const sol = stage ? stageSolution(ex, stage) : null;
    return sol ? printSolution(sol) : "";
  },
  prompt: (ex) => ex.prompt,
  subject: (ex) => ex.stages[ex.stages.length - 1]?.term ?? "",
  View: DerivationItem,
};

// ---- Step a term

/** The start of a step question as the core sees it. */
function stepStart(ex: ExerciseOf<"step">): { ops: ReturnType<typeof langOps>; state: StepState } | null {
  const ops = langOps(ex.lang);
  const t = ops.parse(ex.term);
  if (!t.ok) return null;
  const s = ex.store !== undefined ? ops.parseStore(ex.store) : null;
  return { ops, state: { term: t.value, ...(ops.hasStore ? { store: s?.ok ? s.value : [] } : {}) } };
}

function StepItem({ ex, answer, set }: ExamItemProps<"step">) {
  const ops = langOps(ex.lang);
  const uid = useId();
  const box = useRef<HTMLDivElement | null>(null);
  return (
    <div className="step-form" ref={box}>
      <p className="step-now">
        The term: <TermShown term={ex.term} store={ex.store} />
      </p>
      <Choices<"step" | "value" | "stuck">
        label="What happens to it next?"
        value={answer.said || null}
        onPick={(said) => set({ ...answer, said })}
        options={[
          { value: "step", text: "It takes a step" },
          { value: "value", text: "It is a value" },
          { value: "stuck", text: "It is stuck" },
        ]}
      />
      {answer.said === "step" && (
        <StepAnswerFields uid={uid} ops={ops} to={answer.to} storeTo={answer.storeTo} rule={answer.rule} onChange={(patch) => set({ ...answer, ...patch })} current={ex.term} ruleLabel="The rule at the bottom of the step's derivation" scope={box} />
      )}
    </div>
  );
}

export const stepExam: ExamSupport<"step"> = {
  // The choices of a multiple-choice step would give feedback.
  eligible: (ex) => ex.mode === "free",
  blank: () => ({ kind: "step", said: "", to: "", rule: "", storeTo: "" }),
  parse: (_, d) => ({ kind: "step", said: d.said === "step" || d.said === "value" || d.said === "stuck" ? d.said : "", to: answerText(d.to), rule: answerText(d.rule, 60), storeTo: answerText(d.storeTo) }),
  answered: (a) => a.said !== "",
  grade(ex, a) {
    const start = stepStart(ex);
    if (!start || a.said === "") return { none: NOTHING };
    const { ops, state } = start;
    const given = a.said === "value" ? "It is a value." : a.said === "stuck" ? "It is stuck." : `It steps to ${a.to.trim() || "(no term)"}${ops.hasStore ? ` | ${a.storeTo.trim() || "(the store as it was)"}` : ""}   by ${a.rule || "(no rule)"}`;
    const g = gradeStep(ops, state, a.said === "step" ? { kind: "step", to: a.to, rule: a.rule, ...(ops.hasStore && a.storeTo.trim() ? { storeTo: a.storeTo } : {}) } : { kind: a.said });
    return { ok: g.ok, message: g.message, given };
  },
  model(ex) {
    const start = stepStart(ex);
    if (!start) return "";
    const { ops, state } = start;
    const d = ops.step(state.term, state.store);
    // With a store the step is between machine states: `t | μ ⟶ t′ | μ′`.
    const side = (t: unknown, store: unknown) => (ops.hasStore ? `${ops.print(t)} | ${ops.printStore(store)}` : ops.print(t));
    if (d) return `It takes a step: ${side(state.term, state.store)} ⟶ ${side(d.to, d.store)}   by ${d.rule}`;
    return ops.classify(state.term, state.store) === "value" ? "It is a value." : "It is stuck.";
  },
  prompt: () => "What happens to this term next? If it takes a step, give the term it steps to and the rule at the bottom of that step's derivation. Give the next step only.",
  subject: (ex) => withStore(ex.term, ex.store),
  View: StepItem,
};

// ---- Classify

function ClassifyItem({ ex, answer, set }: ExamItemProps<"classify">) {
  return (
    <ol className="classify-list">
      {ex.items.map((it, i) => (
        <li key={i} className="classify-item" data-item={i}>
          <ClassifyTerm item={it} />
          <Choices
            label={classifyLabel(i, it)}
            value={answer.picks[i] ?? null}
            onPick={(pick) => set({ kind: "classify", picks: answer.picks.map((p, k) => (k === i ? pick : p)) })}
            options={CLASSES.map((c) => ({ value: c, text: CLASS_LABEL[c] }))}
          />
        </li>
      ))}
    </ol>
  );
}

export const classifyExam: ExamSupport<"classify"> = {
  blank: (ex) => ({ kind: "classify", picks: ex.items.map(() => null) }),
  parse: (ex, d, blank) => (Array.isArray(d.picks) && d.picks.length === ex.items.length ? { kind: "classify", picks: d.picks.map((p) => (CLASSES.includes(p as Classification) ? (p as Classification) : null)) } : blank),
  answered: (a) => a.picks.every((p) => p !== null),
  grade(ex, a) {
    const ops = langOps(ex.lang);
    const rows = ex.items.map((it, i) => {
      const pick = a.picks[i] ?? null;
      return { it, pick, g: pick ? gradeClassify(ops, it, pick) : null };
    });
    const given = rows.map((r) => `${withStore(r.it.term, r.it.store)}: ${r.pick ? CLASS_LABEL[r.pick] : NOTHING}`).join("\n");
    const wrong = rows.filter((r) => !r.g?.ok);
    if (wrong.length === 0) return { ok: true, message: "Every term is classified rightly.", given };
    return { ok: false, message: wrong.map((r) => `\`${withStore(r.it.term, r.it.store)}\`: ${r.g ? r.g.message : "no answer."}`).join("\n"), given };
  },
  model(ex) {
    const ops = langOps(ex.lang);
    return ex.items.map((it) => `${withStore(it.term, it.store)}: ${CLASS_LABEL[gradeClassify(ops, it, "value").actual]}`).join("\n");
  },
  prompt: () => "For each term, say which it is: a value, a term that can take a step, or a stuck term.",
  View: ClassifyItem,
};

// ---- Type it

function TypeItem({ ex, answer, set }: ExamItemProps<"type">) {
  const ops = langOps(ex.lang);
  const uid = useId();
  const box = useRef<HTMLDivElement | null>(null);
  return (
    <div className="step-form" ref={box}>
      <TypeSubject ex={ex} />
      <TypeField uid={uid} ops={ops} value={answer.text} disabled={answer.said === "none"} onChange={(text) => set({ kind: "type", text, said: text.trim() ? "type" : "" })} scope={box} />
      <div className="choices">
        <button type="button" className="btn choice" aria-pressed={answer.said === "none"} onClick={() => set({ ...answer, said: answer.said === "none" ? (answer.text.trim() ? "type" : "") : "none" })}>
          It has no type
        </button>
      </div>
    </div>
  );
}

export const typeExam: ExamSupport<"type"> = {
  blank: () => ({ kind: "type", said: "", text: "" }),
  parse: (_, d) => ({ kind: "type", said: d.said === "type" || d.said === "none" ? d.said : "", text: answerText(d.text) }),
  answered: (a) => a.said === "none" || (a.said === "type" && !!a.text.trim()),
  grade(ex, a) {
    if (a.said === "") return { none: NOTHING };
    const g = gradeType(langOps(ex.lang), ex, a.said === "none" ? { kind: "none" } : { kind: "type", text: a.text });
    return { ok: g.ok, message: g.message, given: a.said === "none" ? "It has no type." : a.text.trim() || NOTHING };
  },
  model(ex) {
    const ops = langOps(ex.lang);
    const t = ops.parse(ex.term);
    const real = t.ok && ops.typeOf ? ops.typeOf(t.value, ex.ctx) : null;
    return !real ? "" : real.ok ? `${ex.ctx ? `${ex.ctx} ⊢ ` : ""}${ex.term} : ${real.type}` : `It has no type. ${real.message ?? ""}`.trim();
  },
  prompt: (ex) => ex.prompt ?? TYPE_PROMPT,
  subject: (ex) => `${ex.ctx ? `${ex.ctx} ⊢ ` : ""}${ex.term}`,
  View: TypeItem,
};

// ---- Break the rule

function BreakItem({ ex, answer, set, env }: ExamItemProps<"break">) {
  const cmp = useMemo(() => ruleComparison(ex.variant), [ex.variant]);
  const ops = exerciseLang(ex);
  const uid = useId();
  const box = useRef<HTMLDivElement | null>(null);
  if (!cmp || !ops) return <p className="notice">This question is not available.</p>;
  return (
    <div className="step-form" ref={box}>
      {/* The switch stays; the line that runs a term under either rule does not, because an exam says nothing before it is handed in. */}
      <RuleToggle cmp={cmp} uid={uid} explore={false} announce={env.announce} />
      <BreakFields uid={uid} ops={ops} property={answer.property} term={answer.term} onProperty={(property) => set({ ...answer, property })} onTerm={(term) => set({ ...answer, term })} scope={box} />
    </div>
  );
}

export const breakExam: ExamSupport<"break"> = {
  blank: () => ({ kind: "break", property: "", term: "" }),
  parse: (_, d) => ({ kind: "break", property: d.property === "progress" || d.property === "preservation" ? d.property : "", term: answerText(d.term) }),
  answered: (a) => !!a.term.trim(),
  grade(ex, a) {
    const given = `${a.property ? PROPERTY_LABEL[a.property] : "(no property chosen)"}, shown by: ${a.term.trim() || "(no term)"}`;
    if (!a.property && !a.term.trim()) return { none: NOTHING };
    const g = gradeBreak(ex.variant, a.property || null, a.term);
    return { ok: g.ok, message: g.message, given };
  },
  model(ex) {
    const v = getVariant(ex.variant);
    return v ? `${v.breaks.map((p) => PROPERTY_LABEL[p]).join(" and ")} can fail. One term that shows it: ${v.counterexample}` : "";
  },
  prompt: (ex) => ex.prompt ?? BREAK_PROMPT,
  View: BreakItem,
};

// ---- Short answer

function ShortItem({ ex, answer, set }: ExamItemProps<"short">) {
  const ops = exerciseLang(ex);
  const uid = useId();
  const box = useRef<HTMLDivElement | null>(null);
  return (
    <div className="step-form" ref={box}>
      <ShortField uid={uid} ex={ex} ops={ops} value={answer.text} onChange={(text) => set({ kind: "short", text })} scope={box} />
    </div>
  );
}

export const shortExam: ExamSupport<"short"> = {
  blank: () => ({ kind: "short", text: "" }),
  parse: (_, d) => ({ kind: "short", text: answerText(d.text) }),
  answered: (a) => !!a.text.trim(),
  grade(ex, a) {
    if (!a.text.trim()) return { none: NOTHING };
    const g = gradeShort(ex.check, a.text);
    return { ok: g.ok, message: g.message, given: a.text.trim() };
  },
  model: (ex) => shortAnswer(ex.check),
  prompt: (ex) => ex.prompt,
  View: ShortItem,
};
