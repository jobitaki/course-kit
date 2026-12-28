// Ways to look at a proof: the state at a place, the outline of the whole,
// and the proof in English.
import { Fragment, useState, type ReactNode } from "react";
import { englishStatement, proofParagraphs, type Problem, type ProofReport, type ProofState } from "../../core/logic";
import { getAt, pathKey, samePath, type Path, type PNode } from "../tree";
import { argsInShort, cap, inWords, moveTitle, showing, outline, show, type Block, type Row } from "../words";
import { Prose } from "../../app/components/Prose";

const FROM: Partial<Record<ProofState["givens"][number]["from"], string>> = { hypothesis: "induction hypothesis" };
export const inEnglish = (p: Problem, f: ProofState["goal"]): string => `${cap(englishStatement(p.theory, f))}.`;

/** One statement: a button when it can be tapped. */
function Fact({ onTap, name, pressed, children, className }: { onTap?: () => void; name?: string; pressed?: boolean; children: ReactNode; className: string }) {
  if (!onTap)
    return (
      <div className={`fact ${className}`} data-given={name} data-select>
        {children}
      </div>
    );
  return (
    // Keeping the press from moving the focus leaves the cursor, and the on-screen keyboard, where they are.
    <button type="button" className={`fact ${className}`} aria-pressed={pressed} data-given={name} onPointerDown={(e) => e.preventDefault()} onClick={onTap}>
      {children}
    </button>
  );
}

/** Up to this many facts are always shown; beyond it the older ones are folded away. */
const FEW = 4;

/** What is known at a place. What the last step brought in, hypotheses and what is in use stay in sight; older facts can be opened. */
export function KnowView({
  problem,
  state,
  tap,
  picked,
  fresh,
  tapHelp,
  under,
}: {
  problem: Problem;
  state: ProofState;
  /** A tap on a fact, by its name. Without it nothing can be tapped. */
  tap?: (name: string) => void;
  /** The facts that the step being filled in names, or whose moves are showing. */
  picked?: ReadonlySet<string>;
  /** The names that the last step brought in. */
  fresh?: ReadonlySet<string>;
  tapHelp?: string;
  /** What stands right under a fact: the moves for it. */
  under?: (name: string) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const stays = (g: ProofState["givens"][number]) => !!fresh?.has(g.name) || !!picked?.has(g.name) || g.from === "hypothesis" || g.statement.tag === "false";
  const older = state.givens.length > FEW ? state.givens.filter((g) => !stays(g)) : [];
  // Folding one line away for a button of the same height would gain nothing.
  const folds = older.length > 1;
  const hidden = folds && !all ? new Set(older.map((g) => g.name)) : null;
  return (
    <section className="know" aria-label="You know">
      <h5 className="pstate-title">You know</h5>
      {state.vars.length === 0 && state.givens.length === 0 && <p className="pstate-none">Nothing yet.</p>}
      {state.vars.length > 0 && (
        <p className="pstate-vars" data-select>
          {varsBySort(state).map(([sort, names], i) => {
            const s = problem.theory.sorts.get(sort);
            return (
              <Fragment key={sort}>
                {i > 0 && "; "}
                {names.map((x, j) => (
                  <Fragment key={x}>
                    {j > 0 && ", "}
                    <code>{x}</code>
                  </Fragment>
                ))}
                {names.length > 1 ? ` are ${s?.many ?? sort}` : ` is a ${s?.one ?? sort}`}
              </Fragment>
            );
          })}
          .
        </p>
      )}
      {tapHelp && state.givens.length > 0 && <p className="symbol-help">{tapHelp}</p>}
      {state.givens.length > 0 && (
        <ul className="facts">
          {state.givens
            .filter((g) => !hidden?.has(g.name))
            .map((g) => {
              const tags = [FROM[g.from], fresh?.has(g.name) ? "new" : ""].filter(Boolean).join(", ");
              return (
                <li key={g.name}>
                  <Fact onTap={tap && (() => tap(g.name))} name={g.name} pressed={!!picked?.has(g.name)} className="">
                    <span className="fact-name">{g.name}</span>
                    <span className="fact-text">
                      <code className="code-long">{show(problem, g.statement)}</code>
                      {tags && <span className="fact-tag">{tags}</span>}
                    </span>
                  </Fact>
                  {under?.(g.name)}
                </li>
              );
            })}
        </ul>
      )}
      {folds && (
        <button type="button" className="btn btn-quiet btn-small know-more" data-more-known="" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : `${older.length} more things you know`}
        </button>
      )}
    </section>
  );
}
const varsBySort = (s: ProofState): [string, string[]][] => {
  const out = new Map<string, string[]>();
  for (const x of s.vars) out.set(x.sort, [...(out.get(x.sort) ?? []), x.name]);
  return [...out];
};

export function WantView({ problem, state, tap }: { problem: Problem; state: ProofState; tap?: () => void }) {
  const english = inWords(problem, state.goal);
  return (
    <section className="want" aria-label="You want">
      <h5 className="pstate-title">You want</h5>
      <Fact onTap={tap} className="fact-goal">
        <span className="fact-text">
          <code className="code-long">{show(problem, state.goal)}</code>
        </span>
      </Fact>
      {english && (
        <p className="pstate-english" data-select>
          <Prose text={english} />
        </p>
      )}
    </section>
  );
}

