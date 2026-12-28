// The exercise kinds with one answer (or one answer per item): classify, type
// it, break the rule and short answer. None of them keeps a verdict in its own state: the verdict is worked out from the answer
// that was last checked (exercises/session.ts), so it is cleared or marked as
// out of date as soon as the answer changes.
import { useId, useMemo, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Classification } from "../../core/derivation";
import type { Property } from "../../core/variants";
import type { Exercise } from "../../course/types";
import { draftKeys } from "../../app/drafts";
import { breakContext, classifyContext, shortContext, typeContext } from "../context";
import { CLASS_LABEL, exerciseLang, gradeBreak, gradeShort, gradeType, ruleComparison, withStore, type TypeAnswer } from "../grade";
import { outcomeOf, type Graded } from "../../app/exercises/verdict";
import { langOps } from "../lang";
import { classifyView, freshClassify, parseClassifyWork, pickClass, type ClassifyWork } from "../runs";
import { lastCheck, stillRight } from "../../app/exercises/session";
import { Prose } from "../../app/components/Prose";
import { BREAK_PROMPT, BreakFields, ClassifyTerm, classifyLabel, RuleToggle, ShortField, TYPE_PROMPT, TypeField, TypeSubject } from "./fields";
import { Choices, HintButton, HintList, spoken, useAskSource, VerdictLine } from "../../app/components/exercises/parts";
import { useWork, type ExerciseEnv } from "../../app/components/exercises/useWork";

type Of<K extends Exercise["kind"]> = Extract<Exercise, { kind: K }>;
const text = (x: unknown): string | null => (typeof x === "string" && x.length <= 2000 ? x : null);

function Actions({ onAgain, done, hint }: { onAgain: () => void; done: boolean; hint: ReactNode }) {
  return (
    <div className="exercise-actions">
      <button type="submit" className="btn btn-primary">
        Check
      </button>
      {done && (
        <button type="button" className="btn" onClick={onAgain}>
          Start again
        </button>
      )}
      {hint}
    </div>
  );
}

/** After "Start again" the button is gone: the focus goes to the first thing to fill in. */
const focusFirst = (box: HTMLElement | null) => box?.querySelector<HTMLElement>("[data-term], .choice")?.focus({ preventScroll: true });

// ---- Classify --------------------------------------------------------------------

const CLASSES: readonly Classification[] = ["value", "steps", "stuck"];

