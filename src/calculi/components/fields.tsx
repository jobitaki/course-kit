// What an exercise of one kind shows and takes down, whether it is practised
// (checked at once, with hints) or sat in an exam (taken down only). Practice
// and exam both draw these pieces, so the two cannot drift apart: the term
// with its store, the fields of a step answer, the type field with the help
// that fits the language, the rule card of a break-the-rule exercise with its
// switch, and the short-answer field. They hold no state about checking.
import { useMemo, useState, type RefObject } from "react";
import type { Property } from "../../core/variants";
import type { Exercise } from "../../course/types";
import { exploreTerm, type RuleSide } from "../explore";
import { PROPERTY_LABEL, PROPERTY_MEANING, type RuleComparison } from "../grade";
import type { AnyRule, LangOps } from "../lang";
import { stepSymbols } from "../runs";
import { WideMath } from "../../app/components/BlockView";
import { Prose } from "../../app/components/Prose";
import { Choices, SymbolBar, TermInput } from "../../app/components/exercises/parts";
import { RuleSelect } from "./RuleSelect";

type Of<K extends Exercise["kind"]> = Extract<Exercise, { kind: K }>;

export const TYPE_PROMPT = "What type do the typing rules give this term? If they give it none, say so.";
export const BREAK_PROMPT =
  "One rule has been changed. With the changed rule in place of the standard one, one of the two safety properties no longer holds. Say which, and give a term that shows it.";
export const PROPERTIES: readonly Property[] = ["progress", "preservation"];

/** A term as a question shows it, with the store it runs in when the question gives one. */
export function TermShown({ term, store }: { term: string; store?: string | null }) {
  return (
    <>
      <code className="code-long">{term}</code>
      {store !== undefined && store !== null && (
        <>
          {" "}
          with store <code className="code-long">{store || "∅"}</code>
        </>
      )}
    </>
  );
}

/** The accessible name of the choices under one term of a classify exercise: the term, and its store when it has one. */
export const classifyLabel = (i: number, item: { term: string; store?: string }): string => `Term ${i + 1}, ${item.term}${item.store !== undefined ? ` with store ${item.store || "empty"}` : ""}, is:`;

/** One term of a classify exercise. */
export function ClassifyTerm({ item }: { item: { term: string; store?: string } }) {
  return (
    <p className="classify-term" data-select>
      <TermShown term={item.term} store={item.store} />
    </p>
  );
}

/** What is filled in for "it takes a step": the next term (typed, or picked from `choices`), the store after it, and the rule. */
export function StepAnswerFields({
  uid,
  ops,
  to,
  storeTo,
  rule,
  onChange,
  current,
  choices,
  storePlaceholder,
  ruleLabel,
  scope,
}: {
  uid: string;
  ops: LangOps;
  to: string;
  storeTo: string;
  rule: string;
  onChange: (patch: { to?: string; storeTo?: string; rule?: string }) => void;
  /** The term the step starts from, for "Start from the current term". */
  current: string;
  /** Terms to pick from instead of typing (a multiple-choice exercise). */
  choices?: readonly string[];
  storePlaceholder?: string;
  ruleLabel: string;
  scope: RefObject<HTMLElement | null>;
}) {
  const { symbols, help } = stepSymbols(ops);
  return (
    <div className="step-answer">
      {choices ? (
        <>
          <p className="field-label">Which term does it step to?</p>
          <Choices label="Which term does it step to?" code value={to || null} onPick={(next) => onChange({ to: next })} options={choices.map((c) => ({ value: c, text: c }))} />
        </>
      ) : (
        <>
          <label className="field-label" htmlFor={`${uid}-to`}>
            The term it steps to
          </label>
          <TermInput id={`${uid}-to`} value={to} onChange={(next) => onChange({ to: next })} />
          {/* A long term is edited, not typed again from nothing. */}
          <div className="exercise-actions">
            <button type="button" className="btn start-from-current" onClick={() => onChange({ to: current })}>
              Start from the current term
            </button>
          </div>
        </>
      )}
      {ops.hasStore && (
        <>
          <label className="field-label" htmlFor={`${uid}-store`}>
            The store after the step (leave empty if it does not change)
          </label>
          <TermInput id={`${uid}-store`} value={storeTo} onChange={(next) => onChange({ storeTo: next })} placeholder={storePlaceholder} />
        </>
      )}
      {(!choices || ops.hasStore) && <SymbolBar symbols={symbols} help={help} scope={scope} />}
      <label className="field-label" htmlFor={`${uid}-rule`}>
        {ruleLabel}
      </label>
      <RuleSelect id={`${uid}-rule`} rules={ops.eval.rules} value={rule} onChange={(next) => onChange({ rule: next })} />
    </div>
  );
}

