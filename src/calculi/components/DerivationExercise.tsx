// Build a derivation: a family of stages that starts as a worked example and
// fades to a tree where only the bottom line is given. The tree is edited as
// a stack (each line, its rule, and its premises indented under it), which
// fits a phone; the usual picture of what has been built is drawn beside it.
import { useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { DerivationStage } from "../types";
import { draftKeys } from "../../app/drafts";
import { derivationContext, nodeQuote } from "../context";
import { nodeBlockId, parseNodeKey } from "../../app/exercises/anchors";
import { hintsFor, stageLabel, stageSolution, stageTree, workedNotes, type DerivationExercise as Family, type SolutionNode } from "../fading";
import { judgmentOps, type JudgmentOps } from "../lang";
import { allPaths, checkTree, fitsStage, getNode, isPending, nodeName, parseTree, pathKey, premisesOf, setRule, setText, treeOutcome, treePicture, type EditNode } from "../tree";
import { stageOf } from "../../app/progress";
import { WideMath } from "../../app/components/BlockView";
import { Prose } from "../../app/components/Prose";
import { HintButton, HintList, keepVisible, SymbolBar, TermInput, useAskSource } from "../../app/components/exercises/parts";
import { RuleSelect } from "./RuleSelect";
import { useWork, type ExerciseEnv } from "../../app/components/exercises/useWork";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function DerivationExercise({ ex, env }: { ex: Family; env: ExerciseEnv }) {
  const j = judgmentOps(ex.lang, ex.judgment);
  const solutions = useMemo(() => ex.stages.map((s) => stageSolution(ex, s)), [ex]);
  const count = ex.stages.length;
  const reached = Math.min(stageOf(env.saved, ex.id), count);
  // The stage on screen follows the saved one until the student picks a stage themself.
  const [picked, setPicked] = useState<number | null>(null);
  const at = Math.min(picked ?? reached, count - 1);
  const stage = ex.stages[at];
  const sol = solutions[at];
  const strip = useRef<HTMLDivElement | null>(null);
  if (!j || !stage || !sol) return <p className="notice">This exercise is not available.</p>;

  const go = (i: number) => {
    flushSync(() => setPicked(i));
    strip.current?.querySelector<HTMLElement>("[aria-current]")?.focus({ preventScroll: true });
    env.announce(`Stage ${i + 1} of ${count}: ${stageLabel(solutions[i] ?? sol, ex.stages[i]?.blanks ?? "all")}.`);
  };
  const finish = () => {
    // Stay on this stage: the student moves on when they choose to.
    setPicked(at);
    env.progress.staged(env.unitId, env.sectionId, ex.id, at + 1);
  };

  return (
    <div className="exercise-body">
      <p className="exercise-prompt" data-select>
        <Prose text={ex.prompt} />
      </p>
      {/* A review card asks for one stage and says nothing of the others. */}
      {!(env.once && count === 1) && <div className="stages" role="group" aria-label="Stages of this exercise" ref={strip}>
        {ex.stages.map((s, i) => {
          const label = stageLabel(solutions[i] ?? sol, s.blanks);
          const state = i < reached ? ", finished" : i > reached ? ", opens when the stage before it is finished" : "";
          return (
            <button
              type="button"
              key={i}
              className="btn stage"
              aria-current={i === at ? "step" : undefined}
              aria-label={`Stage ${i + 1} of ${count}: ${label}${state}`}
              disabled={i > reached}
              onClick={() => go(i)}
            >
              {i + 1}
              {i < reached && <span aria-hidden="true"> ✓</span>}
            </button>
          );
        })}
      </div>}
      {reached < count - 1 && (
        <p className="stage-locked">
          Finish stage {reached + 1} first: stage {reached + 2} opens when it is done.
        </p>
      )}
      <p className="stage-label">
        {env.once && count === 1 ? (
          `${cap(stageLabel(sol, stage.blanks))}.`
        ) : (
          <>
            <strong>
              Stage {at + 1} of {count}:
            </strong>{" "}
            {stageLabel(sol, stage.blanks)}.{reached >= count && " You have finished every stage of this exercise."}
          </>
        )}
      </p>
      {stage.blanks === 0 ? (
        <WorkedStage key={at} ex={ex} env={env} j={j} at={at} stage={stage} sol={sol} read={reached > at} onRead={finish} onNext={at + 1 < count ? () => go(at + 1) : undefined} />
      ) : (
        <EditStage key={at} ex={ex} env={env} j={j} at={at} stage={stage} sol={sol} finishedBefore={reached > at} onRight={finish} onNext={at + 1 < count ? () => go(at + 1) : undefined} />
      )}
    </div>
  );
}

interface StageProps {
  ex: Family;
  env: ExerciseEnv;
  j: JudgmentOps;
  at: number;
  stage: DerivationStage;
  sol: SolutionNode;
  onNext?: () => void;
}

/** Stage 0: the whole derivation, shown one line at a time with a sentence on each. */
function WorkedStage({ ex, env, j, at, stage, sol, read, onRead, onNext }: StageProps & { read: boolean; onRead: () => void }) {
  const full = useMemo(() => stageTree(sol, 0), [sol]);
  const paths = useMemo(() => allPaths(sol), [sol]);
  const notes = useMemo(() => workedNotes(sol, j, stage.notes), [sol, j, stage.notes]);
  const [shown, setShown] = useState(read ? paths.length : 1);
  const box = useRef<HTMLDivElement | null>(null);
  const tree = useMemo(() => prune(full, shown), [full, shown]);
  const noteOf = new Map(paths.slice(0, shown).map((p, i) => [pathKey(p), notes[i] ?? ""]));
  useAskSource(env.ask, ex.id, (node) => {
    const key = node === undefined ? undefined : parseNodeKey(node);
    // A "?" of another stage, or of a line that is not showing, has nothing to say here.
    if (key === null || (key && (key.stage !== at || !getNode(tree, key.path)))) return null;
    const path = key?.path;
    const view = { stage: at, sol, tree, check: null, node: path, shown: { lines: shown, of: paths.length } };
    return { quote: path ? nodeQuote(tree, path) : `${ex.title}. ${ex.prompt} The bottom line: ${sol.text}`, exercise: derivationContext(ex, view) };
  });
  const more = () => {
    const next = Math.min(shown + 1, paths.length);
    flushSync(() => setShown(next));
    const path = paths[next - 1]!;
    env.announce(`${cap(nodeName(path))}. ${(notes[next - 1] ?? "").replace(/`/g, "")}`);
    const el = [...(box.current?.querySelectorAll<HTMLElement>("[data-block]") ?? [])].find((n) => n.dataset.block === nodeBlockId(ex.id, path, at));
    el?.scrollIntoView({ block: "nearest" });
    // With the last line the "Next step" button goes away: the focus moves to the button that took its place, or to the line just shown.
    if (next >= paths.length) (box.current?.querySelector<HTMLElement>("[data-after-read]") ?? el)?.focus({ preventScroll: true });
  };
  const all = shown >= paths.length;
  return (
    <div className="derive" ref={box}>
      <p className="derive-lede">Read this one from the bottom line up. Nothing to fill in yet.</p>
      <NodeView ex={ex} env={env} j={j} stage={at} tree={tree} path={[]} node={tree} notes={noteOf} bad={null} onText={noop} onRule={noop} />
      <div className="exercise-actions">
        {!all && (
          <button type="button" className="btn btn-primary" onClick={more}>
            Next step ({shown + 1} of {paths.length})
          </button>
        )}
        {all && onNext && (
          <button
            type="button"
            className="btn btn-primary"
            data-after-read=""
            onClick={() => {
              onRead();
              onNext();
            }}
          >
            I have read it. Go on to stage {at + 2}
          </button>
        )}
      </div>
      <Picture tree={tree} j={j} />
    </div>
  );
}
const noop = () => {};

/** The first `count` nodes of a tree, counted bottom line first. */
function prune(tree: EditNode, count: number): EditNode {
  let seen = 0;
  const walk = (n: EditNode): EditNode | null => {
    if (seen >= count) return null;
    seen += 1;
    return { ...n, premises: n.premises.map(walk).filter((p): p is EditNode => !!p) };
  };
  return walk(tree) ?? tree;
}

/** A stage with blanks: the student fills them in and the core's checker judges the tree. */
function EditStage({ ex, env, j, at, stage, sol, finishedBefore, onRight, onNext }: StageProps & { finishedBefore: boolean; onRight: () => void }) {
  const start = useMemo(() => stageTree(sol, stage.blanks), [sol, stage.blanks]);
  const readTree = (d: unknown): EditNode | null => {
    const t = parseTree(d);
    return t && fitsStage(t, start) ? t : null;
  };
  const w = useWork<EditNode>(env, ex.id, draftKeys.work(env.sectionId, ex.id, at), start, readTree);
  const tree = w.work;
  const treeText = JSON.stringify(tree);
  // The verdict is not kept: it is the checker's answer to the tree that was last checked, worked out again.
  // So it comes back with the work after a reload, and it can be told apart from the tree as it is now.
  const checkedText = useMemo(() => {
    const t = w.checked === undefined ? null : readTree(w.checked);
    return t ? JSON.stringify(t) : "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.checked, start]);
  const checked = useMemo(() => (checkedText ? checkTree(JSON.parse(checkedText) as EditNode, j) : null), [checkedText, j]);
  const stale = !!checked && checkedText !== treeText;
  // "Nothing to judge yet" is out of date as soon as the student types on.
  const check = checked && !(stale && isPending(checked)) ? { verdict: checked, stale } : null;
  const box = useRef<HTMLDivElement | null>(null);
  const live = check && !check.stale ? check.verdict : null;
  const hints = useMemo(() => hintsFor(ex, stage, sol, { tree, verdict: live }), [ex, stage, sol, tree, live]);
  const right = !!check && check.verdict.ok && !stale;
  // A stage finished earlier (on another device, or before the work on this page was lost) comes back as finished,
  // not as a blank tree that looks as if nothing had been done.
  const [again, setAgain] = useState(false);
  const untouched = w.checked === undefined && w.run.checks === 0 && w.run.hints === 0 && treeText === JSON.stringify(start);
  const solved = finishedBefore && untouched && !again;
  const full = useMemo(() => stageTree(sol, 0), [sol]);
  const onPage = solved ? full : tree;

  useAskSource(env.ask, ex.id, (node) => {
    const key = node === undefined ? undefined : parseNodeKey(node);
    if (key === null || (key && (key.stage !== at || !getNode(onPage, key.path)))) return null;
    const path = key?.path;
    const view = solved ? { stage: at, sol, tree: full, check: { verdict: { ok: true as const, nodes: 0 }, stale: false }, node: path } : { stage: at, sol, tree, check, node: path };
    return { quote: path ? nodeQuote(onPage, path) : `${ex.title}. ${ex.prompt} The bottom line: ${sol.text}`, exercise: derivationContext(ex, view) };
  });

  const nodeEl = (path: readonly number[]) => [...(box.current?.querySelectorAll<HTMLElement>("[data-block]") ?? [])].find((n) => n.dataset.block === nodeBlockId(ex.id, path, at)) ?? null;

  const onCheck = () => {
    const verdict = checkTree(tree, j);
    flushSync(() => w.judge(tree, treeOutcome(verdict), { stage: at }));
    if (verdict.ok) {
      onRight();
      env.announce(`Correct. The checker accepts every line of your derivation.${onNext || env.once ? "" : " You have finished every stage of this exercise."}`);
      box.current?.querySelector<HTMLElement>("[data-after-check]")?.focus({ preventScroll: true });
      return;
    }
    // A premise that does not agree with its line is where the change is most likely needed: go there.
    const at2 = verdict.slot ?? verdict.path;
    env.announce(`${isPending(verdict) ? "Not finished yet." : "Not yet."} At ${nodeName(at2)}: ${verdict.message.replace(/`/g, "")}`);
    // Focus goes to the line the checker stopped at: its statement when that is what is missing or unreadable, else its rule.
    const line = nodeEl(at2)?.querySelector<HTMLElement>("[data-ask-at]");
    const field = line?.querySelector<HTMLElement>("[data-term]");
    const menu = line?.querySelector<HTMLElement>("select");
    const node = getNode(tree, at2);
    const textFirst = verdict.condition === "does-not-read" || !!verdict.slot || !node?.text.trim() || !menu;
    const target = (textFirst ? field : menu) ?? field ?? menu ?? nodeEl(at2);
    target?.focus({ preventScroll: true });
    // The message sits above the field, so that the on-screen keyboard cannot cover it: bring both into the part of the window that shows.
    keepVisible(target);
    keepVisible(nodeEl(at2)?.querySelector(":scope > .dnode-msg"));
  };

  if (solved)
    return (
      <div className="derive" ref={box}>
        <p className="verdict verdict-ok" data-verdict="ok" data-solved="">
          <strong className="verdict-word">Done.</strong> You have finished this stage. This is the finished derivation.
        </p>
        <NodeView ex={ex} env={env} j={j} stage={at} tree={full} path={[]} node={full} bad={null} onText={noop} onRule={noop} />
        <div className="exercise-actions">
          {onNext && (
            <button type="button" className="btn btn-primary" onClick={onNext}>
              Go on to stage {at + 2}
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => {
              flushSync(() => setAgain(true));
              env.announce("The stage is blank again, for practice. Your finished stage stays finished.");
              (box.current?.querySelector<HTMLElement>("[data-term], select") ?? box.current)?.focus({ preventScroll: true });
            }}
          >
            Practise this stage again
          </button>
        </div>
        <Picture tree={full} j={j} />
      </div>
    );

  const v = check && !check.verdict.ok ? check.verdict : null;
  const bad = v ? { path: pathKey(v.path), slot: v.slot ? pathKey(v.slot) : undefined, message: v.message, stale, pending: isPending(v) } : null;
  return (
    <div className="derive" ref={box} tabIndex={-1}>
      {hasField(tree) && <SymbolBar symbols={j.symbols} help={j.asciiHelp} scope={box} />}
      <NodeView
        ex={ex}
        env={env}
        j={j}
        stage={at}
        tree={tree}
        path={[]}
        node={tree}
        bad={bad}
        onText={(path, text) => w.set(setText(tree, path, text))}
        onRule={(path, rule) => w.set(setRule(tree, path, rule, premisesOf(j, rule)))}
        onEnter={onCheck}
      />
      <div className="exercise-actions">
        <button type="button" className="btn btn-primary" onClick={onCheck}>
          Check
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            flushSync(() => {
              setAgain(true);
              w.reset();
            });
            env.announce(`${env.once ? "The derivation" : "This stage"} is as it was at the start.`);
          }}
        >
          {env.once ? "Start again" : "Start this stage again"}
        </button>
        <HintButton shown={w.run.hints} onMore={() => w.hint(at)} />
      </div>
      {right && (
        <p className="verdict verdict-ok" data-verdict="ok" tabIndex={-1} data-after-check={onNext ? undefined : ""}>
          <strong className="verdict-word">Correct.</strong> The checker accepts every line of your derivation.{" "}
          {onNext || env.once ? "" : "That was the last stage: you built the whole derivation from the bottom line alone."}
        </p>
      )}
      {right && onNext && (
        <div className="exercise-actions">
          <button type="button" className="btn btn-primary" data-after-check="" onClick={onNext}>
            Go on to stage {at + 2}
          </button>
        </div>
      )}
      {check && check.verdict.ok && stale && (
        <p className="verdict verdict-ok verdict-stale" data-verdict="ok" data-stale="">
          <span className="verdict-then">At your last check, before you changed it: </span>
          <strong className="verdict-word">Correct.</strong> Check again to see whether it still is.
        </p>
      )}
      {v && (
        <p className={`verdict ${isPending(v) ? "verdict-pending" : "verdict-bad"}${stale ? " verdict-stale" : ""}`} data-verdict={isPending(v) ? "pending" : "bad"} data-stale={stale ? "" : undefined}>
          <strong className="verdict-word">{isPending(v) ? "Not finished yet." : "Not yet."}</strong>{" "}
          {isPending(v) ? "The first thing still to do is at " : stale ? "At your last check the first problem was at " : "The first problem is at "}
          {nodeName(v.slot ?? v.path)}. It is marked {stale ? "above; check again when you have changed it." : "above."}
        </p>
      )}
      <HintList hints={hints} shown={w.run.hints} announce={env.announce} />
      <Picture tree={tree} j={j} />
    </div>
  );
}

