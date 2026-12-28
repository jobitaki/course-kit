// Build a proof: a family of stages that starts as a finished proof, shown one
// step at a time, and fades to the bare statement.
import { useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { findSection, lessonOf } from "../../course/lookup";
import { movesTaughtIn } from "../tools";
import { slipsAllowed } from "../../app/attempts";
import { draftKeys } from "../../app/drafts";
import { nodeBlockId, parseNodeKey } from "../../app/exercises/anchors";
import { proofContext, stepQuote } from "../context";
import { hintPlace, hintsAt } from "../hints";
import { forOneCard } from "../prompts";
import { blankCount, firstMoves, reportOf, setupOf, solutionMoves, stageLabel, stageStart, type ProofFamily, type Setup } from "../setup";
import { samePath, type Path } from "../tree";
import { argsInShort, cap, moveSummary, moveTitle, showing, placeName, show, stepAt } from "../words";
import { aboutOf, helpAt, placeOf, savedWork, startWork, stepCheck, submit, type ProofWork } from "../work";
import { stageOf } from "../../app/progress";
import { Prose } from "../../app/components/Prose";
import { HintButton, HintList, keepVisible, useAskSource } from "../../app/components/exercises/parts";
import { useWork, type ExerciseEnv } from "../../app/components/exercises/useWork";
import { ClaimView, ProofBuilder } from "./ProofBuilder";
import { EnglishProof, StateView } from "./ProofViews";
import { useStable } from "./useStable";

export function ProofExercise({ ex, env }: { ex: ProofFamily; env: ExerciseEnv }) {
  const count = ex.stages.length;
  const reached = Math.min(stageOf(env.saved, ex.id), count);
  const [picked, setPicked] = useState<number | null>(null);
  const at = Math.min(picked ?? reached, count - 1);
  const stage = ex.stages[at];
  const setup = stage ? setupOf(ex, at) : "";
  const strip = useRef<HTMLDivElement | null>(null);
  if (!stage || typeof setup === "string") return <p className="notice">This exercise is not available.</p>;
  const label = (i: number): string => {
    const s = setupOf(ex, i);
    return stageLabel(typeof s === "string" ? 0 : s.size, ex.stages[i]!.blanks, ex.stages[i]!.open);
  };
  const go = (i: number) => {
    flushSync(() => setPicked(i));
    const now = strip.current?.querySelector<HTMLElement>("[aria-current]");
    now?.focus({ preventScroll: true });
    keepVisible(now);
    env.announce(`Stage ${i + 1} of ${count}: ${label(i)}.`);
  };
  const finish = () => {
    // Stay on this stage: the student moves on when they choose to.
    setPicked(at);
    env.progress.staged(env.unitId, env.sectionId, ex.id, at + 1);
  };
  const props = { ex, env, setup, at, onNext: at + 1 < count ? () => go(at + 1) : undefined };
  return (
    <div className="exercise-body">
      <p className="exercise-prompt" data-select>
        <Prose text={env.once ? forOneCard(ex.prompt, !!stage.claim) : ex.prompt} />
      </p>
      {env.once && count === 1 && stage.blanks !== "all" && <p className="stage-label">{cap(label(0))}.</p>}
      {count > 1 && (
        <>
          <div className="stages" role="group" aria-label="Stages of this exercise" ref={strip}>
            {ex.stages.map((_, i) => (
              <button
                type="button"
                key={i}
                className="btn stage"
                aria-current={i === at ? "step" : undefined}
                aria-label={`Stage ${i + 1} of ${count}: ${label(i)}${ex.stages[i]!.extra ? ", extra practice" : ""}${i < reached ? ", finished" : i > reached ? ", opens when the stage before it is finished" : ""}`}
                disabled={i > reached}
                onClick={() => go(i)}
              >
                {i + 1}
                {i < reached && <span aria-hidden="true"> ✓</span>}
              </button>
            ))}
          </div>
          <p className="stage-label">
            <strong>
              Stage {at + 1} of {count}:
            </strong>{" "}
            {label(at)}.{stage.claim && " The statement is a new one of the same kind."}{reached >= count && " You have finished every stage of this exercise."}
            {stage.extra && <span data-extra=""> Extra practice: the exercise is done without this stage.</span>}
          </p>
        </>
      )}
      {stage.blanks === 0 ? <WorkedProof key={at} {...props} read={reached > at} onRead={finish} /> : <EditProof key={at} {...props} finishedBefore={reached > at} onRight={finish} />}
    </div>
  );
}

interface StageProps {
  ex: ProofFamily;
  env: ExerciseEnv;
  setup: Setup;
  at: number;
  onNext?: () => void;
}

/** The worked stage: a finished proof, one step at a time, each with the state it is made in. */
function WorkedProof({ ex, env, setup, at, read, onRead, onNext }: StageProps & { read: boolean; onRead: () => void }) {
  const p = setup.problem;
  const moves = useMemo(() => solutionMoves(setup), [setup]);
  const full = useMemo(() => reportOf(p, setup.solution), [p, setup]);
  const [shown, setShown] = useState(read ? moves.length : 1);
  const all = shown >= moves.length;
  const box = useRef<HTMLDivElement | null>(null);
  const id = (path: Path) => nodeBlockId(ex.id, path, at);
  const notes = ex.stages[at]?.notes;
  useAskSource(env.ask, ex.id, (node) => {
    const key = node === undefined ? undefined : parseNodeKey(node);
    // A "?" of another stage, or of a step that is not showing, has nothing to say here.
    if (key === null || (key && (key.stage !== at || !moves.slice(0, shown).some((m) => samePath(m.path, key.path))))) return null;
    const tree = firstMoves(setup.solution, shown);
    return {
      quote: key ? stepQuote(setup, tree, key.path) : `${ex.title}. ${ex.prompt} To prove: ${show(p, p.state.goal)}`,
      exercise: proofContext(ex, setup, { stage: at, tree, at: key?.path ?? null, draft: null, check: null, node: key?.path, shown: { steps: shown, of: moves.length } }),
    };
  });
  const more = () => {
    const next = Math.min(shown + 1, moves.length);
    flushSync(() => setShown(next));
    const m = moves[next - 1]!;
    env.announce(`${cap(placeName(p, full, m.path))}: ${moveTitle(m.node.move, showing(p, stepAt(full, m.path)!.state, m.node.args))}. ${stepAt(full, m.path)?.say ?? ""}`.replace(/`/g, ""));
    // With the last step the "Next step" button goes away: the focus moves to what took its place, or to the step just shown.
    const row = box.current?.querySelector<HTMLElement>(`[data-worked="${next}"]`);
    if (next >= moves.length) (box.current?.querySelector<HTMLElement>("[data-after-read]") ?? row)?.focus({ preventScroll: true });
    // The new step and the button below it both come into sight, so that going on takes no scrolling.
    keepVisible(box.current?.querySelector("[data-worked-actions]"));
    keepVisible(row);
  };
  return (
    <div className="derive proof" ref={box}>
      <ClaimView setup={setup} />
      <p className="derive-lede">This proof is finished. Read it one step at a time: what is known, what is wanted, and the step that is made there.</p>
      <ol className="worked">
        {moves.slice(0, shown).map((m, i) => {
          const s = stepAt(full, m.path)!;
          const last = i === shown - 1;
          const short = argsInShort(m.node.move, m.node.args);
          return (
            <li key={i} className="wstep" data-worked={i + 1} data-block={id(m.path)} tabIndex={-1}>
              <div className="place-head" data-ask-at="">
                <h4 className="place-title">
                  <Prose text={cap(placeName(p, full, m.path))} />
                </h4>
                {env.ask.button(id(m.path), placeName(p, full, m.path).replace(/`/g, ""))}
              </div>
              {last ? (
                <StateView problem={p} state={s.state} />
              ) : (
                <p className="wstep-want" data-select>
                  Wanted: <code className="code-long">{show(p, s.state.goal)}</code>
                </p>
              )}
              <div className="place-done" data-select>
                <p>
                  <strong>{moveTitle(m.node.move, showing(p, s.state, m.node.args))}</strong>
                  {short && (
                    <>
                      {": "}
                      <Prose text={short} />
                    </>
                  )}
                </p>
                {s.say && (
                  <p>
                    <Prose text={s.say} />
                  </p>
                )}
                {(last || notes?.[i]) && (
                  <p className="move-summary">
                    <Prose text={notes?.[i] ?? moveSummary(m.node.move, showing(p, s.state, m.node.args))} />
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="exercise-actions" data-worked-actions="">
        {!all && (
          <button type="button" className="btn btn-primary" onClick={more}>
            Next step ({shown + 1} of {moves.length})
          </button>
        )}
        {/* The last stage may be one to read as well: saying so is what finishes it. */}
        {all && read && !onNext && <p className="symbol-help" data-read="" tabIndex={-1}>You have read this proof. The exercise is finished.</p>}
        {all && (onNext || !read) && (
          <button
            type="button"
            className="btn btn-primary"
            data-after-read=""
            onClick={() => {
              flushSync(onRead);
              if (onNext) onNext();
              else {
                env.announce("You have read this proof. The exercise is finished.");
                box.current?.querySelector<HTMLElement>("[data-read]")?.focus({ preventScroll: true });
              }
            }}
          >
            I have read it{onNext ? `. Go on to stage ${at + 2}` : ""}
          </button>
        )}
      </div>
      {all && (
        <section className="whole" aria-label="The proof in English">
          <h4 className="pstate-title">The same proof in English</h4>
          <EnglishProof problem={p} report={full} />
        </section>
      )}
    </div>
  );
}

/** A stage with steps missing: the student makes them one at a time, and the checker judges each. */
function EditProof({ ex, env, setup, at, finishedBefore, onRight, onNext }: StageProps & { finishedBefore: boolean; onRight: () => void }) {
  const stage = ex.stages[at]!;
  const p = setup.problem;
  const start = useMemo(() => stageStart(setup, stage.blanks, stage.open), [setup, stage]);
  const fresh = useMemo(() => startWork(start), [start]);
  const taughtHere = useMemo(() => movesTaughtIn(findSection(env.sectionId)?.section ?? { blocks: [] }), [env.sectionId]);
  const w = useWork<ProofWork>(env, ex.id, draftKeys.work(env.sectionId, ex.id, at), fresh, (d, about) => savedWork(ex, at, setup, start, d, about), aboutOf(setup));
  // Once said, it stays until the student leaves the stage: a line that went away at the first tap would move the page under the finger.
  const [dropped, setDropped] = useState(w.dropped);
  if (w.dropped && !dropped) setDropped(true);
  const tree = useStable(w.work.tree);
  const work: ProofWork = { ...w.work, tree, draft: useStable(w.work.draft) };
  const checked = useStable(w.checked);
  const report = useMemo(() => reportOf(p, tree), [p, tree]);
  const atNow = useStable(work.at);
  const undone = work.future.length > 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const check = useMemo(() => stepCheck(p, work, report, checked, ex.deadEnd), [p, tree, work.draft, atNow, undone, report, checked]);
  const box = useRef<HTMLDivElement | null>(null);
  const place = placeOf(report, work.at);
  const proved = report.status === "proved";
  // A stage finished earlier, whose work is gone, comes back as finished and not as if nothing had been done.
  const [again, setAgain] = useState(false);
  const untouched = checked === undefined && w.run.checks === 0 && w.run.hints === 0 && !work.draft && work.past.length === 0 && work.future.length === 0;
  const solved = finishedBefore && untouched && !again;
  const done = useMemo(() => reportOf(p, setup.solution), [p, setup]);
  const id = (path: Path) => nodeBlockId(ex.id, path, at);

  // The hints are about one place. A stage with hints of its own shows those wherever the student is.
  const hinted = hintPlace(report, place);
  const hintKey = hinted?.path.join(".");
  const shown = stage.hints ? w.run.hints : helpAt(work, hinted?.path ?? null);
  const some = shown > 0 && !proved;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hints = useMemo(() => (some ? (stage.hints ?? hintsAt(setup, tree, report, hinted?.path ?? null)) : null), [some, stage.hints, setup, tree, report, hintKey]);
  const moreHints = () => {
    if (!stage.hints && hinted) w.set({ ...work, help: { at: hinted.path, n: shown + 1 } });
    // A try counts the most hints opened for any one step, so that one hint here and one there in a long proof is no miss.
    if (shown + 1 > w.run.hints) w.hint(at);
  };

  const onPage = solved ? setup.solution : tree;
  useAskSource(env.ask, ex.id, (node) => {
    const key = node === undefined ? undefined : parseNodeKey(node);
    if (key === null || (key && (key.stage !== at || !stepAt(solved ? done : report, key.path)))) return null;
    return {
      quote: key ? stepQuote(setup, onPage, key.path) : `${ex.title}. ${ex.prompt} To prove: ${show(p, p.state.goal)}`,
      exercise: proofContext(ex, setup, { stage: at, tree: onPage, at: work.at, draft: solved ? null : work.draft, check: solved ? null : check, node: key?.path }),
    };
  });

  const restart = () => {
    flushSync(() => {
      setAgain(true);
      w.reset();
    });
    env.announce(`${env.once ? "The proof" : "This stage"} is as it was at the start.`);
    const head = box.current?.querySelector<HTMLElement>("[data-place]");
    head?.focus({ preventScroll: true });
    keepVisible(head, 72);
  };
  const next = onNext && (
    <button type="button" className="btn btn-primary" data-after-check="" onClick={onNext}>
      Go on to stage {at + 2}
    </button>
  );

  if (solved)
    return (
      <div className="derive proof" ref={box}>
        <ClaimView setup={setup} />
        <p className="verdict verdict-ok" data-verdict="ok" data-solved="">
          <strong className="verdict-word">Done.</strong> You have finished this stage. {dropped ? "It has been changed since, and it still counts as finished. This is a finished proof of the statement as it is now." : "This is a finished proof."}
        </p>
        <div className="exercise-actions">
          {next}
          <button type="button" className="btn" onClick={restart}>
            Practise this stage again
          </button>
        </div>
        <EnglishProof problem={p} report={done} />
      </div>
    );

  return (
    <div className="derive proof" ref={box}>
      <ClaimView setup={setup} />
      {dropped && (
        <p className="notice" data-dropped="">
          This stage has been changed since you worked on it. The steps you had made no longer fit it, so it starts again from the beginning. Stages you have finished still count.
        </p>
      )}
      <ProofBuilder
        setup={setup}
        work={work}
        report={report}
        taught={taughtHere}
        lesson={lessonOf(ex.id)}
        onWork={w.set}
        onSubmit={() => {
          const s = submit(p, work, { deadEnd: ex.deadEnd });
          if (!s) return null;
          w.judge(s.checked, s.outcome, { stage: at, work: s.work, slips: slipsAllowed(blankCount(setup.size, stage.blanks)) });
          if (s.outcome === "right") onRight();
          return s;
        }}
        check={check}
        announce={env.announce}
        scope={box}
        blockId={id}
        ask={env.ask.button}
        hint={!proved && <HintButton shown={shown} onMore={moreHints} />}
        hintList={<HintList key={`hints ${hintKey}`} hints={hints ?? ["", "", ""]} shown={hints ? shown : 0} announce={env.announce} />}
        whenProved={
          <div className="proof-done" data-proof-done="" tabIndex={-1}>
            <p className="verdict verdict-ok" data-verdict="ok">
              <strong className="verdict-word">Correct.</strong> The proof is complete: nothing is left to show. Read it below in English.
            </p>
            {next && <div className="exercise-actions">{next}</div>}
          </div>
        }
      />
      {!untouched && (
        <div className="exercise-actions">
          <button type="button" className="btn btn-quiet" onClick={restart}>
            {env.once ? "Start again" : "Start this stage again"}
          </button>
        </div>
      )}
    </div>
  );
}
