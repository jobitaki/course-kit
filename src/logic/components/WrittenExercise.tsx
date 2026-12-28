// Prove a statement in your own words, then compare with a checked proof.
// The page never judges the text: the student ticks what it does and rates it.
import { underStrip } from "../../app/strip";
import { useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { answerDraft, clearAnswerDraft, oldAnswerKey, useAnswerDraft } from "../../app/answerDrafts";
import { draftKeys } from "../../app/drafts";
import { symbolsFor } from "../form";
import { type Setup } from "../setup";
import { show } from "../words";
import { ticksNow } from "../../course/moved";
import { checkedReport, FRESH_WRITTEN, MAX_WRITTEN_TEXT, modelParagraphs, notEnough, parseWritten, READ_IT, theoryLines, tidyTicks, writtenContext, writtenSetup, type WrittenEx, type WrittenWork } from "../written";
import { RATINGS, type Rating } from "../../app/progress";
import { RATING_LABEL, type QuestionMode } from "../../app/retrieval";
import { Prose } from "../../app/components/Prose";
import { OtherVersions } from "../../app/components/exercises/OtherVersions";
import { HintButton, HintList, SymbolBar, useAskSource } from "../../app/components/exercises/parts";
import { useWork, type ExerciseEnv } from "../../app/components/exercises/useWork";
import { ClaimView } from "./ProofBuilder";
import { EnglishProof } from "./ProofViews";

/** What the student is doing here that no other tab should change under their hands. */
interface Phase {
  /** They have been in the box: neither a saved proof nor "compared" from another tab takes it away. */
  writing: boolean;
  /** They look at their last rated proof although another one is begun. */
  back: boolean;
}
const FRESH: Phase = { writing: false, back: false };

export function WrittenExercise({ ex, env }: { ex: WrittenEx; env: ExerciseEnv }) {
  const setup = writtenSetup(ex);
  if (typeof setup === "string") return <p className="notice">This exercise is not available.</p>;
  return <Written ex={ex} env={env} setup={setup} />;
}

function Written({ ex, env, setup }: { ex: WrittenEx; env: ExerciseEnv; setup: Setup }) {
  const uid = useId();
  const p = setup.problem;
  const [phase, setPhase] = useState<Phase>(FRESH);
  const [message, setMessage] = useState("");
  // The text is a draft of its own, as with every answer in words; here is only whether it has been compared, and the ticks.
  const w = useWork<WrittenWork>(env, ex.id, draftKeys.work(env.sectionId, ex.id), FRESH_WRITTEN, (d) => parseWritten(ex, d));
  const [typed, setTyped] = useAnswerDraft(env.sectionId, ex.id);
  const saved = Object.hasOwn(env.saved.questions, ex.id) ? env.saved.questions[ex.id] : undefined;
  const begun = !!typed.trim();
  const mode: QuestionMode = saved && (phase.back || (!phase.writing && !begun)) ? "saved" : w.work.compared && !phase.writing && !notEnough(typed) ? "revealed" : "answering";
  const box = useRef<HTMLDivElement | null>(null);
  const symbols = useMemo(() => symbolsFor(p, "statement"), [p]);

  useAskSource(env.ask, ex.id, () => ({
    quote: `${ex.title}. ${ex.prompt} To prove: ${show(p, p.state.goal)}`,
    exercise: writtenContext(ex, setup, { mode, typed: answerDraft(env.sectionId, ex.id), ticks: w.work.ticks, ...(saved ? { saved } : {}) }),
  }));

  const focus = (selector: string) => box.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  const compare = () => {
    const why = notEnough(typed);
    setMessage(why);
    if (why) {
      env.announce(why);
      focus("textarea");
      return;
    }
    flushSync(() => {
      setPhase(FRESH);
      w.set({ ...w.work, compared: true });
    });
    env.announce("The checked proof is showing with yours.");
    focus("[data-checked-proof]");
  };
  const rate = (rating: Rating) => {
    const at = Date.now();
    const ticks = tidyTicks(ex, w.work.ticks);
    flushSync(() => {
      env.progress.answered(env.unitId, env.sectionId, ex.id, { answer: typed, rating, at, ticks }, "exercise");
      env.progress.attempted(env.unitId, env.sectionId, ex.id, { at, correct: rating === "had-it", hintsUsed: w.run.hints });
      clearAnswerDraft(env.sectionId, ex.id, typed);
      w.reset();
      setPhase(FRESH);
    });
    env.announce("Your proof and rating are noted.");
    focus("[data-rated]");
  };
  const write = () => {
    flushSync(() => setPhase({ writing: true, back: false }));
    focus("textarea");
  };
  const tick = (id: string, on: boolean) => w.set({ ...w.work, ticks: tidyTicks(ex, on ? [...w.work.ticks, id] : w.work.ticks.filter((x) => x !== id)) });

  const left = MAX_WRITTEN_TEXT - typed.length;
  const ticked = saved ? ticksNow(ex.id, saved.ticks ?? [], saved.at) : [];
  const read = env.ask.canSend && env.ask.send && (
    <div className="exercise-actions">
      <button type="button" className="btn" onClick={() => env.ask.send?.(ex.id, READ_IT)}>
        Ask the professor to read it
      </button>
    </div>
  );

  return (
    <div className="exercise-body written" ref={box} data-mode={mode}>
      <p className="exercise-prompt" data-select>
        <Prose text={ex.prompt} />
      </p>
      <ClaimView setup={setup} />
      <TheoryRules setup={setup} />
      {mode !== "saved" && !env.once && <OtherVersions base={draftKeys.answer(env.sectionId, ex.id)} before={oldAnswerKey(env.sectionId, ex.id) ?? undefined} announce={env.announce} />}

      {mode === "answering" && (
        <>
          <form
            className="question-form"
            onSubmit={(e) => {
              e.preventDefault();
              compare();
            }}
          >
            <label htmlFor={`${uid}-box`}>Your proof, in your own words</label>
            <SymbolBar symbols={symbols} scope={box} />
            <textarea
              id={`${uid}-box`}
              className="written-box"
              rows={10}
              data-term=""
              value={typed}
              maxLength={MAX_WRITTEN_TEXT}
              aria-describedby={`${uid}-hint`}
              onFocus={() => setPhase((x) => (x.writing ? x : { writing: true, back: false }))}
              onChange={(e) => {
                const next = e.target.value;
                // A symbol button types without minding the limit of the box. Nothing at the end is pushed out for it.
                if (next.length > MAX_WRITTEN_TEXT && next.length > typed.length) return;
                setPhase((x) => (x.writing ? x : { writing: true, back: false }));
                setMessage("");
                setTyped(next);
              }}
            />
            {message && (
              <p className="verdict verdict-pending" data-verdict="pending">
                {message}
              </p>
            )}
            <div className="ask-row">
              <span className="ask-hint" id={`${uid}-hint`}>
                {left <= 300 ? `${left} characters left.` : "What you write is kept. Nothing checks it: you compare it yourself."}
              </span>
              <span className="question-buttons">
                {saved && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      flushSync(() => setPhase({ writing: false, back: true }));
                      focus("[data-rated]");
                    }}
                  >
                    Back to my last proof
                  </button>
                )}
                <button type="submit" className="btn btn-primary">
                  Compare
                </button>
              </span>
            </div>
          </form>
          <HintList hints={ex.hints} shown={w.run.hints} announce={env.announce} />
          <div className="exercise-actions">
            <HintButton shown={w.run.hints} onMore={() => w.hint()} />
          </div>
        </>
      )}

      {mode === "revealed" && (
        <>
          <Compared mine={typed} setup={setup} model={modelParagraphs(ex)} />
          <fieldset className="rubric">
            <legend>Read your own text again. Tick what it does. My proof …</legend>
            {ex.rubric.map((r) => (
              <label key={r.id} className="rubric-item">
                <input type="checkbox" checked={w.work.ticks.includes(r.id)} data-tick={r.id} onChange={(e) => tick(r.id, e.target.checked)} />
                <span>
                  <Prose text={r.text} />
                </span>
              </label>
            ))}
          </fieldset>
          {read}
          <div className="rate" role="group" aria-label="How did your proof compare?">
            <span className="rate-label">How did your proof compare?</span>
            {RATINGS.map((r) => (
              <button type="button" key={r} className="btn" onClick={() => rate(r)}>
                {RATING_LABEL[r]}
              </button>
            ))}
          </div>
        </>
      )}

      {mode === "saved" && saved && (
        <>
          <Compared mine={saved.answer} setup={setup} model={modelParagraphs(ex)} />
          <div className="rubric" data-select>
            <p className="rubric-lead">
              You ticked {tidyTicks(ex, ticked).length} of {ex.rubric.length}. My proof …
            </p>
            <ul className="rubric-list">
              {ex.rubric.map((r) => {
                const on = ticked.includes(r.id);
                return (
                  <li key={r.id} data-ticked={on ? "" : undefined}>
                    <span className="rubric-mark" aria-hidden="true">
                      {on ? "✓" : "–"}
                    </span>
                    <span>
                      <span className="sr-only">{on ? "Ticked: " : "Not ticked: "}</span>
                      <Prose text={r.text} />
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
          {read}
          <div className="rate">
            <span className="rate-label" tabIndex={-1} data-rated="">
              You rated this: <strong>{RATING_LABEL[saved.rating]}</strong>
            </span>
            {!env.once && (
              <button type="button" className="btn" onClick={write}>
                {begun ? "Go on with the new one" : "Write it again"}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** What the words of the statement mean, folded: the student writes from the statement, and looks a rule up when it is needed. */
function TheoryRules({ setup }: { setup: Setup }) {
  const lines = useMemo(() => theoryLines(setup), [setup]);
  if (!lines.length) return null;
  return (
    <details className="claim-lemmas theory-rules" data-theory-rules="">
      <summary>Rules and definitions to look up ({lines.length})</summary>
      <ul data-select>
        {lines.map((l, i) => (
          <li key={i}>
            <strong>{l.name}</strong>:{" "}
            {l.premises.length > 0 && (
              <>
                if{" "}
                {l.premises.map((x, k) => (
                  <span key={k}>
                    {k > 0 && " and "}
                    <code className="code-long">{x}</code>
                  </span>
                ))}
                , then{" "}
              </>
            )}
            <code className="code-long">{l.says}</code>
            {l.summary && (
              <>
                <br />
                <Prose text={l.summary} />
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

type Side = "mine" | "checked";

/**
 * The two proofs. With room they stand side by side, and the shorter one stays in view beside the longer. On a narrow screen one is
 * there at a time, under a switch that stays at the top, and each keeps the place where the student was reading it.
 */
function Compared({ mine, setup, model }: { mine: string; setup: Setup; model: readonly string[] }) {
  const [side, setSide] = useState<Side>("checked");
  const box = useRef<HTMLDivElement | null>(null);
  const places = useRef<Record<Side, number>>({ mine: 0, checked: 0 });
  const report = useMemo(() => checkedReport(setup), [setup]);
  const turn = (to: Side) => {
    if (to === side || !box.current) return;
    // How far this one has been read: what of it has gone by at the top of the window, or under the pinned bar.
    const gone = Math.max(0, underStrip() - box.current.getBoundingClientRect().top);
    places.current[side] = gone;
    flushSync(() => setSide(to));
    if (gone > 0 || places.current[to] > 0) window.scrollBy(0, places.current[to] + box.current.getBoundingClientRect().top - underStrip());
  };
  return (
    <div className="compare" ref={box} data-side={side}>
      <div className="compare-switch" role="group" aria-label="Which proof to show">
        {(["mine", "checked"] as const).map((x) => (
          <button type="button" key={x} className="btn" aria-pressed={side === x} onClick={() => turn(x)}>
            {x === "mine" ? "Your proof" : "Checked proof"}
          </button>
        ))}
      </div>
      <div className="answers" data-select>
        <div className="answer answer-mine">
          <h4>Your proof</h4>
          <p className="answer-text">{mine.trim()}</p>
        </div>
        <div className="answer answer-model" tabIndex={-1} data-checked-proof="">
          {model.length > 0 && (
            <div className="written-model" data-model-proof="">
              <h4>How a person might write it</h4>
              {model.map((x, i) => (
                <p key={i}>
                  <Prose text={x} />
                </p>
              ))}
              <p className="written-note">Written by hand for this course. The checker reads only the proof below.</p>
            </div>
          )}
          <h4>{model.length > 0 ? "The checked proof, step by step" : "A checked proof"}</h4>
          <p className="written-note">
            This is one correct proof, printed step by step. It is not the only one, and not the only wording: yours may go another way, or say in one sentence what this says in three, and be as good. The checker has accepted
            this one and has not read yours.
          </p>
          <EnglishProof problem={setup.problem} report={report} />
        </div>
      </div>
    </div>
  );
}
