// Small pieces that every kind of exercise uses: the hints, the checker's
// verdict, a text field for terms with buttons for the symbols a tablet
// keyboard lacks.
import { underStrip } from "../../strip";
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import type { Hints as HintTexts } from "../../../course/types";
import type { ExerciseContext } from "../../../professor/prompt";
import type { Graded } from "../../exercises/verdict";
import type { AskApi, AskSource } from "../../useAskHost";
import { plainProse } from "../../prose";
import { Prose } from "../Prose";

/** Tells the card's ask host what this exercise would say about itself, always from its latest state. */
export function useAskSource(ask: AskApi, exerciseId: string, get: (node?: string) => { quote: string; exercise: ExerciseContext } | null): void {
  const latest = useRef(get);
  latest.current = get;
  useEffect(() => {
    ask.provide(exerciseId, (node): AskSource | null => latest.current(node));
    return () => ask.provide(exerciseId, null);
  }, [ask, exerciseId]);
}

/**
 * The hints opened so far. They can be selected and asked about like lesson
 * text: the question goes to the exercise, so the professor still only hints.
 */
export function HintList({ hints, shown, announce }: { hints: HintTexts; shown: number; announce: (text: string) => void }) {
  const last = useRef<HTMLParagraphElement | null>(null);
  const before = useRef(shown);
  useEffect(() => {
    if (shown > before.current) {
      announce(`Hint ${shown} of 3. ${plainProse(hints[shown - 1] ?? "")}`);
      // The newest hint takes the focus: after the third the button is gone, and before that the hint may be off screen.
      if (shown >= 3) last.current?.focus({ preventScroll: true });
    }
    before.current = shown;
  }, [shown, hints, announce]);
  if (shown <= 0) return null;
  return (
    <div className="hints" data-select>
      {hints.slice(0, shown).map((h, i) => (
        <p className="hint" key={i} tabIndex={-1} ref={i === shown - 1 ? last : undefined}>
          <span className="hint-tag">Hint {i + 1} of 3</span> <Prose text={h} />
        </p>
      ))}
    </div>
  );
}

/** The quiet button that opens the next hint (three in all). It sits in the exercise's row of buttons. */
export function HintButton({ shown, onMore }: { shown: number; onMore: () => void }) {
  if (shown >= 3) return null;
  return (
    <button type="button" className="btn btn-quiet hint-more" onClick={onMore}>
      {shown === 0 ? "Show a hint" : `Show hint ${shown + 1} of 3`}
    </button>
  );
}

/** The word a verdict opens with. A check that had nothing to judge is not a "not yet": nothing was wrong. */
const verdictWord = (v: Graded): string => (v.ok ? "Correct." : v.pending ? "Before the check:" : "Not yet.");

/**
 * What the checker said. The words carry the result; the color only repeats
 * it. With `stale`, the answer has been changed since: the verdict stays to
 * be read, but says plainly that it is about the answer as it was.
 */
export function VerdictLine({ verdict, stale, boxRef, children }: { verdict: Graded | null; stale?: boolean; boxRef?: RefObject<HTMLParagraphElement | null>; children?: ReactNode }) {
  if (!verdict) return null;
  const kind = verdict.ok ? "ok" : verdict.pending ? "pending" : "bad";
  return (
    <p className={`verdict verdict-${kind}${stale ? " verdict-stale" : ""}`} tabIndex={-1} ref={boxRef} data-verdict={kind} data-stale={stale ? "" : undefined} data-select>
      {stale && <span className="verdict-then">At your last check, before you changed your answer: </span>}
      <strong className="verdict-word">{verdictWord(verdict)}</strong> <Prose text={verdict.message} />
      {children}
    </p>
  );
}

/** What a verdict sounds like in the live region. */
export const spoken = (v: Graded): string => `${v.ok ? "Correct." : v.pending ? "" : "Not yet."} ${plainProse(v.message)}`.trim();