/** The term of a type-it exercise, with its context when it has one. */
export function TypeSubject({ ex }: { ex: Pick<Of<"type">, "term" | "ctx"> }) {
  return (
    <p className="step-start" data-select>
      {ex.ctx && (
        <>
          In the context <code className="code-long">{ex.ctx}</code>:{" "}
        </>
      )}
      <code className="code-long">{ex.term}</code>
    </p>
  );
}

/** The field for a type, with the symbols and the typing help of the exercise's own language (chapter 8 has no arrow to explain). */
export function TypeField({ uid, ops, value, onChange, disabled, scope }: { uid: string; ops: LangOps; value: string; onChange: (text: string) => void; disabled?: boolean; scope: RefObject<HTMLElement | null> }) {
  return (
    <>
      <label className="field-label" htmlFor={`${uid}-type`}>
        Its type
      </label>
      <TermInput id={`${uid}-type`} value={value} disabled={disabled} onChange={onChange} />
      <SymbolBar symbols={ops.typeSymbols ?? []} help={ops.typeHelp ?? ""} scope={scope} />
    </>
  );
}

/** The field of a short answer: a term, or a list of names. */
export function ShortField({ uid, ex, ops, value, onChange, scope }: { uid: string; ex: Of<"short">; ops: LangOps | null; value: string; onChange: (text: string) => void; scope: RefObject<HTMLElement | null> }) {
  const names = ex.check.is === "free";
  return (
    <>
      <label className="field-label" htmlFor={`${uid}-answer`}>
        {names ? "The free variables, with commas between them (or the word none)" : "Your answer, as a term"}
      </label>
      <TermInput id={`${uid}-answer`} value={value} onChange={onChange} />
      {!names && ops && <SymbolBar symbols={ops.symbols} help={ops.asciiHelp} scope={scope} />}
    </>
  );
}

// ---- Break the rule ------------------------------------------------------------------

function RuleFigure({ tag, rule, missing, side }: { tag: string; rule: AnyRule | null; missing: string; side: RuleSide }) {
  return (
    <figure className="rule rule-compared" data-rule-shown={side}>
      <figcaption className="example-tag">{tag}</figcaption>
      {rule ? (
        <>
          <div className="rule-top">
            <div className="rule-math-wrap">
              <WideMath className="rule-math" label={`${tag}: rule ${rule.name}.`} tex={rule.tex} />
            </div>
            <span className="rule-name">{rule.name}</span>
          </div>
          <p className="rule-summary">
            <Prose text={rule.summary} />
          </p>
        </>
      ) : (
        <p className="rule-summary">{missing}</p>
      )}
    </figure>
  );
}

const SIDE_LABEL: Record<RuleSide, string> = { standard: "Standard rule", changed: "Changed rule" };

/**
 * The rule of a break-the-rule exercise: one card and a switch between the
 * rule as the book has it and the rule as changed. It opens on the changed
 * rule, the one the exercise is about. With `explore`, a line under the card
 * runs any term under whichever rule set the switch shows: how it types, the
 * steps it takes, where it ends. That is for finding out, and judges nothing;
 * an exam leaves it out, because nothing is checked before handing in.
 */
export function RuleToggle({ cmp, uid, explore, announce }: { cmp: RuleComparison; uid: string; explore: boolean; announce: (text: string) => void }) {
  const [side, setSide] = useState<RuleSide>("changed");
  const change = cmp.variant.change;
  const pick = (next: RuleSide) => {
    if (next === side) return;
    setSide(next);
    announce(`Showing the ${next === "standard" ? "standard rule" : "changed rule"}.`);
  };
  return (
    <div className="rule-toggle" data-rule-side={side}>
      <p className="symbol-help" id={`${uid}-switch-help`}>
        Switch between the rule as the book has it and the rule as changed.
      </p>
      <div className="segmented" role="group" aria-label="Which version of the rule to show" aria-describedby={`${uid}-switch-help`}>
        {(["standard", "changed"] as const).map((s) => (
          <button type="button" key={s} className="btn segment" aria-pressed={side === s} data-side={s} onClick={() => pick(s)}>
            {SIDE_LABEL[s]}
          </button>
        ))}
      </div>
      <div data-select>
        {side === "standard" ? (
          <RuleFigure side="standard" tag="The standard rule" rule={cmp.standard} missing={`The standard ${cmp.table} rules have no rule named ${cmp.variant.rule}. The change adds one.`} />
        ) : (
          <RuleFigure side="changed" tag={change === "removes" ? "After the change" : "The changed rule"} rule={cmp.changed} missing={`The rule ${cmp.variant.rule} is taken away. Every other rule stays.`} />
        )}
      </div>
      <p className="rule-change" data-select>
        {/* Said the same under either side of the switch, so it is labelled as what changed. */}
        <strong>The change:</strong> <Prose text={cmp.variant.description} />
      </p>
      {explore && <TryIt variantId={cmp.variant.id} side={side} uid={uid} />}
    </div>
  );
}

