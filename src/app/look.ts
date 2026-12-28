// The color themes, and which one the student chose. The colors themselves
// are the token blocks of styles.css, one for each theme.
//   - The choice is one document of the viewer's private subtree,
//     data/users/<uid>/<course>/settings/look, kept by a `DocStore` like the rest:
//     written only when the student chooses, read and merged before each write.
//   - A copy stays in this browser, so that the next visit starts in the
//     right colors before anything has been read (the script in index.html
//     looks at it before the first paint). It is a copy only: where the
//     browser has no storage, the saved document is all there is.
//   - The later choice counts, wherever it was made.
// No React.
import { browserKey, studentRoot } from "../course/current";
import type { DocSpec } from "./docStore";

/** `data-look` on the root names the theme. "auto" sets nothing, and the page follows the system. */
export const LOOKS = [
  { id: "auto", name: "Auto", about: "as your device" },
  { id: "paper", name: "Paper", about: "light" },
  { id: "parchment", name: "Parchment", about: "warm, light" },
  { id: "forest", name: "Forest", about: "green, light" },
  { id: "sky", name: "Sky", about: "blue, light" },
  { id: "dusk", name: "Dusk", about: "blue, dark" },
  { id: "night", name: "Night", about: "dark" },
] as const;
export type Look = (typeof LOOKS)[number]["id"];
export const isLook = (x: unknown): x is Look => LOOKS.some((l) => l.id === x);

/** A choice and when it was made. `at` is 0 when nothing was ever chosen. */
export interface LookChoice {
  look: Look;
  at: number;
}
export const NO_CHOICE: LookChoice = { look: "auto", at: 0 };
export const LOOK_DOC_ID = "look";

/** The later of two choices; between two of the same moment always the same one, whichever is asked about first. */
export const laterLook = (a: LookChoice, b: LookChoice): LookChoice => (a.at !== b.at ? (a.at > b.at ? a : b) : a.look >= b.look ? a : b);
const sameLook = (a: LookChoice, b: LookChoice): boolean => a.look === b.look && a.at === b.at;

/** Later than the choice it replaces, even if a clock was set back in between. */
export const choose = (look: Look, now: number, before: LookChoice): LookChoice => ({ look, at: Math.max(now, before.at + 1) });

/** Null for anything but a choice of a theme that this version has. */
export function parseLook(data: unknown): LookChoice | null {
  const d = data as { look?: unknown; at?: unknown } | null | undefined;
  if (typeof d !== "object" || d === null || !isLook(d.look)) return null;
  return typeof d.at === "number" && Number.isSafeInteger(d.at) && d.at > 0 ? { look: d.look, at: d.at } : null;
}

export const LOOK_SPEC: DocSpec<LookChoice> = {
  collection: (db, uid) => db.doc(studentRoot(uid)).collection("settings"),
  parse: (id, data) => (id === LOOK_DOC_ID && (data as { v?: unknown } | null)?.v === 1 ? parseLook(data) : null),
  serialize: (c, now) => ({ v: 1, updatedAt: now, look: c.look, at: c.at }),
  merge: laterLook,
  same: sameLook,
};

// ---- the copy in this browser

/** The script in index.html reads the same key. */
export const lookKey = () => browserKey("look");
type Box = Pick<Storage, "getItem" | "setItem">;
const browserBox = (): Box | null => {
  try {
    return window.localStorage;
  } catch {
    return null; // Not allowed in this view.
  }
};

export function readCopy(box: Box | null = browserBox()): LookChoice {
  try {
    return parseLook(JSON.parse(box?.getItem(lookKey()) ?? "null")) ?? NO_CHOICE;
  } catch {
    return NO_CHOICE;
  }
}

/** Keeps a choice in this browser, unless a later one is there already (from another tab). */
export function keepCopy(choice: LookChoice, box: Box | null = browserBox()): void {
  const kept = readCopy(box);
  if (choice.at === 0 || sameLook(laterLook(kept, choice), kept)) return;
  try {
    box?.setItem(lookKey(), JSON.stringify(choice));
  } catch {
    // Full, or not allowed: the theme then lasts for the visit and in the saved document.
  }
}

/** Puts a theme on the page. */
export function applyLook(look: Look, root: HTMLElement = document.documentElement): void {
  if (look === "auto") root.removeAttribute("data-look");
  else root.setAttribute("data-look", look);
}