/**
 * Scrolls just far enough that an element is inside the part of the window
 * that can be seen. On a tablet the on-screen keyboard covers the bottom of
 * the window without making it smaller, so "in the window" is not enough: the
 * visual viewport says what is really showing (App keeps `--visible-height`
 * from the same source). At the top the pinned bar takes its part.
 */
export function keepVisible(el: Element | null | undefined, margin = 12): void {
  if (!el) return;
  const vv = window.visualViewport;
  const top = Math.max(vv?.offsetTop ?? 0, underStrip()) + margin;
  const bottom = (vv?.offsetTop ?? 0) + (vv?.height ?? window.innerHeight) - margin;
  const r = el.getBoundingClientRect();
  if (r.top < top) window.scrollBy(0, r.top - top);
  else if (r.bottom > bottom) window.scrollBy(0, Math.min(r.bottom - bottom, r.top - top));
}

type Field = HTMLTextAreaElement;

/** The longest text a term field takes. The field stops there, in sight, so no saved answer is ever cut later. */
export const MAX_FIELD_TEXT = 2000;

/** Where the cursor stands in a field that a tap has filled while it did not have the focus. */
const carets = new WeakMap<Field, { text: string; at: number }>();

/**
 * Sets a controlled field's text the way typing does, so React hears about
 * it. With `quiet` the field gets the focus only if it had it already:
 * focusing it would bring up the on-screen keyboard of a tablet, which a
 * student who fills the field by tapping does not need.
 */
function typeInto(el: Field, value: string, caret: number, quiet = false): void {
  const had = document.activeElement === el;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  carets.set(el, { text: value, at: caret });
  // Moving the cursor of a field gives it the focus in Safari, so that waits as well.
  if (quiet && !had) return;
  el.focus({ preventScroll: true });
  try {
    el.setSelectionRange(caret, caret);
  } catch {
    /* a field that has no caret */
  }
}

/** Types some text into a field at its cursor, or in place of what is selected there. */
export function putInto(target: Field, text: string, quiet = false): void {
  const kept = document.activeElement === target ? undefined : carets.get(target);
  const at = kept && kept.text === target.value ? kept.at : null;
  const from = at ?? target.selectionStart ?? target.value.length;
  const to = at ?? target.selectionEnd ?? from;
  typeInto(target, target.value.slice(0, from) + text + target.value.slice(to), from + text.length, quiet);
}
/** Puts a text into a field in place of what it holds. */
export const fillField = (target: Field, text: string, quiet = false): void => typeInto(target, text, text.length, quiet);

/**
 * Buttons for the symbols that are hard to type. A press puts the symbol into
 * the term field that was last used inside `scope` (the first one there when
 * none has been used yet), at its cursor. With `quiet` it does not bring up
 * the on-screen keyboard when that is down; `target` says which field to use
 * until the student has been in one.
 */
export function SymbolBar({ symbols, help, scope, quiet, target: wanted }: { symbols: readonly string[]; help?: string; scope: RefObject<HTMLElement | null>; quiet?: boolean; target?: () => HTMLElement | null }) {
  const last = useRef<Field | null>(null);
  useEffect(() => {
    const el = scope.current;
    if (!el) return;
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLTextAreaElement && e.target.dataset.term !== undefined) last.current = e.target;
    };
    el.addEventListener("focusin", onFocus);
    return () => el.removeEventListener("focusin", onFocus);
  }, [scope]);
  if (symbols.length === 0)
    return help ? (
      <p className="symbol-help">
        <Prose text={help} />
      </p>
    ) : null;
  const insert = (sym: string) => {
    const first = quiet && document.activeElement !== last.current ? wanted?.() : null;
    const target = first instanceof HTMLTextAreaElement ? first : last.current?.isConnected && !last.current.disabled ? last.current : scope.current?.querySelector<Field>("[data-term]:not(:disabled)");
    if (!target) return;
    putInto(target, sym, quiet);
    last.current = target;
  };
  return (
    <div className="symbols">
      <div className="symbol-row" role="group" aria-label="Put a symbol into the field you are typing in">
        <span className="symbol-lead" aria-hidden="true">
          Symbols
        </span>
        {symbols.map((s) => (
          // Keeping the pointer press from moving the focus leaves the on-screen keyboard up.
          <button type="button" key={s} className="symbol" aria-label={`Insert ${SYMBOL_NAME[s] ?? s}`} onPointerDown={(e) => e.preventDefault()} onClick={() => insert(s)}>
            {s}
          </button>
        ))}
      </div>
      {help && (
        <p className="symbol-help">
          <Prose text={help} />
        </p>
      )}
    </div>
  );
}

