// A section's exercises as a list of cards. In a lesson every card is open;
// on a chapter's practice page they start closed, so the page is a list with
// a mark on each exercise, and open one at a time.
import { PartBoundary } from "../PartBoundary";
import { useDeferredValue, useMemo, useState } from "react";
import { taughtBy } from "../../../course/lookup";
import { kindOf } from "../../../course/kinds";
import { oldHomeOf } from "../../../course/moved";
import type { Exercise, Section } from "../../../course/types";
import { draftKeys } from "../../drafts";
import { pendingArrival } from "../../arrive";
import { placeLeft } from "../../leaving";
import { ExamLockNotice, useExamLock } from "../../examLock";
import { exerciseStatus, practiceProgress, statusLabel } from "../../exercises/status";
import type { AskApi } from "../../useAskHost";
import type { Progress } from "../../useProgress";
import { OtherVersions } from "./OtherVersions";
import type { ExerciseEnv } from "./useWork";

/** The key of the work that was begun when the exercise was in another lesson. */
const oldHome = (sectionId: string, id: string, key: (s: string, x: string) => string): string | undefined => {
  const from = oldHomeOf(sectionId, id);
  return from ? key(from, id) : undefined;
};

/** The working part of an exercise of any kind. Also used by the review queue, which gives it an `env` of its own. */
export function Body({ ex, env }: { ex: Exercise; env: ExerciseEnv }) {
  const { Component } = kindOf(ex);
  return <Component ex={ex} env={env} />;
}

type Props = Parameters<typeof List>[0];
/** Each lesson's exercises are a list of their own, also when one lesson takes the place of another. */
export const ExerciseList = (props: Props) => <List key={props.section.id} {...props} />;

function List({
  unitId,
  section,
  progress,
  announce,
  ask,
  collapsed,
}: {
  unitId: string;
  section: Section;
  progress: Progress;
  announce: (text: string) => void;
  ask: AskApi;
  /** Start with every exercise closed (the practice page). */
  collapsed?: boolean;
}) {
  const saved = practiceProgress(section.id, progress.units[unitId]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const taught = useMemo(() => taughtBy(section.id), [section.id]);
  const env: ExerciseEnv = { unitId, sectionId: section.id, saved, progress, announce, ask, taught };
  const [now] = useState(() => placeLeft() === window.location.hash || pendingArrival() !== null);
  // Getting an exercise ready can take a moment (one with a proof checks its stored proofs), and a lesson may have six of them. So the text of a lesson is
  // shown first and its exercises come a moment later, in small pieces that do not hold up the page. Not where the page is about to
  // go to a place among them, or to a note that hangs on one. Their "?" buttons come with them: until then there is nothing that could be asked about.
  const ready = useDeferredValue(true, !!collapsed || now);
  const lock = useExamLock();
  // During an exam the exercises are closed: they are the questions the exam draws from, and each one checks and hints.
  if (lock) return <ExamLockNotice lock={lock} what="These exercises are" />;
  return (
    <ol className="exercise-list">
      {section.exercises.map((ex, i) => {
        const isOpen = !collapsed || open.has(ex.id);
        const status = exerciseStatus(ex, saved);
        const title = (
          <span>
            <span className="exercise-number">Exercise {i + 1}.</span> {ex.title}
          </span>
        );
        return (
          <li className="exercise" key={ex.id} data-block={ex.id} data-kind={ex.kind} data-status={status}>
            <div className="exercise-head" data-ask-at="">
              <div className="exercise-heading">
                <h3 className="exercise-title">
                  {collapsed ? (
                    <button
                      type="button"
                      className="exercise-toggle"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setOpen((cur) => {
                          const next = new Set(cur);
                          if (!next.delete(ex.id)) next.add(ex.id);
                          return next;
                        })
                      }
                    >
                      {title}
                    </button>
                  ) : (
                    title
                  )}
                </h3>
                <p className="exercise-meta">
                  <span className="exercise-kind">{kindOf(ex).label}</span>
                  {ex.extra && <span className="exercise-extra">Extra practice</span>}
                  <span className={`exercise-mark exercise-${status}`}>{statusLabel(ex, saved)}</span>
                </p>
              </div>
              {isOpen && ready && ask.button(ex.id, `exercise ${i + 1}`)}
            </div>
            {isOpen && (
              <PartBoundary name={`exercise:${ex.id}`}>
                {!kindOf(ex).ownVersions && <OtherVersions base={draftKeys.work(section.id, ex.id)} before={oldHome(section.id, ex.id, draftKeys.work)} announce={announce} />}
                {ready ? (
                  <Body ex={ex} env={env} />
                ) : (
                  <p className="exercise-later" aria-busy="true">
                    Getting this exercise ready…
                  </p>
                )}
              </PartBoundary>
            )}
          </li>
        );
      })}
    </ol>
  );
}
