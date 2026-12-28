// Says what a tool or a move works on: what is wanted, something known, or
// either. A ring for the one, a filled square for the other, both for either:
// the words say the same, so nothing hangs on the mark.
import { WORKS_WORDS } from "../../course/toolkit";
import type { Works } from "../../course/types";

/** The word of each tag that says it by itself. */
const KEY: Record<Works, string> = { want: "want", know: "fact", either: "either" };

/** `compact`: on a phone only the one word shows. A screen reader has all of it everywhere. */
export function WorksTag({ on, compact }: { on: Works | null; compact?: boolean }) {
  if (!on) return null;
  const [before, after] = WORKS_WORDS[on].split(KEY[on]);
  return (
    <span className={compact ? "works works-compact" : "works"} data-works={on}>
      <svg className="works-mark" viewBox={on === "either" ? "0 0 20 10" : "0 0 10 10"} aria-hidden="true">
        {on !== "know" && <circle cx="5" cy="5" r="3.75" fill="none" stroke="currentColor" strokeWidth="2" />}
        {on !== "want" && <rect x={on === "either" ? 11 : 1} y="1" width="8" height="8" fill="currentColor" />}
      </svg>
      <span>
        <span className="works-rest">{before}</span>
        {KEY[on]}
        <span className="works-rest">{after}</span>
      </span>
    </span>
  );
}