/** What is known and what is wanted at a place, to read. */
export function StateView({ problem, state, fresh }: { problem: Problem; state: ProofState; fresh?: ReadonlySet<string> }) {
  return (
    <div className="pstate">
      <KnowView problem={problem} state={state} fresh={fresh} />
      <WantView problem={problem} state={state} />
    </div>
  );
}

const MARK = { done: "✓", open: "○", wrong: "!", waiting: "…" } as const;
const STATUS = { done: "done", open: "still open", wrong: "does not work", waiting: "waits for the step above it" } as const;

export function Outline({
  problem,
  report,
  tree,
  at,
  onGo,
  blockId,
  ask,
  plain,
}: {
  problem: Problem;
  report: ProofReport;
  tree: PNode | null;
  at: Path | null;
  onGo?: (path: number[]) => void;
  /** The id a step's "?" hangs on; null for a step that has its "?" elsewhere. */
  blockId?: (path: Path) => string | null;
  ask?: (id: string, what: string) => ReactNode;
  /** In an exam: nothing says whether a step works or a case is done, only how many steps there are. */
  plain?: boolean;
}) {
  // Finished cases start closed, so that a long proof stays short; the one being worked on is open.
  // What the student has opened or closed stays so, also when a step inside it is gone to.
  const [said, setSaid] = useState<ReadonlyMap<string, boolean>>(new Map());
  const row = ({ path, step }: Row, n: number) => {
    const node = getAt(tree, path);
    const here = !!at && samePath(at, path);
    const id = step ? (blockId?.(path) ?? null) : null;
    const real = step ? step.status : "waiting";
    const status = plain && real === "wrong" ? "open" : real;
    const short = node ? argsInShort(node.move, node.args) : "";
    const inside = (
      <>
        <span className={`ostep-mark ostep-${status}`} aria-hidden="true">
          {plain && node ? "·" : MARK[status]}
        </span>
        <span className="ostep-text">
          <span className="ostep-n">{n}.</span> {node ? moveTitle(node.move, step ? showing(problem, step.state, node.args) : undefined) : step?.auto ? "Nothing left to show" : "Still to do"}
          {short && (
            <>
              {": "}
              <Prose text={short} />
            </>
          )}
          {!(plain && node) && <span className={status === "waiting" || status === "wrong" ? "ostep-note" : "sr-only"}> ({STATUS[status]})</span>}
          {node?.lost && !plain && <span className="ostep-note"> (a name in it has lost its meaning)</span>}
        </span>
      </>
    );
    return (
      <li key={pathKey(path)} className="ostep" data-block={id ?? undefined} data-step={pathKey(path)} data-status={status}>
        {onGo && step ? (
          <button type="button" className="ostep-go" aria-current={here ? "step" : undefined} onClick={() => onGo(path)}>
            {inside}
          </button>
        ) : (
          <div className="ostep-go">{inside}</div>
        )}
        {id && ask?.(id, `step ${n}`)}
      </li>
    );
  };
  const block = (b: Block, key: string): ReactNode => (
    <Fragment key={key}>
      <ol className="osteps">{b.rows.map((s, i) => row(s, i + 1))}</ol>
      {b.cases.length > 0 && (
        <ul className="ocases">
          {b.cases.map((c) => {
            const k = pathKey(c.path);
            const inside = !!at && c.path.every((x, i) => x === at[i]);
            // In an exam a finished case does not close by itself either: that would say that it is finished.
            const byDefault = inside || ((plain || !c.done) && c.moves > 0);
            const open = said.get(k) ?? byDefault;
            return (
              <li key={k} className="ocase" data-case={c.name.replace(/`/g, "")} data-done={c.done && !plain ? "" : undefined} data-todo={!c.done && !c.moves && !plain ? "" : undefined}>
                <button type="button" className="ocase-head" aria-expanded={open} onClick={() => setSaid(new Map(said).set(k, !open))}>
                  <span className="ocase-name">
                    <Prose text={cap(c.name)} />
                  </span>
                  <span className="ocase-state">{c.done && !plain ? "✓ done" : c.moves ? `${c.moves} ${c.moves === 1 ? "step" : "steps"}${plain ? "" : " so far"}` : plain ? "no steps yet" : "○ still to do"}</span>
                </button>
                {open && <div className="ocase-body">{block(c.block, k)}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </Fragment>
  );
  return <div className="outline">{block(outline(problem, report.root, tree), "root")}</div>;
}

/** A text of a proof without what the checker thinks of it. */
export const withoutVerdict = (text: string): string =>
  text.replace(/\[This step does not work: [\s\S]*\]/, "[Nothing follows from the last step yet.]").replace(/^Every (part is shown|case is covered), so the proof is complete\.$/, "");

/** The proof so far as a text. */
export function EnglishProof({ problem, report, plain }: { problem: Problem; report: ProofReport; plain?: boolean }) {
  // An exam does not say which step fails, nor that the proof is complete.
  const text = proofParagraphs(problem, report, !plain).filter((x) => !plain || withoutVerdict(x.text));
  return (
    <div className="proof-text" data-select>
      {text.map((x, i) => (
        <p key={i} style={{ marginLeft: `${Math.min(x.level, 4) * 14}px` }} data-open={x.open ? "" : undefined}>
          {i === 0 && <em>Proof. </em>}
          <Prose text={plain ? withoutVerdict(x.text) : x.text} />
        </p>
      ))}
    </div>
  );
}
