// Step a term: at each point the student says what happens next (a step, and
// then which term and which rule; or that the term is a value; or that it is
// stuck) and the core checks the claim. What a check does to the run is in
// exercises/runs.ts; this file shows it.
import { useId, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import type { Exercise } from "../../course/types";
import { draftKeys } from "../../app/drafts";
import { stepContext } from "../context";
import { stepChoices } from "../grade";
import { langOps } from "../lang";
import { checkStep, FRESH_STEP, parseStepWork, replay, stepCheckView, stepWords, type StepKind, type StepWork } from "../runs";
import { Prose } from "../../app/components/Prose";
import { StepAnswerFields, TermShown } from "./fields";
import { Choices, HintButton, HintList, spoken, useAskSource, VerdictLine } from "../../app/components/exercises/parts";
import { useWork, type ExerciseEnv } from "../../app/components/exercises/useWork";

type StepEx = Extract<Exercise, { kind: "step" }>;

export function StepExercise({ ex, env }: { ex: StepEx; env: ExerciseEnv }) {
  const ops = langOps(ex.lang);
  const uid = useId();
  const w = useWork<StepWork>(env, ex.id, draftKeys.work(env.sectionId, ex.id), FRESH_STEP, parseStepWork);
  const work = w.work;
  const words = useMemo(() => stepWords(env.taught), [env.taught]);
  const prompt = ex.prompt ?? words.prompt;
  const { state, lines, kept } = useMemo(() => replay(ops, ex, work.steps), [ops, ex, work.steps]);
  const end = kept === work.steps.length ? work.end : undefined;
  // The verdict is worked out from the answer that was checked, so it cannot outlive that answer.
  const view = useMemo(() => stepCheckView(ops, ex, work, w.checked), [ops, ex, work, w.checked]);
  const box = useRef<HTMLDivElement | null>(null);
  const verdictBox = useRef<HTMLParagraphElement | null>(null);
  const choices = useMemo(() => (state && ex.mode === "choice" ? stepChoices(ops, state) : []), [ops, state, ex.mode]);
  const current = state ? ops.print(state.term) : ex.term;
  const store = state && ops.hasStore && state.store !== undefined ? ops.printStore(state.store) : null;
  const optionText = (k: StepKind) => words.options.find((o) => o.value === k)?.text ?? (k === "stuck" ? "It is stuck" : "It is a value");
  const typed = work.kind === "step" ? `It steps to ${work.to.trim() || "(no term yet)"} by ${work.rule || "(no rule chosen)"}` : work.kind ? `${optionText(work.kind)}.` : "";

  useAskSource(env.ask, ex.id, () => ({
    quote: `${ex.title}. ${prompt} Start term: ${ex.term}`,
    exercise: stepContext(ex, ops, { lines: lines.map((l) => `${l.from} ⟶ ${l.to}   by ${l.rule}`), current, typed, check: view && view.about === "current" ? view : null, end }),
  }));

  if (!state) return <p className="notice">This exercise is not available.</p>;

  const firstChoice = () => box.current?.querySelector<HTMLElement>(".step-form .choice");
  const check = () => {
    const c = checkStep(ops, ex, work);
    if (!c) return;
    flushSync(() => w.judge(c.checked, c.outcome, { work: c.work }));
    env.announce(spoken(c.graded));
    // The focus never stays on something that has just gone away.
    if (!c.graded.ok) verdictBox.current?.focus({ preventScroll: true });
    else if (c.graded.end) box.current?.querySelector<HTMLElement>(".step-end")?.focus({ preventScroll: true });
    else firstChoice()?.focus({ preventScroll: true });
  };
  const set = (patch: Partial<StepWork>) => w.set({ ...work, ...patch });

  return (
    <div className="exercise-body" ref={box}>
      <p className="exercise-prompt" data-select>
        <Prose text={prompt} />
      </p>
      <p className="step-start" data-select>
        Start: <TermShown term={ex.term} store={ex.store} />
      </p>
      {lines.length > 0 && (
        <ol className="run" aria-label="Steps so far" data-select>
          {lines.map((l, i) => (
            <li key={i}>
              <code className="code-long">{l.from}</code> <span aria-label="steps to">⟶</span> <code className="code-long">{l.to}</code> <span className="rule-name">{l.rule}</span>
            </li>
          ))}
        </ol>
      )}
      {end ? (
        <p className="step-end" data-select tabIndex={-1}>
          <code className="code-long">{current}</code> is {end === "value" ? "a value: the run is finished." : "stuck: it is not a value and no rule applies."}
        </p>
      ) : (
        <form
          className="step-form"
          onSubmit={(e) => {
            e.preventDefault();
            check();
          }}
        >
          <p className="step-now" data-select>
            The term now: <TermShown term={current} store={store} />
          </p>
          <p className="field-label" id={`${uid}-kind`}>
            What happens to it next?
          </p>
          <Choices<StepKind> label="What happens to it next?" value={work.kind || null} onPick={(kind) => set({ kind })} options={words.options} />
          {work.kind === "step" && (
            <StepAnswerFields
              uid={uid}
              ops={ops}
              to={work.to}
              storeTo={work.storeTo}
              rule={work.rule}
              onChange={set}
              current={current}
              choices={ex.mode === "choice" ? choices : undefined}
              storePlaceholder={store ?? ""}
              ruleLabel={words.ruleLabel}
              scope={box}
            />
          )}
          <div className="exercise-actions">
            <button type="submit" className="btn btn-primary" disabled={!work.kind}>
              Check
            </button>
            <HintButton shown={w.run.hints} onMore={() => w.hint()} />
          </div>
        </form>
      )}
      <VerdictLine verdict={view?.verdict ?? null} stale={view?.stale} boxRef={verdictBox} />
      {(end || work.steps.length > 0) && (
        <div className="exercise-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              flushSync(() => w.reset());
              env.announce("The exercise is back at its start term.");
              firstChoice()?.focus({ preventScroll: true });
            }}
          >
            Start again
          </button>
        </div>
      )}
      {!end && <HintList hints={ex.hints} shown={w.run.hints} announce={env.announce} />}
    </div>
  );
}
