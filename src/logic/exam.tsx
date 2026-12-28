// How an exam asks for a proof, and for a statement to be judged: the same
// fields as in practice, but only the answer is taken down.
import { useMemo, useRef, useState } from "react";
import { proofText } from "../core/logic";
import { listed } from "../core/logic/print";
import { changedStatement } from "../course/moved";
import type { AnswerOf, ExamItemProps, ExamSupport } from "../course/plugin";
import { examStage, lastStageOpen } from "../course/pool";
import type { ExerciseOf } from "../course/types";
import { CounterFields, COUNTER_PROMPT } from "./components/CounterExercise";
import { ClaimView, ProofBuilder } from "./components/ProofBuilder";
import { COULD_IT_BE_TRUE, counterModel, counterSetup, counterText, FRESH_COUNTER, gradeCounter, parseCounter } from "./counter";
import { reportOf, setupFor, setupOf, stageStart, type Setup } from "./setup";
import { fitsStart, movesOf, parseTree, type PNode } from "./tree";
import { placeName, show } from "./words";
import { startWork, stepCheck, submit, type ProofWork } from "./work";

declare module "../course/plugin" {
  interface ExamAnswers {
    proof: { kind: "proof"; tree: PNode | null };
    counterexample: { kind: "counterexample"; said: boolean | null; values: Record<string, string> };
  }
}

const NOTHING = "(no answer)";

// ---- Build a proof

/** The proof an exam question starts from: the first moves of the last stage, when that stage gives any. */
export function examProof(ex: ExerciseOf<"proof">): { setup: Setup; start: PNode | null } | null {
  const stage = ex.stages[examStage(ex)];
  const setup = stage ? setupOf(ex, examStage(ex)) : "";
  return stage && typeof setup !== "string" ? { setup, start: stageStart(setup, stage.blanks, stage.open) } : null;
}

/**
 * A saved answer as the question reads now. A proof given before the question's statement was changed gets the step in front that
 * makes it a proof of the new one, or the example of the new one where that is all that changed, so it is worth what it was worth. Everything else is as it was saved.
 */
function proofNow(ex: ExerciseOf<"proof">, text: string, savedAt: number): string {
  const changed = changedStatement(ex.id, examStage(ex));
  if (!text || !(changed?.before || changed?.terms) || savedAt >= changed.at) return text;
  try {
    const d = JSON.parse(text) as { kind?: unknown; tree?: unknown } | null;
    if (d?.kind !== "proof" || !d.tree) return text;
    const plain = (x: string) => x.replace(/\s+/g, "");
    const terms = new Map(Object.entries(changed.terms ?? {}).map(([from, to]) => [plain(from), to]));
    const tree: unknown = terms.size ? JSON.parse(JSON.stringify(d.tree), (_, x: unknown) => (typeof x === "string" ? (terms.get(plain(x)) ?? x) : x)) : d.tree;
    return JSON.stringify({ ...d, tree: changed.before ? { ...changed.before, sub: [tree] } : tree });
  } catch {
    return text;
  }
}

const TO_DO: Record<string, string> = { proves: "Prove", shows: "Show", closes: "Close", builds: "Build" };
/** The prompt of a family of stages, for the one question that an exam makes of it: no word about stages, nor that a result which is given comes from "the last exercise", which in an exam is another one. The words of a pipeline that are called `stage` are code and stay. */
export function forOneQuestion(prompt: string): string {
  return prompt
    .replace(/ ?On the first stage [^.]*\./g, "")
    .replace(/On the last stage you can/g, "You can")
    .replace(/Each stage (proves|shows|closes|builds)/g, (_, verb: string) => TO_DO[verb]!)
    .replace(/every stage proves it/g, "you prove it here")
    .replace(/\bThe result of the last (exercise|lesson)/g, "An earlier result")
    .replace(/\bthe result of the last (exercise|lesson)/g, "an earlier result")
    .replace(/,? (of|from) the last (exercise|lesson)\b/g, "")
    .replace(/, the last exercise,/g, ",")
    .trim();
}

/**
 * A proof in an exam. A step goes into the proof whether it works or not, and
 * nothing says which: a step from which nothing follows simply leaves no next
 * place. Only the proof is saved; the way back and a step half filled in last
 * as long as the page is open. The page does show what is left after a step,
 * so that a step that works can be told by that; it says so.
 */
function ProofItem({ ex, answer, set, env }: ExamItemProps<"proof">) {
  const setup = setupFor(ex, examStage(ex), answer.tree);
  const [rest, setRest] = useState<Omit<ProofWork, "tree">>(() => startWork(null));
  const [checked, setChecked] = useState<unknown>(undefined);
  const box = useRef<HTMLDivElement | null>(null);
  const report = useMemo(() => (typeof setup === "string" ? null : reportOf(setup.problem, answer.tree)), [setup, answer.tree]);
  if (typeof setup === "string" || !report) return <p className="notice">This question is not available.</p>;
  const work: ProofWork = { ...rest, tree: answer.tree };
  const write = (next: ProofWork) => {
    const { tree, ...others } = next;
    setRest(others);
    if (tree !== answer.tree) set({ kind: "proof", tree });
  };
  const check = stepCheck(setup.problem, work, report, checked);
  return (
    <div className="derive proof" ref={box}>
      <ClaimView setup={setup} />
      <p className="symbol-help" data-exam-proof="">
        After each step the page shows what is left to show. It does not mark the proof: a step from which nothing follows stays where you put it, and you can
        change it until you hand in.
      </p>
      <ProofBuilder
        exam
        setup={setup}
        work={work}
        report={report}
        onWork={write}
        onSubmit={() => {
          const s = submit(setup.problem, work, { anyway: true });
          if (!s) return null;
          setChecked(s.checked);
          write(s.work);
          return s;
        }}
        // Only "something is blank" or "this cannot be read" may be said here.
        check={check?.about === "current" && check.verdict.pending ? check : null}
        announce={env.announce}
        scope={box}
        whenProved={
          <p className="place-done" data-proof-done="" tabIndex={-1}>
            No place is open any more. The proof is marked when you hand in.
          </p>
        }
      />
    </div>
  );
}

