// "Try it" on a break-the-rule exercise: how one term types and runs under
// the standard rules or under the changed rule. It reports what the core
// does and gives no verdict on the term as a counterexample. Pure, no React.
import { getVariant } from "../core/variants";
import { parseForVariant } from "./grade";
import { langOps } from "./lang";

export type RuleSide = "standard" | "changed";

export interface Exploration {
  /** False when the text does not read as a term: `message` says why, and nothing else is set. */
  ok: boolean;
  message: string;
  /** The term's type under this rule set, or "" when the rules give it none (`typeNote` then says why). */
  type: string;
  typeNote: string;
  /** The steps taken, each `t ⟶ t′   by E-Rule`. */
  steps: string[];
  /** Where the run stood when it stopped, and how. `endNote` completes "`last` is …", except for a stuck term, where it is a whole sentence about it. */
  last: string;
  end: "value" | "stuck" | "running";
  endNote: string;
}

/** At most this many steps are shown: enough for every counterexample of the course, and a loop stops. */
export const EXPLORE_FUEL = 12;

export function exploreTerm(variantId: string, side: RuleSide, src: string, fuel = EXPLORE_FUEL): Exploration {
  const none = (message: string): Exploration => ({ ok: false, message, type: "", typeNote: "", steps: [], last: "", end: "stuck", endNote: "" });
  const v = getVariant(variantId);
  if (!v) return none("This exercise is not set up properly: its rule change is not known.");
  if (!src.trim()) return none("Write a term to try.");
  const read = parseForVariant(v, src);
  if (!read.ok) return none(`That does not read as a term yet. ${read.message}`);
  const variant = side === "changed" ? v.id : undefined;
  const ops = langOps(v.calculus === "tyarith" ? { calculus: "tyarith", variant } : { calculus: "simple", features: v.features, variant });
  const typed = ops.typeOf?.(read.value);
  const steps: string[] = [];
  const show = (t: unknown, store: unknown) => (ops.hasStore && Array.isArray(store) && store.length > 0 ? `${ops.print(t)} | ${ops.printStore(store)}` : ops.print(t));
  let state: { term: unknown; store: unknown } = { term: read.value, store: ops.hasStore ? [] : undefined };
  let end: Exploration["end"] = "running";
  for (let i = 0; i <= fuel; i++) {
    const d = ops.step(state.term, state.store);
    if (!d) {
      end = ops.classify(state.term, state.store) === "value" ? "value" : "stuck";
      break;
    }
    if (i === fuel) break;
    steps.push(`${show(state.term, state.store)} ⟶ ${show(d.to, d.store)}   by ${d.rule}`);
    state = { term: d.to, store: d.store };
  }
  const last = show(state.term, state.store);
  // For a stuck term the core's own sentence, which names the term: "`succ true` is stuck: …".
  const endNote = end === "value" ? "a value: the run is finished." : end === "stuck" ? ops.explain(state.term, state.store).message : `still running after ${fuel} steps; the rest is not shown.`;
  return { ok: true, message: "", type: typed?.ok ? (typed.type ?? "") : "", typeNote: typed?.ok ? "" : (typed?.message ?? "These rules give it no type."), steps, last, end, endNote };
}
