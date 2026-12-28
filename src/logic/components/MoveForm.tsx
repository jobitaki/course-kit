// The boxes of one move. A fact is filled in by tapping it, under its box or
// under "You know", a term by tapping a part of a statement; typing is always
// possible too. Tapping never brings up the on-screen keyboard.
import { useEffect, useId, useMemo, useRef, type RefObject } from "react";
import type { Formula, Problem, ProofState } from "../../core/logic";
import { boxValue, fillBox, partsOf, symbolsFor, type Box, type Option } from "../form";
import { listArg, type Args } from "../tree";
import { Prose } from "../../app/components/Prose";
import { fillField, putInto, SymbolBar, TermInput } from "../../app/components/exercises/parts";

/** Which statement the parts on offer are taken from: a given by its name, the goal, or everything. */
export type PartsFrom = { given: string } | "goal" | "all";

/**
 * The box that a tap under "You know" fills: the one last used, or else the
 * first that is still empty. A term that the facts settle waits for them.
 */
export function activeBox(boxes: readonly Box[], args: Args, active: string | null): Box | null {
  const can = boxes.filter((b) => b.kind === "given" || b.kind === "term" || b.kind === "statement");
  return can.find((b) => b.id === active) ?? can.find((b) => !boxValue(args, b) && !(b.kind === "term" && b.optional && can.some((x) => x.kind === "given" && x.name === "facts" && !x.arithmetic && !boxValue(args, x)))) ?? can[0] ?? null;
}

/** So many facts stand as buttons under their box. All of them are in the menu. */
const MOST_FACTS = 6;
/** The facts to tap for a box: those of the shape it wants first. In an exam they stay in the order they came in. */
export function factsToTap(b: Box, plain?: boolean): Option[] {
  const all = b.options ?? [];
  const order = plain ? all : [...all.filter((o) => o.likely), ...all.filter((o) => !o.likely)];
  return order.slice(0, MOST_FACTS);
}

const oneLine = (o: { text: string; code?: string }): string => [o.text, o.code].filter(Boolean).join(o.text.endsWith(":") ? " " : ":  ");