const readySetup = (ex: ExerciseOf<"proof">): Setup | null => {
  const s = setupOf(ex, examStage(ex));
  return typeof s === "string" ? null : s;
};

export const proofExam: ExamSupport<"proof"> = {
  eligible: lastStageOpen,
  blank: (ex) => ({ kind: "proof", tree: examProof(ex)?.start ?? null }),
  parse(_, d, blank) {
    const tree = parseTree(d.tree);
    return tree !== undefined && fitsStart(tree, blank.tree) ? { kind: "proof", tree } : blank;
  },
  now: proofNow,
  answered: (a) => movesOf(a.tree).some((m) => !m.node.given),
  grade(ex, a) {
    const p = examProof(ex);
    if (!p || !movesOf(a.tree).some((m) => !m.node.given)) return { none: NOTHING };
    const setup = setupFor(ex, examStage(ex), a.tree);
    const problem = typeof setup === "string" ? p.setup.problem : setup.problem;
    const r = reportOf(problem, a.tree);
    const given = proofText(problem, r);
    if (r.status === "proved") return { ok: true, message: "The checker accepts every step of your proof.", given };
    const where = placeName(problem, r, r.problem!.path);
    return { ok: false, message: r.status === "wrong" ? `The first problem is at ${where}: ${r.problem!.message}` : `The proof is not finished. The first place still open is ${where}.`, given };
  },
  model(ex) {
    const p = examProof(ex);
    return p ? proofText(p.setup.problem, reportOf(p.setup.problem, p.setup.solution)) : "";
  },
  inWords: true,
  // The prompt speaks of the family's own statement. An exam asks for the last stage, which may have another one.
  prompt: (ex) => (ex.stages.at(-1)?.claim ? "Prove this statement." : forOneQuestion(ex.prompt)),
  subject(ex) {
    const s = readySetup(ex);
    return s ? show(s.problem, s.problem.state.goal) : "";
  },
  // The subject alone would read as if nothing were known.
  givens: (ex) => {
    const s = readySetup(ex);
    return s ? s.problem.state.givens.map((g) => show(s.problem, g.statement)) : [];
  },
  View: ProofItem,
};

// ---- True or false

/** The letters and variables of a case that the student has not said anything about. */
function unsaid(ex: ExerciseOf<"counterexample">, a: { values: Readonly<Record<string, string>> }): string[] {
  const s = counterSetup(ex);
  return typeof s === "string" ? [] : s.asks.map((x) => x.name).filter((x) => !a.values[x]?.trim());
}
/** What the result says about a case. The page of the exercise says what to do next; here it is over. */
function counterResult(ex: ExerciseOf<"counterexample">, a: AnswerOf<"counterexample">): { ok: boolean; message: string } {
  const g = gradeCounter(ex, a);
  if (g.ok) return { ok: true, message: g.message };
  if (a.said) return { ok: false, message: "The statement is false." };
  const blank = unsaid(ex, a);
  const what = blank.length ? `You did not say what ${listed(blank.map((x) => `\`${x}\``))} ${blank.length === 1 ? "is" : "are"}.` : g.message.replace(COULD_IT_BE_TRUE, "");
  return { ok: false, message: ex.truth ? `The statement is true. ${what}` : what };
}

function CounterItem({ ex, answer, set }: ExamItemProps<"counterexample">) {
  const setup = counterSetup(ex);
  const box = useRef<HTMLDivElement | null>(null);
  if (typeof setup === "string") return <p className="notice">This question is not available.</p>;
  return (
    <div className="step-form" ref={box}>
      <CounterFields setup={setup} answer={answer} onChange={(a) => set({ kind: "counterexample", ...a })} scope={box} />
    </div>
  );
}

export const counterExam: ExamSupport<"counterexample"> = {
  blank: () => ({ kind: "counterexample", ...FRESH_COUNTER }),
  parse: (ex, d) => ({ kind: "counterexample", ...(parseCounter(ex, d) ?? FRESH_COUNTER) }),
  // A case is an answer once it says what every letter and variable is; `ex` says which there are.
  answered: (a, ex) => a.said === true || (a.said === false && (ex ? unsaid(ex, a).length === 0 : Object.values(a.values).some((x) => !!x.trim()))),
  grade: (ex, a) => (a.said === null ? { none: NOTHING } : { ...counterResult(ex, a), given: counterText(ex, a) }),
  model: counterModel,
  inWords: true,
  prompt: (ex) => ex.prompt ?? COUNTER_PROMPT,
  subject: (ex) => ex.statement,
  View: CounterItem,
};
