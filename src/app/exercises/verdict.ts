// What a checker says about an answer, and how the professor is told of it. No React.
import { NOT_CHECKED } from "../../professor/prompt";
import type { Outcome } from "../attempts";
import type { LastCheck } from "./session";

export interface Graded {
  ok: boolean;
  /** One or two sentences for the student. */
  message: string;
  /**
   * True when there was nothing to judge yet: an empty answer, text that does
   * not read, a choice not made. It is never set together with `ok`. Such a
   * result shows its message and is not recorded as a wrong attempt.
   */
  pending?: boolean;
}

/** How a graded answer counts for the record of attempts. */
export const outcomeOf = (g: Graded): Outcome => (g.ok ? "right" : g.pending ? "pending" : "wrong");

export const pending = (message: string): Graded => ({ ok: false, pending: true, message });

/** Added to a verdict when the answer has been changed since it was given. */
export const CHANGED_NOTE = "The student has changed the answer since this check, so it may no longer apply.";

export function verdictText(c: LastCheck | Graded | null | undefined): string {
  if (!c) return NOT_CHECKED;
  const v = "verdict" in c ? c.verdict : c;
  const stale = "verdict" in c && c.stale;
  const said = v.ok ? `CORRECT. ${v.message}` : v.pending ? `NOT JUDGED YET (nothing to judge: the answer was empty or could not be read). ${v.message}` : `NOT CORRECT. ${v.message}`;
  return stale ? `${said}\n${CHANGED_NOTE}` : said;
}