export function MoveForm({
  problem,
  state,
  boxes,
  args,
  active,
  from,
  onArgs,
  onActive,
  onFact,
  plain,
  scope,
}: {
  problem: Problem;
  state: ProofState;
  boxes: readonly Box[];
  args: Args;
  active: Box | null;
  from: PartsFrom;
  onArgs: (args: Args) => void;
  onActive: (id: string) => void;
  /** A fact was tapped for a box. */
  onFact: (b: Box, value: string) => void;
  /** In an exam: the facts are not sorted by their shape. */
  plain?: boolean;
  scope: RefObject<HTMLElement | null>;
}) {
  const uid = useId();
  const kind = boxes.some((b) => b.kind === "statement") ? "statement" : boxes.some((b) => b.kind === "term") ? "term" : null;
  const symbols = useMemo(() => (kind ? symbolsFor(problem, kind) : []), [problem, kind]);
  const sources: Formula[] = useMemo(() => {
    if (from === "goal") return [state.goal];
    const g = from !== "all" ? state.givens.find((x) => x.name === from.given) : undefined;
    return g ? [g.statement] : [state.goal, ...state.givens.map((x) => x.statement)];
  }, [from, state]);
  const set = (b: Box, value: string | boolean | string[]) => onArgs(fillBox(args, b, value));

  // The box to fill in next comes into view by itself, above the button that stays at the foot.
  const box = useRef<HTMLDivElement | null>(null);
  const activeId = active?.id;
  const last = useRef(activeId);
  useEffect(() => {
    if (last.current === activeId) return;
    last.current = activeId;
    box.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  return (
    <div className="move-fields" ref={box}>
      {boxes.map((b) => {
        const id = `${uid}-${b.id}`;
        const value = boxValue(args, b);
        const isActive = active?.id === b.id;
        const options = b.options ?? [];
        const help = b.hint ? (
          <p className="symbol-help" id={`${id}-help`}>
            <Prose text={b.hint} />
          </p>
        ) : null;
        const describedBy = b.hint ? `${id}-help` : undefined;
        const label = (
          <>
            <Prose text={b.label} />
            {b.optional && <span className="optional"> (may stay blank)</span>}
          </>
        );
        if (b.kind === "toggle")
          return (
            <div className="move-field" key={b.id} data-box={b.id}>
              <button type="button" className="btn choice" aria-pressed={args[b.name] === true} aria-describedby={describedBy} onClick={() => set(b, args[b.name] !== true)}>
                {b.label}
              </button>
              {help}
            </div>
          );
        // A few choices are buttons; many, or givens (which can be tapped above), are a menu.
        if (b.kind === "several" || (b.kind === "pick" && options.length <= 6)) {
          const picked = b.kind === "several" ? listArg(args[b.name]) : [value];
          const press = (v: string) =>
            b.kind === "several" ? set(b, picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v]) : set(b, value === v && b.optional ? "" : v);
          return (
            <div className="move-field" key={b.id} data-box={b.id}>
              <p className="field-label" id={`${id}-label`}>
                {label}
              </p>
              {help}
              <div className="choices" role="group" aria-labelledby={`${id}-label`}>
                {options.map((o) => (
                  <button type="button" key={o.value} className={`btn choice${o.code ? " choice-code" : ""}`} data-value={o.value} aria-pressed={picked.includes(o.value)} onClick={() => press(o.value)}>
                    {oneLine(o)}
                  </button>
                ))}
              </div>
              {options.length === 0 && <p className="symbol-help">There is nothing here to choose from.</p>}
            </div>
          );
        }
        if (b.kind === "given" || b.kind === "pick")
          return (
            <div className="move-field" key={b.id} data-box={b.id} data-active={b.kind === "given" && isActive ? "" : undefined}>
              <label className="field-label" htmlFor={id}>
                {label}
              </label>
              {help}
              <select id={id} className="rule-select" value={options.some((o) => o.value === value) ? value : ""} aria-describedby={describedBy} onFocus={() => b.kind === "given" && onActive(b.id)} onChange={(e) => set(b, e.target.value)}>
                <option value="">{b.kind === "given" ? "Tap a fact, or choose here…" : "Choose…"}</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {oneLine(o)}
                  </option>
                ))}
              </select>
              {b.kind === "given" && isActive && options.length > 0 && (
                <div className="fact-picks" role="group" aria-label={`Facts for: ${b.label.replace(/`/g, "")}`}>
                  {factsToTap(b, plain).map((o) => (
                    <button type="button" key={o.value} className="btn fact-pick" data-pick={o.value} aria-pressed={value === o.value} onPointerDown={(e) => e.preventDefault()} onClick={() => onFact(b, o.value)}>
                      {o.code ? (
                        <>
                          <span className="fact-name">{o.text}</span> <code className="code-long">{o.code}</code>
                        </>
                      ) : (
                        o.text
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        const parts = isActive && b.kind !== "name" ? partsOf(problem, state, sources, b.kind === "term" ? { sort: b.sort } : { statements: true }) : [];
        const put = (text: string) => {
          const el = document.getElementById(id);
          if (!(el instanceof HTMLTextAreaElement)) return;
          if (b.kind === "term") fillField(el, text, true);
          else putInto(el, text, true);
        };
        return (
          <div className="move-field" key={b.id} data-box={b.id} data-active={b.kind !== "name" && isActive ? "" : undefined} onFocus={() => b.kind !== "name" && onActive(b.id)}>
            <label className="field-label" htmlFor={id}>
              {label}
            </label>
            {help}
            <TermInput id={id} value={value} onChange={(t) => set(b, t)} describedBy={describedBy} placeholder={b.placeholder} />
            {parts.length > 0 && (
              <div className="symbol-row parts" role="group" aria-label={`Put a part of ${from === "goal" ? "what you want" : from === "all" ? "what is on the page" : from.given} into this box`}>
                <span className="symbol-lead" aria-hidden="true">
                  {from === "all" ? "Tap to put in" : `Parts of ${from === "goal" ? "what you want" : from.given}`}
                </span>
                {parts.map((t) => (
                  <button type="button" key={t} className="symbol part" onPointerDown={(e) => e.preventDefault()} onClick={() => put(t)}>
                    {t}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {symbols.length > 0 && <SymbolBar symbols={symbols} scope={scope} quiet target={() => (active && active.kind !== "given" ? document.getElementById(`${uid}-${active.id}`) : null)} />}
    </div>
  );
}
