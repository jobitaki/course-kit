// Where the student was when they opened the Toolkit page, so that they can
// go back to that very place: the page, the part at the top of the screen and
// how far down it stood. Kept in memory only.
import { browserKey } from "../course/current";
import { settleAt } from "./settle";

interface Place {
  /** The page's own name in the address, with its "#". */
  hash: string;
  y: number;
  /** The part of the page that the student was in, and its distance from the top of the window. */
  part: Part | null;
  /** The exercise around that part: where to go when the part is a step that is not drawn yet. */
  around?: Part | null;
}
interface Part {
  id: string;
  top: number;
}
let left: Place | null = null;

/** What is on screen now. */
function here(hash: string): Place {
  // The last part that begins above the upper third of the window: a step of a proof before its exercise, before the lesson.
  const parts = [...document.querySelectorAll<HTMLElement>("main [data-block]")].filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().top <= window.innerHeight / 3);
  const at = parts.at(-1);
  const partOf = (el: HTMLElement | null | undefined): Part | null => (el?.dataset.block ? { id: el.dataset.block, top: el.getBoundingClientRect().top } : null);
  return { hash, y: window.scrollY, part: partOf(at), around: partOf(at?.closest<HTMLElement>(".exercise")) };
}
/** Remembers what is on screen. Call while the page is still showing, before the view changes. */
export const rememberPlace = (hash: string): void => void (left = here(hash));
export const placeLeft = (): string | null => left?.hash ?? null;

/** Goes to the remembered place if this is its page, and forgets it. False when there is nothing to go back to. */
export function returnToPlace(hash: string): boolean {
  if (!left || left.hash !== hash) return false;
  const { y } = left;
  const drawn = [...document.querySelectorAll<HTMLElement>("main [data-block]")];
  const part = [left.part, left.around].find((p) => p && drawn.some((x) => x.dataset.block === p.id));
  left = null;
  const el = part && drawn.find((x) => x.dataset.block === part.id);
  if (!el) {
    window.scrollTo(0, y);
    return true;
  }
  settleAt(() => el.isConnected && window.scrollBy(0, el.getBoundingClientRect().top - part.top));
  // Reading and the keyboard go on from here, not from the top of the page.
  if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
  el.focus({ preventScroll: true });
  return true;
}
/** Forgets it: another page was opened in between. */
export const forgetPlace = (): void => void (left = null);

// The same across a reload of the page. The browser's own way does not find the place again, because the lesson is drawn after the
// page has loaded. Kept for this tab only; without session storage the page opens at its top, as before.
const reloadKey = () => browserKey("place");
/** Call once, before the first draw: takes up the place of before a reload, and keeps noting it for the next one. */
export function keepPlaceOverReload(): void {
  try {
    const kept = sessionStorage.getItem(reloadKey());
    sessionStorage.removeItem(reloadKey());
    const how = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const was = kept && how?.type === "reload" ? (JSON.parse(kept) as Partial<Place>) : null;
    const good = (p: Part | null | undefined): Part | null => (p && typeof p.id === "string" && Number.isFinite(p.top) ? { id: p.id, top: p.top } : null);
    if (was?.hash === window.location.hash && good(was.part)) {
      left = { hash: was.hash, y: Number(was.y) || 0, part: good(was.part), around: good(was.around) };
      history.scrollRestoration = "manual";
    }
  } catch {
    // No session storage in this view, or something else was kept under that name.
  }
  window.addEventListener("pagehide", () => {
    try {
      if (window.scrollY > 8) sessionStorage.setItem(reloadKey(), JSON.stringify(here(window.location.hash)));
    } catch {
      // As above.
    }
  });
}
