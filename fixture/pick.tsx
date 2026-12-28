// A kind of exercise that a course brings itself: one of several answers is
// right. It is the worked example of the README, and it uses nothing but the
// kit's front door.
import { useId, useRef } from "react";
import { flushSync } from "react-dom";
import { Choices, defineKind, draftKeys, HintButton, HintList, lastCheck, outcomeOf, Prose, stillRight, useAskSource, useWork, VerdictLine, verdictText, type ExamItemProps, type ExerciseEnv, type ExerciseOf, type Graded, type SubjectPlugin } from "../src/index";

// In a course these two modules are "@jobitaki/course-kit/types" and "@jobitaki/course-kit/plugin".
declare module "../src/course/types" {
  interface ExerciseKinds {
    /** One of the options is right, and every wrong one says why it is not. */
    pick: ExerciseBase & { kind: "pick"; prompt: string; options: readonly { text: string; /** Why it is wrong. Left out for the right one. */ why?: string }[]; hints: Hints };
  }
}
declare module "../src/course/plugin" {
  interface ExamAnswers {
    pick: { kind: "pick"; at: string };
  }
}
type Pick = ExerciseOf<"pick">;

/** The checker. The work is the number of the option, as text; "" for none yet. */
const parse = (ex: Pick) => (d: unknown): string | null => (typeof d === "string" && (d === "" || !!ex.options[Number(d)]) ? d : null);
const right = (ex: Pick): string => ex.options.find((o) => o.why === undefined)?.text ?? "";
function grade(ex: Pick, at: string): Graded {
  const o = at === "" ? undefined : ex.options[Number(at)];
  if (!o) return { ok: false, pending: true, message: "Pick an answer first." };
  return o.why === undefined ? { ok: true, message: "That is the one." } : { ok: false, message: o.why };
}

const Options = ({ ex, at, onPick }: { ex: Pick; at: string; onPick: (at: string) => void }) => (
  <Choices label="Answers" options={ex.options.map((o, i) => ({ value: String(i), text: o.text }))} value={at} onPick={onPick} />
);

function PickExercise({ ex, env }: { ex: Pick; env: ExerciseEnv }) {
  const w = useWork<string>(env, ex.id, draftKeys.work(env.sectionId, ex.id), "", parse(ex));
  const last = lastCheck(w.checked, parse(ex), w.work, (a) => grade(ex, a));
  const verdict = useRef<HTMLParagraphElement | null>(null);
  const done = stillRight(last);
  useAskSource(env.ask, ex.id, () => ({
    quote: `${ex.title}. ${ex.prompt}`,
    exercise: {
      finished: done,
      state: `Exercise "${ex.title}" (one answer is right).\n${ex.prompt}\nThe answers: ${ex.options.map((o) => o.text).join("; ")}\nThe student picked: ${ex.options[Number(w.work || -1)]?.text ?? "(nothing yet)"}`,
      verdict: verdictText(last),
      ...(done ? { modelAnswer: right(ex) } : {}),
    },
  }));
  return (
    <form
      className="exercise-body"
      onSubmit={(e) => {
        e.preventDefault();
        const g = grade(ex, w.work);
        flushSync(() => w.judge(w.work, outcomeOf(g)));
        env.announce(g.message);
        verdict.current?.focus({ preventScroll: true });
      }}
    >
      <p className="exercise-prompt" data-select>
        <Prose text={ex.prompt} />
      </p>
      <Options ex={ex} at={w.work} onPick={w.set} />
      <div className="exercise-actions">
        <button type="submit" className="btn btn-primary">
          Check
        </button>
        {w.run.done && (
          <button type="button" className="btn" onClick={w.reset}>
            Start again
          </button>
        )}
        {!done && <HintButton shown={w.run.hints} onMore={() => w.hint()} />}
      </div>
      <VerdictLine verdict={last?.verdict ?? null} stale={last?.stale} boxRef={verdict} />
      {!done && <HintList hints={ex.hints} shown={w.run.hints} announce={env.announce} />}
    </form>
  );
}

function PickItem({ ex, answer, set }: ExamItemProps<"pick">) {
  const id = useId();
  return (
    <div className="exercise-body" id={id}>
      <Options ex={ex} at={answer.at} onPick={(at) => set({ kind: "pick", at })} />
    </div>
  );
}

export const pick: SubjectPlugin = {
  id: "pick",
  kinds: [
    defineKind({
      kind: "pick",
      label: "Pick one",
      Component: PickExercise,
      exam: {
        blank: () => ({ kind: "pick", at: "" }),
        parse: (ex, d, blank) => (typeof d.at === "string" && parse(ex)(d.at) !== null ? { kind: "pick", at: d.at } : blank),
        answered: (a) => a.at !== "",
        grade(ex, a) {
          const o = ex.options[Number(a.at || -1)];
          return o ? { ...grade(ex, a.at), given: o.text } : { none: "(no answer)" };
        },
        model: right,
        prompt: (ex) => ex.prompt,
        View: PickItem,
      },
    }),
  ],
};