const SYMBOL_NAME: Record<string, string> = {
  "λ": "lambda",
  "⟶": "the step arrow",
  "→": "the function type arrow",
  "⊢": "the turnstile",
  "∅": "the empty sign",
  "↦": "the maps-to arrow",
  "μ": "mu",
  "Γ": "gamma",
  "∀": "for all",
  "∃": "there exists",
  "¬": "not",
  "∧": "and",
  "∨": "or",
  "⇒": "if then",
  "⇔": "exactly when",
  "=": "equals",
  "⊥": "the contradiction sign",
  "∈": "is in",
  "⊆": "is a subset of",
  "∪": "union",
  "∩": "intersection",
  "≤": "is at most",
  "<": "is less than",
  "+": "plus",
  "·": "times",
  "⇝": "goes to",
  "⇝*": "reaches",
  "⇝+": "a chain of one or more",
  "⟶*": "the run arrow",
  "::": "in front of",
  "◁": "put at the end",
  "++": "followed by",
  "(": "an opening bracket",
  ")": "a closing bracket",
  "{": "an opening brace",
  "}": "a closing brace",
  "|": "a bar",
  ":": "a colon",
  ".": "a dot",
};

/**
 * A field for a term (or a statement, or a type). It is one line that wraps and grows when the term is
 * long, so a long step can be read whole on a phone. Enter checks the answer; it never makes a new line.
 * 16px text, so iPad does not zoom; no autocorrect, which would spoil terms.
 */
export function TermInput({
  id,
  value,
  onChange,
  label,
  labelledBy,
  describedBy,
  invalid,
  placeholder,
  disabled,
  onEnter,
}: {
  id?: string;
  value: string;
  onChange: (text: string) => void;
  /** What Enter does. Without it, Enter submits the form the field is in, when it is in one. */
  onEnter?: () => void;
  /** An accessible name, when no visible label points at `id`. */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  invalid?: boolean;
  placeholder?: string;
  disabled?: boolean;
}) {
  const box = useRef<Field | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    fit();
    // The lines wrap differently when the width changes.
    if (typeof ResizeObserver !== "function") return;
    let width = el.clientWidth;
    const seen = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [value]);
  return (
    <textarea
      id={id}
      ref={box}
      rows={1}
      className="term-field"
      data-term=""
      value={value}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      placeholder={placeholder}
      disabled={disabled}
      maxLength={MAX_FIELD_TEXT}
      autoCapitalize="off"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
      enterKeyHint="done"
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (onEnter) onEnter();
        else e.currentTarget.form?.requestSubmit();
      }}
      onChange={(e) => onChange(e.target.value.replace(/[\r\n]+/g, " "))}
    />
  );
}

/** A few choices of which one is picked: buttons that say which is pressed. */
export function Choices<T extends string>({
  label,
  options,
  value,
  onPick,
  disabled,
  code,
}: {
  label: string;
  options: readonly { value: T; text: string }[];
  value: T | null;
  onPick: (value: T) => void;
  disabled?: boolean;
  /** Show the options as terms. */
  code?: boolean;
}) {
  return (
    <div className="choices" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.value} className={`btn choice${code ? " choice-code" : ""}`} aria-pressed={value === o.value} disabled={disabled} onClick={() => onPick(o.value)}>
          {o.text}
        </button>
      ))}
    </div>
  );
}