export function ClassifyExercise({ ex, env }: { ex: Of<"classify">; env: ExerciseEnv }) {
  const ops = langOps(ex.lang);
  const fresh = useMemo<ClassifyWork>(() => freshClassify(ex), [ex]);
  const w = useWork<ClassifyWork>(env, ex.id, draftKeys.work(env.sectionId, ex.id), fresh, (d) => parseClassifyWork(ex, d));
  const work = w.work;
  const view = useMemo(() => classifyView(ops, ex, work), [ops, ex, work]);
  const box = useRef<HTMLDivElement | null>(null);
  const n = ex.items.length;

  useAskSource(env.ask, ex.id, () => ({
    quote: `${ex.title}. ${ex.prompt ?? DEFAULT_CLASSIFY} ${ex.items.map((i) => withStore(i.term, i.store)).join("; ")}`,
    exercise: classifyContext(
      ex,
      view.graded.map((g, i) => (g && work[i]?.now ? { answer: work[i]!.now!, graded: g } : undefined)),
    ),
  }));

  const pick = (i: number, answer: Classification) => {
    const p = pickClass(ops, ex, work, i, answer);
    if (!p) return;
    flushSync(() => w.judge(undefined, p.outcome, { work: p.work }));
    const said = p.graded.ok ? `Correct. ${p.graded.message}` : `Not yet. ${p.graded.nudge} You can change your answer.`;
    env.announce(`${said.replace(/`/g, "")}${p.outcome === "right" ? " That was the last term." : ""}`);
    // A right answer switches the buttons of its term off: put the focus on what the checker said.
    if (p.graded.ok) box.current?.querySelector<HTMLElement>(`[data-item="${i}"] .verdict`)?.focus({ preventScroll: true });
  };

  return (
    <div className="exercise-body" ref={box}>
      <p className="exercise-prompt" data-select>
        <Prose text={ex.prompt ?? DEFAULT_CLASSIFY} />
      </p>
      <ol className="classify-list">
        {ex.items.map((it, i) => {
          const g = view.graded[i];
          return (
            <li key={i} className="classify-item" data-item={i}>
              <ClassifyTerm item={it} />
              <Choices label={classifyLabel(i, it)} value={work[i]?.now ?? null} disabled={!!g?.ok} onPick={(a) => pick(i, a)} options={CLASSES.map((c) => ({ value: c, text: CLASS_LABEL[c] }))} />
              {/* While a term is wrong the reason given does not name the right answer: the student may try it again. */}
              <VerdictLine verdict={g ? (g.ok ? g : { ok: false, message: `${g.nudge} You can change your answer.` }) : null} />
            </li>
          );
        })}
      </ol>
      {view.right > 0 && (
        <div className="exercise-actions">
          <p className="exercise-sum">
            {view.finished
              ? view.rightFirst === n
                ? "All of them right, each at the first try."
                : `All of them right now. ${view.rightFirst} of ${n} were right at the first try.`
              : `${view.right} of ${n} right so far.`}
          </p>
          {view.finished && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                flushSync(() => w.reset());
                env.announce("The answers are cleared.");
                focusFirst(box.current);
              }}
            >
              Start again
            </button>
          )}
        </div>
      )}
      {!view.finished && (
        <>
          <HintList hints={ex.hints} shown={w.run.hints} announce={env.announce} />
          <div className="exercise-actions">
            <HintButton shown={w.run.hints} onMore={() => w.hint()} />
          </div>
        </>
      )}
    </div>
  );
}
const DEFAULT_CLASSIFY =
  "For each term, say which it is: a value, a term that can take a step, or a stuck term. You are told at once whether you are right. A wrong answer can be changed, and the reason comes with the right one.";

// ---- Type it -----------------------------------------------------------------------

interface TypeWork {
  text: string;
}
/** What was checked: the type as typed, or the claim that there is none. */
interface TypeChecked {
  said: "type" | "none";
  text: string;
}
const readTypeChecked = (d: unknown): TypeChecked | null => {
  const r = d as Record<string, unknown> | null;
  const t = text(r?.text);
  return t !== null && (r?.said === "type" || r?.said === "none") ? { said: r.said, text: t } : null;
};

export function TypeExercise({ ex, env }: { ex: Of<"type">; env: ExerciseEnv }) {
  const ops = langOps(ex.lang);
  const uid = useId();
  const w = useWork<TypeWork>(env, ex.id, draftKeys.work(env.sectionId, ex.id), FRESH_TYPE, (d) => {
    const t = text((d as Record<string, unknown> | null)?.text);
    return t === null ? null : { text: t };
  });
  const grade = (a: TypeChecked): Graded => gradeType(ops, ex, a.said === "none" ? { kind: "none" } : ({ kind: "type", text: a.text } satisfies TypeAnswer));
  // "It has no type" was a press, not something on the page: any typing since makes that check out of date.
  const was = readTypeChecked(w.checked);
  const check0 = lastCheck(w.checked, readTypeChecked, { said: was?.said ?? "type", text: w.work.text } satisfies TypeChecked, grade);
  const box = useRef<HTMLFormElement | null>(null);
  const verdictBox = useRef<HTMLParagraphElement | null>(null);
  const prompt = ex.prompt ?? TYPE_PROMPT;
  const saidNone = !!check0 && !check0.stale && was?.said === "none";

  useAskSource(env.ask, ex.id, () => ({
    quote: `${ex.title}. ${prompt} Term: ${ex.term}${ex.ctx ? ` in the context ${ex.ctx}` : ""}`,
    exercise: typeContext(ex, ops, saidNone ? "It has no type." : w.work.text, check0),
  }));

  const check = (said: "type" | "none") => {
    const answer: TypeChecked = { said, text: w.work.text };
    const g = grade(answer);
    flushSync(() => w.judge(answer, outcomeOf(g)));
    env.announce(spoken(g));
    verdictBox.current?.focus({ preventScroll: true });
  };
  const right = stillRight(check0);

  return (
    <form
      className="exercise-body"
      ref={box}
      onSubmit={(e) => {
        e.preventDefault();
        check("type");
      }}
    >
      <p className="exercise-prompt" data-select>
        <Prose text={prompt} />
      </p>
      <TypeSubject ex={ex} />
      <TypeField uid={uid} ops={ops} value={w.work.text} onChange={(t) => w.set({ text: t })} scope={box} />
      <div className="exercise-actions">
        <button type="submit" className="btn btn-primary">
          Check this type
        </button>
        <button type="button" className="btn" onClick={() => check("none")}>
          It has no type
        </button>
        {w.run.done && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              flushSync(() => w.reset());
              focusFirst(box.current);
            }}
          >
            Start again
          </button>
        )}
        {!right && <HintButton shown={w.run.hints} onMore={() => w.hint()} />}
      </div>
      <VerdictLine verdict={check0?.verdict ?? null} stale={check0?.stale} boxRef={verdictBox} />
      {!right && <HintList hints={ex.hints} shown={w.run.hints} announce={env.announce} />}
    </form>
  );
}
const FRESH_TYPE: TypeWork = { text: "" };

// ---- Break the rule ------------------------------------------------------------------

interface BreakWork {
  property: Property | "";
  term: string;
}
const FRESH_BREAK: BreakWork = { property: "", term: "" };
const readBreak = (d: unknown): BreakWork | null => {
  const r = d as Record<string, unknown> | null;
  const t = text(r?.term);
  return t === null ? null : { term: t, property: r?.property === "progress" || r?.property === "preservation" ? r.property : "" };
};

export function BreakExercise({ ex, env }: { ex: Of<"break">; env: ExerciseEnv }) {
  const cmp = useMemo(() => ruleComparison(ex.variant), [ex.variant]);
  const ops = exerciseLang(ex);
  const uid = useId();
  const w = useWork<BreakWork>(env, ex.id, draftKeys.work(env.sectionId, ex.id), FRESH_BREAK, readBreak);
  const { property, term } = w.work;
  const last = lastCheck(w.checked, readBreak, w.work, (a) => gradeBreak(ex.variant, a.property || null, a.term));
  const box = useRef<HTMLFormElement | null>(null);
  const verdictBox = useRef<HTMLParagraphElement | null>(null);
  const prompt = ex.prompt ?? BREAK_PROMPT;

  useAskSource(env.ask, ex.id, () => ({ quote: `${ex.title}. ${prompt}${cmp ? ` ${cmp.variant.description}` : ""}`, exercise: breakContext(ex, property || null, term, last) }));

  if (!cmp || !ops) return <p className="notice">This exercise is not available.</p>;
  const check = () => {
    const g = gradeBreak(ex.variant, property || null, term);
    flushSync(() => w.judge(w.work, outcomeOf(g)));
    env.announce(spoken(g));
    verdictBox.current?.focus({ preventScroll: true });
  };
  const right = stillRight(last);
  return (
    <form
      className="exercise-body"
      ref={box}
      onSubmit={(e) => {
        e.preventDefault();
        check();
      }}
    >
      <p className="exercise-prompt" data-select>
        <Prose text={prompt} />
      </p>
      <RuleToggle cmp={cmp} uid={uid} explore announce={env.announce} />
      <BreakFields uid={uid} ops={ops} property={property} term={term} onProperty={(p) => w.set({ ...w.work, property: p })} onTerm={(t) => w.set({ ...w.work, term: t })} scope={box} />
      <Actions
        done={w.run.done}
        onAgain={() => {
          flushSync(() => w.reset());
          focusFirst(box.current);
        }}
        hint={!right && <HintButton shown={w.run.hints} onMore={() => w.hint()} />}
      />
      <VerdictLine verdict={last?.verdict ?? null} stale={last?.stale} boxRef={verdictBox} />
      {!right && <HintList hints={ex.hints} shown={w.run.hints} announce={env.announce} />}
    </form>
  );
}

// ---- Short answer ---------------------------------------------------------------------

export function ShortExercise({ ex, env }: { ex: Of<"short">; env: ExerciseEnv }) {
  const ops = exerciseLang(ex);
  const uid = useId();
  const w = useWork<string>(env, ex.id, draftKeys.work(env.sectionId, ex.id), "", text);
  const last = lastCheck(w.checked, text, w.work, (a) => gradeShort(ex.check, a));
  const box = useRef<HTMLFormElement | null>(null);
  const verdictBox = useRef<HTMLParagraphElement | null>(null);

  useAskSource(env.ask, ex.id, () => ({ quote: `${ex.title}. ${ex.prompt}`, exercise: shortContext(ex, w.work, last) }));

  const check = () => {
    const g = gradeShort(ex.check, w.work);
    flushSync(() => w.judge(w.work, outcomeOf(g)));
    env.announce(spoken(g));
    verdictBox.current?.focus({ preventScroll: true });
  };
  const right = stillRight(last);
  return (
    <form
      className="exercise-body"
      ref={box}
      onSubmit={(e) => {
        e.preventDefault();
        check();
      }}
    >
      <p className="exercise-prompt" data-select>
        <Prose text={ex.prompt} />
      </p>
      <ShortField uid={uid} ex={ex} ops={ops} value={w.work} onChange={(t) => w.set(t)} scope={box} />
      <Actions
        done={w.run.done}
        onAgain={() => {
          flushSync(() => w.reset());
          focusFirst(box.current);
        }}
        hint={!right && <HintButton shown={w.run.hints} onMore={() => w.hint()} />}
      />
      <VerdictLine verdict={last?.verdict ?? null} stale={last?.stale} boxRef={verdictBox} />
      {!right && <HintList hints={ex.hints} shown={w.run.hints} announce={env.announce} />}
    </form>
  );
}
