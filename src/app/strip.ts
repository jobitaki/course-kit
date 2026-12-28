// Whether the progress bar stays at the top of the window while the page
// scrolls. Kept like the color theme (look.ts): one small document,
// data/users/<uid>/<course>/settings/strip, written only when the student
// chooses, and a copy in this browser so that the next visit starts as it
// was left. The later choice counts, wherever it was made.
// No React.
import { browserKey, studentRoot } from "../course/current";
import type { DocSpec } from "./docStore";

export interface StripChoice {
  pinned: boolean;
  /** When it was chosen; 0 when never. */
  at: number;
}
export const NO_STRIP_CHOICE: StripChoice = { pinned: true, at: 0 };
export const STRIP_DOC_ID = "strip";

/** The later of two choices; between two of the same moment the pinned one, whichever is asked about first. */
export const laterStrip = (a: StripChoice, b: StripChoice): StripChoice => (a.at !== b.at ? (a.at > b.at ? a : b) : a.pinned ? a : b);
const same = (a: StripChoice, b: StripChoice): boolean => a.pinned === b.pinned && a.at === b.at;

/** Later than the choice it replaces, even if a clock was set back in between. */
export const chooseStrip = (pinned: boolean, now: number, before: StripChoice): StripChoice => ({ pinned, at: Math.max(now, before.at + 1) });

export function parseStrip(data: unknown): StripChoice | null {
  const d = data as { pinned?: unknown; at?: unknown } | null | undefined;
  if (typeof d !== "object" || d === null || typeof d.pinned !== "boolean") return null;
  return typeof d.at === "number" && Number.isSafeInteger(d.at) && d.at > 0 ? { pinned: d.pinned, at: d.at } : null;
}

export const STRIP_SPEC: DocSpec<StripChoice> = {
  collection: (db, uid) => db.doc(studentRoot(uid)).collection("settings"),
  parse: (id, data) => (id === STRIP_DOC_ID && (data as { v?: unknown } | null)?.v === 1 ? parseStrip(data) : null),
  serialize: (c, now) => ({ v: 1, updatedAt: now, pinned: c.pinned, at: c.at }),
  merge: laterStrip,
  same,
};

// ---- the copy in this browser

export const stripKey = () => browserKey("strip");
type Box = Pick<Storage, "getItem" | "setItem">;
const browserBox = (): Box | null => {
  try {
    return window.localStorage;
  } catch {
    return null; // Not allowed in this view.
  }
};

export function readStripCopy(box: Box | null = browserBox()): StripChoice {
  try {
    return parseStrip(JSON.parse(box?.getItem(stripKey()) ?? "null")) ?? NO_STRIP_CHOICE;
  } catch {
    return NO_STRIP_CHOICE;
  }
}

/** Keeps a choice in this browser, unless a later one is there already (from another tab). */
export function keepStripCopy(choice: StripChoice, box: Box | null = browserBox()): void {
  const kept = readStripCopy(box);
  if (choice.at === 0 || same(laterStrip(kept, choice), kept)) return;
  try {
    box?.setItem(stripKey(), JSON.stringify(choice));
  } catch {
    // Full, or not allowed: it then lasts for the visit and in the saved document.
  }
}

// ---- on the page

/** How high the pinned bar is. `--strip` in styles.css is the same number while it is pinned, and 0 otherwise. */
export const STRIP_HEIGHT = 44;
export function applyStrip(pinned: boolean, root: HTMLElement = document.documentElement): void {
  if (pinned) root.setAttribute("data-strip", "pinned");
  else root.removeAttribute("data-strip");
}
/** How much of the top of the window the pinned bar takes. What a script brings to the top has to stop below it; what the browser scrolls does so by itself (`scroll-padding-top`). */
export const underStrip = (): number => (document.documentElement.dataset.strip === "pinned" ? STRIP_HEIGHT : 0);