/** Runs a term under the rule set the switch shows. No verdict, no record: a place to find out what the change does. */
function TryIt({ variantId, side, uid }: { variantId: string; side: RuleSide; uid: string }) {
  const [text, setText] = useState("");
  const [ran, setRan] = useState<string | null>(null);
  const out = useMemo(() => (ran === null ? null : exploreTerm(variantId, side, ran)), [variantId, side, ran]);
  const rules = side === "standard" ? "the standard rules" : "the changed rule";
  return (
    <div className="try-it" data-try-side={side}>
      <label className="field-label" htmlFor={`${uid}-try`}>
        Try it: see how a term types and runs under {rules}
      </label>
      <p className="symbol-help">This is for exploring. It does not check your answer; the switch above decides which rules are used.</p>
      <div className="try-row">
        <TermInput id={`${uid}-try`} value={text} onChange={setText} onEnter={() => setRan(text)} describedBy={out ? `${uid}-try-out` : undefined} />
        <button type="button" className="btn" data-try-run="" onClick={() => setRan(text)}>
          Run it
        </button>
      </div>
      {out && (
        <div className="try-out" id={`${uid}-try-out`} role="status" data-try-out={side} data-select>
          {!out.ok ? (
            <p>{out.message}</p>
          ) : (
            <>
              <p>
                <strong>Under {rules}.</strong> Type:{" "}
                {out.type ? (
                  <code className="code-long">{out.type}</code>
                ) : (
                  <>
                    none. <Prose text={out.typeNote} />
                  </>
                )}
              </p>
              {out.steps.length > 0 && (
                <ol className="run" aria-label={`Steps under ${rules}`}>
                  {out.steps.map((line, i) => {
                    const [step, rule] = line.split("   by ");
                    return (
                      <li key={i}>
                        <code className="code-long">{step}</code> <span className="rule-name">{rule}</span>
                      </li>
                    );
                  })}
                </ol>
              )}
              {out.end === "stuck" ? (
                <p>
                  {out.steps.length === 0 ? "It takes no step. " : "Then it stops. "}
                  <Prose text={out.endNote} />
                </p>
              ) : (
                <p>
                  {out.steps.length === 0 ? "It takes no step: " : out.end === "running" ? "" : "Then "}
                  <code className="code-long">{out.last}</code> is <Prose text={out.endNote} />
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The answer of a break-the-rule exercise: which property fails, and a term that shows it. */
export function BreakFields({ uid, ops, property, term, onProperty, onTerm, scope }: { uid: string; ops: LangOps; property: Property | ""; term: string; onProperty: (p: Property) => void; onTerm: (t: string) => void; scope: RefObject<HTMLElement | null> }) {
  return (
    <>
      <p className="field-label">Which property breaks?</p>
      <Choices label="Which property breaks?" value={property || null} onPick={onProperty} options={PROPERTIES.map((p) => ({ value: p, text: PROPERTY_LABEL[p] }))} />
      <dl className="properties" data-select>
        {PROPERTIES.map((p) => (
          <div key={p}>
            <dt>{PROPERTY_LABEL[p]}</dt>
            <dd>{PROPERTY_MEANING[p]}</dd>
          </div>
        ))}
      </dl>
      <label className="field-label" htmlFor={`${uid}-term`}>
        A term that shows it
      </label>
      <TermInput id={`${uid}-term`} value={term} onChange={onTerm} />
      <SymbolBar symbols={ops.symbols} help={ops.asciiHelp} scope={scope} />
    </>
  );
}
