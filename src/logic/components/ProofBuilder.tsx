// The proof on screen: one place at a time with what is known and what is
// wanted, the moves that can be made there, and the whole proof below as an
// outline or in English. It is used by the exercise and by an exam question;
// what a step counts for is decided by whoever uses it.
import { underStrip } from "../../app/strip";
import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { claimInWords, same, SIMILAR, type ProofReport } from "../../core/logic";
import { casesToRepeat, fillBox, formOf, offers, openDraft, suggested, type Box } from "../form";
import type { Setup } from "../setup";
import { countMoves, getAt, listArg, samePath, type Path } from "../tree";
import { argsInShort, cap, caseName, inWords, leadInShort, moveSummary, moveTitle, placeAtHand, placeName, progressText, show, showing, spellFirst, stepAt } from "../words";
import { dropAside, dropLost, goTo, keptFor, placeOf, putAway, redo, removeStep, reopened, undo, type ProofWork, type StepCheck, type Submitted } from "../work";
import { Prose } from "../../app/components/Prose";
import { ProofTools } from "./ProofTools";
import { keepVisible, spoken, VerdictLine } from "../../app/components/exercises/parts";
import { activeBox, MoveForm, type PartsFrom } from "./MoveForm";
import { FactMoves, MovePicker } from "./MovePicker";
import { EnglishProof, inEnglish, KnowView, Outline, WantView } from "./ProofViews";

