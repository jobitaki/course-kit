// True or false: say whether a statement is true, and break a false one.
import { useId, useMemo, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import { openProblem, showStatement } from "../../core/logic";
import { lessonOf } from "../../course/lookup";
import { draftKeys } from "../../app/drafts";
import { outcomeOf } from "../../app/exercises/verdict";
import { counterContext } from "../context";
import { counterModel, counterSetup, forEveryWorld, FRESH_COUNTER, gradeCounter, numbersUpTo, parseCounter, worldPicture, type CounterAnswer, type CounterEx, type CounterSetup } from "../counter";
import { symbolsFor } from "../form";
import { lastCheck, stillRight } from "../../app/exercises/session";
import { GraphPicture } from "../../app/components/GraphPicture";
import { Prose } from "../../app/components/Prose";
import { ProofTools } from "./ProofTools";
import { Choices, HintButton, HintList, spoken, SymbolBar, TermInput, useAskSource, VerdictLine } from "../../app/components/exercises/parts";
import { useWork, type ExerciseEnv } from "../../app/components/exercises/useWork";
import { useStable } from "./useStable";

export const COUNTER_PROMPT = "Is this statement true? If it is false, give a case that shows it.";

function symbolsOf(s: CounterSetup): string[] {
  const o = openProblem({ theory: s.theory, goal: showStatement(s.theory, forEveryWorld(s)) });
  // A set of things of the world is put together from their names.
  const things = s.asks.flatMap((a) => s.world?.elements[s.theory.sorts.get(a.sort)?.setsOf ?? ""] ?? []);
  return o.ok ? [...new Set([...things, ...symbolsFor(o.problem, "term")])] : [];
}

/** The statement and the answer to it. Also used by an exam. */
export function CounterFields({ setup, answer, onChange, scope }: { setup: CounterSetup; answer: CounterAnswer; onChange: (a: CounterAnswer) => void; scope: RefObject<HTMLElement | null> }) {
  const uid = useId();
  const world = setup.world?.elements;
  const typed = setup.asks.some((a) => !a.letter && !world?.[a.sort]);
  const symbols = useMemo(() => (typed ? symbolsOf(setup) : []), [typed, setup]);
  const picture = useMemo(() => worldPicture(setup, answer.values), [setup, answer.values]);
  const most = useMemo(() => (answer.said === false && setup.asks.some((a) => a.sort === "Nat") ? numbersUpTo(setup) : 0), [answer.said, setup]);
  const put = (name: string, value: string) => onChange({ ...answer, values: { ...answer.values, [name]: value } });
  return (
    <>
      <div className="claim" data-select>
        <h4 className="pstate-title">The statement</h4>
        <p className="claim-goal">
          <code className="code-long">{setup.shown}</code>
        </p>
        {setup.english && (
          <p className="claim-english">
            <Prose text={setup.english} />
          </p>
        )}
        {setup.about && (
          <p>
            <strong>In this small world:</strong> <Prose text={setup.about} />
          </p>
        )}
        {picture && !picture.building && <GraphPicture nodes={picture.nodes} edges={picture.edges} label="The same small world as a picture." />}
      </div>
      <Choices
        label="Is the statement true?"
        value={answer.said === null ? null : answer.said ? "true" : "false"}
        onPick={(v) => onChange({ ...answer, said: v === "true" })}
        options={[
          { value: "true", text: "It is true" },
          { value: "false", text: "It is false" },
        ]}
      />
      {answer.said === false && (
        <div className="move-fields" data-counter="">
          <p className="field-label">Now give a case in which it is false:</p>
          {setup.asks.map((a) => {
            const things = world?.[a.sort];
            return (
              <div className="move-field" key={a.name} data-box={a.name}>
                {a.letter || things ? (
                  <div className="counter-row">
                    <span className="field-label">
                      <code>{a.name}</code> is
                    </span>
                    <Choices label={`${a.name} is`} value={answer.values[a.name] ?? null} onPick={(v) => put(a.name, v)} options={(things ?? ["true", "false"]).map((t) => ({ value: t, text: t }))} />
                  </div>
                ) : (
                  <>
                    <label className="field-label" htmlFor={`${uid}-${a.name}`}>
                      <code>{a.name}</code> is this {a.one}
                    </label>
                    <TermInput id={`${uid}-${a.name}`} value={answer.values[a.name] ?? ""} onChange={(t) => put(a.name, t)} {...(a.sort === "Nat" ? { describedBy: `${uid}-${a.name}-range` } : {})} />
                    {a.sort === "Nat" && (
                      <p className="symbol-help" id={`${uid}-${a.name}-range`} data-range={most}>
                        A whole number from 0 to {most}.
                      </p>
                    )}
                  </>
                )}
              </div>
            );
          })}
          {picture?.building && (
            <figure className="graph" data-building="">
              <figcaption>Your graph so far, with the arrows you have set to true:</figcaption>
              <GraphPicture nodes={picture.nodes} edges={picture.edges} fixed label={`Your graph so far: ${picture.edges.map(([a, b]) => (a === b ? `a loop on ${a}` : `an arrow from ${a} to ${b}`)).join(", ") || "no arrows"}.`} />
            </figure>
          )}
          {symbols.length > 0 && <SymbolBar symbols={symbols} scope={scope} />}
        </div>
      )}
    </>
  );
}

export function CounterExercise({ ex, env }: { ex: CounterEx; env: ExerciseEnv }) {
  const setup = counterSetup(ex);
  const read = (d: unknown) => parseCounter(ex, d);
  const w = useWork<CounterAnswer>(env, ex.id, draftKeys.work(env.sectionId, ex.id), FRESH_COUNTER, read);
  // What was put in for a false statement does not count when the student says that it is true.
  const answer: CounterAnswer = w.work.said === false ? w.work : { said: w.work.said, values: {} };
  const checked = useStable(w.checked);
  // Judging a case can take a moment for some statements, so it is done once for each check and never while typing.
  const verdict = useMemo(() => {
    const a = checked === undefined ? null : parseCounter(ex, checked);
    return a ? gradeCounter(ex, a) : null;
  }, [ex, checked]);
  const last = verdict ? lastCheck(checked, read, answer, () => verdict) : null;
  const box = useRef<HTMLFormElement | null>(null);
  const verdictBox = useRef<HTMLParagraphElement | null>(null);
  const prompt = ex.prompt ?? COUNTER_PROMPT;
  useAskSource(env.ask, ex.id, () =>
    typeof setup === "string"
      ? null
      : {
          quote: `${ex.title}. ${prompt} ${setup.shown}`,
          exercise: counterContext(ex, { prompt, statement: setup.shown, world: setup.about, said: answer.said, values: setup.asks.map((a) => [a.name, answer.values[a.name] ?? ""]), model: counterModel(ex) }, last),
        },
  );
  if (typeof setup === "string") return <p className="notice">This exercise is not available.</p>;
  const right = stillRight(last);
  return (
    <form
      className="exercise-body"
      ref={box}
      onSubmit={(e) => {
        e.preventDefault();
        const g = gradeCounter(ex, answer);
        flushSync(() => w.judge(answer, outcomeOf(g)));
        env.announce(spoken(g));
        verdictBox.current?.focus({ preventScroll: true });
      }}
    >
      <p className="exercise-prompt" data-select>
        <Prose text={prompt} />
      </p>
      <CounterFields setup={setup} answer={w.work} onChange={w.set} scope={box} />
      <div className="exercise-actions">
        <button type="submit" className="btn btn-primary" disabled={answer.said === null}>
          Check
        </button>
        {w.run.done && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              flushSync(() => w.reset());
              box.current?.querySelector<HTMLElement>(".choice")?.focus({ preventScroll: true });
            }}
          >
            Start again
          </button>
        )}
        <ProofTools place={{ theory: setup.theory, want: setup.statement, know: [], judge: true, lesson: lessonOf(ex.id) }} />
        {!right && <HintButton shown={w.run.hints} onMore={() => w.hint()} />}
      </div>
      <VerdictLine verdict={last?.verdict ?? null} stale={last?.stale} boxRef={verdictBox} />
      {!right && <HintList hints={ex.hints} shown={w.run.hints} announce={env.announce} />}
    </form>
  );
}