/** True when some line's statement is the student's to type. */
const hasField = (n: EditNode): boolean => !n.given?.text || n.premises.some(hasField);

/** `level` is the heading level that fits where the picture stands: 4 inside an exercise card (under its h3), 3 in an exam question (under its h2). */
export function Picture({ tree, j, level = 4 }: { tree: EditNode; j: JudgmentOps; level?: 3 | 4 }) {
  const Heading = level === 3 ? "h3" : "h4";
  const pic = useMemo(() => treePicture(tree, j), [tree, j]);
  return (
    <div className="derive-picture">
      <Heading className="picture-title">The same derivation, drawn the usual way</Heading>
      <WideMath className="derivation" label={pic.words} tex={pic.tex} />
    </div>
  );
}

/** One line of the derivation with its rule, and its premises indented under it. */
export function NodeView({
  ex,
  env,
  j,
  stage,
  tree,
  path,
  node,
  bad,
  notes,
  onText,
  onRule,
  onEnter,
}: {
  ex: Family;
  env: ExerciseEnv;
  j: JudgmentOps;
  /** The stage the tree belongs to: part of each line's id, so a question asked at a line stays with that stage. */
  stage: number;
  tree: EditNode;
  path: number[];
  node: EditNode;
  /**
   * Where the checker stopped, and what it said there. `slot` is the premise
   * to change when the trouble is that a premise and its line disagree: both
   * are marked, and the message is shown at the premise.
   */
  bad: { path: string; slot?: string; message: string; stale: boolean; pending?: boolean } | null;
  /** What Enter in a statement field does (a check, where there is one). */
  onEnter?: () => void;
  /** For the worked stage: the sentence that goes with each line. */
  notes?: Map<string, string>;
  onText: (path: number[], text: string) => void;
  onRule: (path: number[], rule: string) => void;
}) {
  const uid = useId();
  const key = pathKey(path);
  const id = nodeBlockId(ex.id, path, stage);
  const name = nodeName(path);
  const short = path.length === 0 ? "Bottom line" : `Premise ${path[path.length - 1]! + 1}`;
  const isBad = !!bad && (bad.path === key || bad.slot === key);
  // The message goes with the premise when one is pointed at, else with the line.
  const hasMsg = !!bad && (bad.slot ?? bad.path) === key;
  const msgId = `${uid}-msg`;
  const item = j.kind === "eval" ? "step" : "statement";
  const note = notes?.get(key);
  const n = node.premises.length;
  return (
    <div className={`dnode${isBad ? (bad?.pending ? " dnode-todo" : " dnode-bad") : ""}`} data-block={id} tabIndex={-1}>
      {/* Above the line, not under it: on a tablet the keyboard covers what is below the field being typed in. */}
      {hasMsg && bad && (
        <p className="dnode-msg" id={msgId}>
          <strong>{bad.stale ? "At your last check: " : bad.pending ? "Still to do here: " : "The checker stopped here: "}</strong>
          <Prose text={bad.message} />
        </p>
      )}
      <div className="dnode-line" data-ask-at="">
        <div className="dnode-main">
          <span className="dnode-name">{short}</span>
          <div className="dnode-fields">
            {node.given?.text ? (
              <code className="dnode-given code-long" data-select>
                {node.text}
              </code>
            ) : (
              <TermInput
                value={node.text}
                onChange={(text) => onText(path, text)}
                label={`${cap(name)}: the ${item}, written ${j.form}`}
                describedBy={hasMsg ? msgId : undefined}
                invalid={isBad && !bad?.pending}
                placeholder={j.form}
                onEnter={onEnter}
              />
            )}
            <span className="dnode-by">
              <span className="dnode-by-word">by</span>
              {node.given?.rule ? (
                <span className="rule-name">{node.rule}</span>
              ) : (
                <RuleSelect rules={j.rules} value={node.rule} onChange={(rule) => onRule(path, rule)} label={`${cap(name)}: its rule`} describedBy={hasMsg ? msgId : undefined} invalid={isBad && !bad?.pending} />
              )}
            </span>
          </div>
        </div>
        {env.ask.button(id, `${name} of this derivation`)}
      </div>
      {note && (
        <p className="dnode-note" data-select>
          <Prose text={note} />
        </p>
      )}
      {n > 0 && (
        <div className="dnode-premises" role="group" aria-label={`What ${name} rests on`}>
          <p className="dnode-because">
            {node.rule || "This rule"} needs {n === 1 ? "this premise" : `these ${n} premises`}:
          </p>
          {node.premises.map((p, i) => (
            <NodeView key={i} ex={ex} env={env} j={j} stage={stage} tree={tree} path={[...path, i]} node={p} bad={bad} notes={notes} onText={onText} onRule={onRule} onEnter={onEnter} />
          ))}
        </div>
      )}
    </div>
  );
}