const plainText = (s: string): string => s.replace(/`/g, "");

/** The claim, in signs and in words, with what may be cited. */
export function ClaimView({ setup }: { setup: Setup }) {
  const p = setup.problem;
  const english = p.state.givens.length ? claimInWords(p) : inWords(p, p.state.goal);
  const lemmas = [...p.lemmas.values()].filter((l) => setup.claim.lemmas?.some((x) => x.name === l.name));
  return (
    <div className="claim" data-select>
      <h4 className="pstate-title">To prove</h4>
      {p.state.givens.length > 0 && (
        <p>
          If you know{" "}
          {p.state.givens.map((g, i) => (
            <span key={g.name}>
              {i > 0 && ", "}
              <code className="code-long">{show(p, g.statement)}</code>
            </span>
          ))}
          , show:
        </p>
      )}
      <p className="claim-goal">
        <code className="code-long">{show(p, p.state.goal)}</code>
      </p>
      {english && (
        <p className="claim-english">
          <Prose text={english} />
        </p>
      )}
      {lemmas.length > 0 && (
        <details className="claim-lemmas">
          <summary>Earlier results you may use ({lemmas.length})</summary>
          <ul>
            {lemmas.map((l) => (
              <li key={l.name}>
                <strong>{l.name}</strong>: <code className="code-long">{show(p, l.statement)}</code>
                <br />
                <Prose text={inEnglish(p, l.statement)} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function ProofBuilder({
  setup,
  work,
  report,
  exam,
  taught,
  lesson,
  onWork,
  onSubmit,
  check,
  announce,
  scope,
  blockId,
  ask,
  hint,
  hintList,
  whenProved,
}: {
  setup: Setup;
  work: ProofWork;
  report: ProofReport;
  /** Nothing is said about whether a step works. */
  exam?: boolean;
  /** The moves that the exercise's own lesson teaches: where they fit, they are among the first. */
  taught?: readonly string[];
  /** The id of that lesson, whose cards the Tools panel puts first. */
  lesson?: string;
  /** Moving about, filling in, undoing: nothing of it is judged. */
  onWork: (next: ProofWork) => void;
  /** Puts the step being filled in to the checker and into the proof. Has written the new work when it returns. */
  onSubmit: () => Submitted | null;
  check: StepCheck | null;
  announce: (text: string) => void;
  scope: RefObject<HTMLDivElement | null>;
  blockId?: (path: Path) => string | null;
  ask?: (id: string, what: string) => ReactNode;
  hint?: ReactNode;
  hintList?: ReactNode;
  /** Stands above everything else once the proof is complete. */
  whenProved?: ReactNode;
}) {
  const p = setup.problem;
  const at = placeOf(report, work.at);
  const atKey = at?.join(".") ?? "none";
  const place = at && stepAt(report, at);
  const node = at ? getAt(work.tree, at) : null;
  const draft = work.draft;
  /** The page has closed this place by itself: there is no step to make here, only something to read. */
  const closed = !!place?.auto && !node && !draft;
  const [view, setView] = useState<"outline" | "english">("outline");
  const [active, setActive] = useState<string | null>(null);
  const [from, setFrom] = useState<PartsFrom>("all");
  /** The given whose moves are asked for. */
  const [about, setAbout] = useState<string | null>(null);
  const verdictBox = useRef<HTMLParagraphElement | null>(null);
  const formBox = useRef<HTMLFormElement | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const earlier = useMemo(() => (at ? casesToRepeat(report, at, exam) : []), [report, atKey, exam]);
  const boxes = useMemo(() => (place && draft ? formOf(p, place.state, draft.move, draft.args, earlier) : []), [p, place, draft, earlier]);
  const list = useMemo(() => (place ? offers(p, place.state, earlier).filter((o) => o.id !== SIMILAR) : []), [p, place, earlier]);
  const forFact = useMemo(() => (place && about ? offers(p, place.state, [], about) : []), [p, place, about]);
  const now = draft && activeBox(boxes, draft.args, active);
  const fresh = useMemo(() => {
    const above = at?.length ? stepAt(report, at.slice(0, -1)) : null;
    return new Set(above && place ? place.state.givens.filter((g) => !above.state.givens.some((h) => h.name === g.name && same(h.statement, g.statement))).map((g) => g.name) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, atKey, place]);
  const first = useMemo(() => (place && !exam ? suggested(p, place.state, list, fresh, taught) : []), [p, place, exam, list, fresh, taught]);

  const el = (sel: string) => scope.current?.querySelector<HTMLElement>(sel) ?? null;
  /** The room the bar at the top takes (two lines on a phone): what is brought into view must not hide under it. */
  const underBar = () => (el(".proof-bar")?.offsetHeight ?? 56) + 16;
  const focusOn = (target: HTMLElement | null) => {
    target?.focus({ preventScroll: true });
    keepVisible(target, underBar());
  };
  /** What is on the page is always the last state drawn, so this can be asked right after a change. */
  const whereNow = useRef<() => string>(() => "");
  whereNow.current = () => (place && at ? `Now at ${plainText(placeName(p, report, at))}. You want: ${plainText(inEnglish(p, place.state.goal))}` : "");
  const calm = () => {
    setActive(null);
    setFrom("all");
    setAbout(null);
  };
  /**
   * After a change the focus goes to the place that is open now (or to the
   * end). Unless all of it down to the first moves is in view already, it is
   * moved up to right under the bar, so that a step needs no scrolling. Where
   * even that is not enough, on a phone, what is wanted and the first moves
   * come into view, with what is new right above them.
   */
  const toPlace = () => {
    const title = el("[data-place]");
    if (!title) return focusOn(el("[data-proof-done]"));
    title.focus({ preventScroll: true });
    const moves = scope.current?.querySelectorAll("[data-suggested] .move");
    const end = moves?.[Math.min(2, moves.length - 1)] ?? el(".move-form button[type=submit]") ?? el(".want") ?? title;
    const top = title.getBoundingClientRect().top;
    const room = window.visualViewport?.height ?? window.innerHeight;
    const bottom = end.getBoundingClientRect().bottom;
    const under = underStrip() + underBar();
    if (top >= under && bottom <= room) return;
    const want = (el(".want") ?? title).getBoundingClientRect().top;
    // Where that is all the room there is, what is wanted goes up to the very edge of the bar.
    window.scrollBy(0, Math.max(top - under, Math.min(bottom + 8 - room, want - under + 14)));
  };
  const go = (next: ProofWork, words = "") => {
    flushSync(() => {
      calm();
      onWork(reopened(p, next));
    });
    announce(`${words} ${whereNow.current()}`.trim());
    toPlace();
  };
  const open = (move: string, args?: ProofWork["draft"]) => {
    flushSync(() => {
      calm();
      onWork({ ...work, at, draft: args ?? (about ? null : keptFor(work, at!, move)) ?? openDraft(p, place!.state, move, about ?? undefined, !exam) });
    });
    const called = showing(p, place!.state, about ? { given: about } : args?.args);
    announce(plainText(`${moveTitle(move, called)}. ${moveSummary(move, called)}`));
    focusOn(el("[data-move-form]"));
  };
  const close = () => {
    flushSync(() => {
      calm();
      onWork(node ? { ...work, draft: null } : putAway({ ...work, at }, at, false));
    });
    focusOn(el("[data-picker-title]") ?? el("[data-place]"));
  };
  const useFact = (b: Box, value: string) => {
    if (!b.options?.some((o) => o.value === value)) return;
    onWork({ ...work, at, draft: { move: draft!.move, args: fillBox(draft!.args, b, value) } });
    // The next tap goes to the next box that is still empty.
    setActive(null);
    announce(`${plainText(b.label)}: ${value === "goal" ? "what you want" : value}.`);
  };
  const tap = (what: { given: string } | "goal") => {
    if (!draft) {
      if (what === "goal") return;
      const next = about === what.given ? null : what.given;
      flushSync(() => setAbout(next));
      keepVisible(el("[data-fact-moves]"), underBar());
      announce(next ? `Showing what you can do with ${next}.` : `Closed what you can do with ${what.given}.`);
      return;
    }
    if (now?.kind === "given") useFact(now, what === "goal" ? "goal" : what.given);
    else if (now) setFrom(what);
  };
  const submitStep = () => {
    let done: Submitted | null = null;
    flushSync(() => {
      done = onSubmit();
    });
    const d = done as Submitted | null;
    if (!d) return;
    if (d.work.tree !== work.tree) {
      flushSync(calm);
      announce(!exam && d.outcome === "right" ? "Correct. The proof is complete: nothing is left to show." : `${exam ? "The step is in your proof." : spoken(d.graded)} ${whereNow.current()}`);
      const end = !exam && d.outcome === "right" ? el("[data-proof-done]") : null;
      if (end) focusOn(end);
      else toPlace();
      return;
    }
    announce(spoken(d.graded));
    verdictBox.current?.focus({ preventScroll: true });
    keepVisible(verdictBox.current, underBar());
  };

  const similar = !closed && !draft && !node && earlier.length > 0 && (!p.moves || p.moves.has(SIMILAR));
  const picked = new Set(draft ? Object.values(draft.args).flatMap((x) => (typeof x === "boolean" ? [] : listArg(x))) : about ? [about] : []);
  const tapHelp = !draft ? "Tap one to see what you can do with it." : now?.kind === "given" ? "Tap one to fill it in." : now ? "Tap one to take a part of it." : undefined;
  const id = at ? blockId?.(at) : null;
  const canTap = !closed && (!!draft || !node);
  const firstOpen = report.open[0];

  return (
    <>
      <div className="proof-bar" role="group" aria-label="Your proof so far">
        <p className="proof-progress">{exam ? stepCount(countMoves(work.tree)) : progressText(report, work.tree)}</p>
        <span className="proof-bar-buttons">
          {!exam && <ProofTools place={placeAtHand(p, place?.state ?? p.state, earlier.length > 0, { lesson, first })} />}
          <button type="button" className="btn btn-small" disabled={work.past.length === 0} onClick={() => go(undo(work), "The last change is taken back.")}>
            Undo
          </button>
          <button type="button" className="btn btn-small" disabled={work.future.length === 0} onClick={() => go(redo(work), "The change is made again.")}>
            Redo
          </button>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              el("[data-whole]")?.scrollIntoView({ block: "start" });
              el("[data-whole]")?.focus({ preventScroll: true });
            }}
          >
            Whole proof
          </button>
        </span>
      </div>
      {report.open.length === 0 && whenProved}
      {place && at && (
        <div className="place-room">
        <div className="place" data-block={id ?? undefined}>
          <div className="place-head" data-ask-at="">
            <h4 className="place-title" data-place={at.join(".")} tabIndex={-1}>
              <Prose text={cap(placeName(p, report, at))} />
            </h4>
            {id && ask?.(id, plainText(placeName(p, report, at)))}
          </div>
          {place.lead && leadInShort(place.lead) && (
            <p className="place-lead" data-select>
              <Prose text={leadInShort(place.lead)} />
            </p>
          )}
          {!draft && check?.about === "accepted" && !exam && <VerdictLine verdict={check.verdict} />}
          <div className="place-cols">
          <KnowView
            key={`know ${atKey}`}
            problem={p}
            state={place.state}
            tap={canTap ? (name) => tap({ given: name }) : undefined}
            picked={picked}
            fresh={fresh}
            tapHelp={canTap ? tapHelp : undefined}
            under={(name) => (!draft && !node && about === name ? <FactMoves name={name} at={showing(p, place.state, { given: name })} offers={forFact} note={spellFirst(p, place.state.givens.find((g) => g.name === name)!.statement)} onPick={(m) => open(m)} plain={exam} /> : null)}
          />
          <div className="place-work">
          <WantView problem={p} state={place.state} tap={canTap && !!draft && !!now && (now.kind !== "given" || !!now.options?.some((o) => o.value === "goal")) ? () => tap("goal") : undefined} />
          {similar && (
            <div className="similar-offer">
              <p>Does this go just like an earlier case?</p>
                {earlier.map((c) => (
                  <button type="button" key={c.key} className="btn btn-small" data-similar={c.key} onClick={() => open(SIMILAR, { move: SIMILAR, args: { to: c.to } })}>
                    <span>
                      Like <Prose text={caseName(p, c.key)} />
                    </span>
                  </button>
                ))}
            </div>
          )}
          {node && !draft && (
            <div className={`place-done${place.status === "wrong" && !exam ? " place-wrong" : ""}`} data-step-done="">
              <p>
                <span className="fact-from">{node.given ? "The step here (already made)" : "Your step here"}</span>
                <strong>{moveTitle(node.move, showing(p, place.state, node.args))}</strong>
                {argsInShort(node.move, node.args) && (
                  <>
                    {": "}
                    <Prose text={argsInShort(node.move, node.args)} />
                  </>
                )}
              </p>
              {place.say && (
                <p data-select>
                  <Prose text={place.say} />
                </p>
              )}
              {place.status !== "done" && (
                <p className="place-problem" data-select>
                  {exam ? (
                    "No next place can be worked out from this step."
                  ) : (
                    <>
                      <strong>This step does not work now.</strong> <Prose text={place.problem?.message ?? ""} />
                      {countMoves(node) > 1 && " The steps after it are kept, and wait until it does."}
                    </>
                  )}
                </p>
              )}
              {node.lost && !exam && (
                <div className="place-lost">
                  <p>An earlier step was changed, and what this step names is no longer there:</p>
                  <ul>
                    {node.lost.map((l) => (
                      <li key={`${l.kind}${l.name}`}>
                        <code>{l.name}</code> was {l.kind === "given" ? <code className="code-long">{l.was}</code> : `a ${p.theory.sorts.get(l.was)?.one ?? l.was}`}
                      </li>
                    ))}
                  </ul>
                  {place.status === "done" && (
                    <button type="button" className="btn" onClick={() => go(dropLost(work, at), "The step stays as it is.")}>
                      It is fine as it is
                    </button>
                  )}
                </div>
              )}
              {node.aside && (
                <div className="place-lost">
                  <p>
                    Some steps from before this step was changed have no place now. They come back when their case does, or if you undo.
                  </p>
                  <button type="button" className="btn" onClick={() => go(dropAside(work, at), "The old steps are gone.")}>
                    Throw them away
                  </button>
                </div>
              )}
              {!node.given && (
                <div className="exercise-actions">
                  <button type="button" className="btn" onClick={() => open(node.move, { move: node.move, args: node.args })}>
                    Change this step
                  </button>
                  <button type="button" className="btn" onClick={() => go(removeStep(work, at), "The step is taken out. Undo brings it back.")}>
                    Take it out{countMoves(node) > 1 ? ` (with the ${countMoves(node) - 1} after it)` : ""}
                  </button>
                </div>
              )}
              {firstOpen && !samePath(firstOpen.path, at) && (
                <div className="exercise-actions">
                  <button type="button" className="btn btn-primary" onClick={() => go(goTo(work, firstOpen.path))}>
                    Go to the first open place
                  </button>
                </div>
              )}
            </div>
          )}
          {closed && (
            <div className="place-done" data-step-done="">
              <p>
                <strong>The page closes this by itself.</strong> <Prose text={place.say ?? ""} />
              </p>
              {firstOpen && (
                <div className="exercise-actions">
                  <button type="button" className="btn btn-primary" onClick={() => go(goTo(work, firstOpen.path))}>
                    Go to the first open place
                  </button>
                </div>
              )}
            </div>
          )}
          {!node && !draft && !closed && <MovePicker key={`moves ${atKey}`} offers={list} first={first} at={showing(p, place.state)} onPick={(m) => open(m)} plain={exam} />}
          {draft && (
            <form
              className="move-form"
              ref={formBox}
              data-move-form={draft.move}
              tabIndex={-1}
              aria-label={moveTitle(draft.move, showing(p, place.state, draft.args))}
              onSubmit={(e) => {
                e.preventDefault();
                submitStep();
              }}
            >
              <div>
                <h5 className="move-title">{moveTitle(draft.move, showing(p, place.state, draft.args))}</h5>
                <p className="move-summary">
                  <Prose text={moveSummary(draft.move, showing(p, place.state, draft.args))} />
                </p>
              </div>
              <MoveForm
                problem={p}
                state={place.state}
                boxes={boxes}
                args={draft.args}
                active={now}
                from={from}
                onArgs={(args) => onWork({ ...work, at, draft: { move: draft.move, args } })}
                onActive={setActive}
                onFact={useFact}
                plain={exam}
                scope={formBox}
              />
              {node && countMoves(node) > 1 && <p className="symbol-help">The steps after this one are kept wherever they still have a place.</p>}
              <div className="exercise-actions move-submit">
                <button type="submit" className="btn btn-primary">
                  Do this step
                </button>
                <button type="button" className="btn" onClick={close}>
                  {node ? "Leave it as it was" : "Another move"}
                </button>
              </div>
              {check?.about === "current" && <VerdictLine verdict={check.verdict} stale={check.stale} boxRef={verdictBox} />}
            </form>
          )}
          {hintList}
          {hint && <div className="exercise-actions">{hint}</div>}
          </div>
          </div>
        </div>
        </div>
      )}
      <section className="whole" data-whole="" tabIndex={-1} aria-label="The whole proof">
        <div className="whole-head">
          <h4 className="pstate-title">The whole proof</h4>
          <div className="segmented" role="group" aria-label="How to show the proof">
            {(["outline", "english"] as const).map((v) => (
              <button type="button" key={v} className="btn segment" aria-pressed={view === v} data-view={v} onClick={() => setView(v)}>
                {v === "outline" ? "Outline" : "In English"}
              </button>
            ))}
          </div>
        </div>
        {view === "outline" ? (
          <Outline problem={p} report={report} tree={work.tree} at={at} onGo={(path) => go(goTo(work, path))} blockId={(path) => (at && samePath(at, path) ? null : (blockId?.(path) ?? null))} ask={ask} plain={exam} />
        ) : (
          <EnglishProof problem={p} report={report} plain={exam} />
        )}
      </section>
    </>
  );
}

const stepCount = (n: number): string => `${n} ${n === 1 ? "step" : "steps"} so far`;
