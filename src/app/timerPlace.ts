// Where the floating timer may stand. It has a corner of its own, and keeps
// clear of what must stay in reach: the question bubble, the "?" marks, the
// moves of a proof, what is stuck to an edge of the window, and the on-screen
// keyboard. When one of these comes to lie under it, it slides along the edge
// of the window to the nearest free place, and goes back when it can.
import type { Corner } from "./timer";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Spot {
  left: number;
  top: number;
  /** False when there is no free place at all: then this is the corner itself. */
  free: boolean;
}

const EDGE = 8;
const STEP = 8;
/** Going over to the other side counts as much as sliding this far. */
const ACROSS = 160;

export const meets = (a: Box, b: Box, room = 4): boolean => a.left < b.right + room && a.right > b.left - room && a.top < b.bottom + room && a.bottom > b.top - room;

export function findSpot(size: { width: number; height: number }, view: Box, corner: Corner, taken: readonly Box[]): Spot {
  const [low, leftSide] = [corner.startsWith("bottom"), corner.endsWith("left")];
  const spot = (left: boolean, away: number): Spot => ({
    left: left ? view.left + EDGE : view.right - EDGE - size.width,
    top: low ? view.bottom - EDGE - size.height - away : view.top + EDGE + away,
    free: true,
  });
  const most = view.bottom - view.top - size.height - 2 * EDGE;
  const slide = (left: boolean, limit: number): { at: Spot; away: number } | null => {
    for (let away = 0; away <= Math.min(most, limit); away += STEP) {
      const at = spot(left, away);
      const box = { left: at.left, top: at.top, right: at.left + size.width, bottom: at.top + size.height };
      if (!taken.some((t) => meets(box, t))) return { at, away };
    }
    return null;
  };
  const own = slide(leftSide, Infinity);
  if (own && own.away <= ACROSS) return own.at;
  const other = slide(!leftSide, own ? own.away - ACROSS : Infinity);
  return other?.at ?? own?.at ?? { ...spot(leftSide, 0), free: false };
}

/** The corner nearest to a point: where the timer goes when it is let go there. */
export function nearestCorner(x: number, y: number, view: Box): Corner {
  const side = x < (view.left + view.right) / 2 ? "left" : "right";
  return y < (view.top + view.bottom) / 2 ? `top-${side}` : `bottom-${side}`;
}

const KEEP_CLEAR = ".bubble, .ask-chip, .block-ask, .move, .move-form, .move-submit, .picker-more, .hint-more, .fact-moves, .proof-bar, .exam-foot, .elsewhere, .look-list, .topbar-tools, .compare-switch, .derive > .symbols, .course-strip, .contents-panel:not([data-gave-way]), .contents-edge[data-shown]";
const TYPED_IN = "input, textarea, select";

/** What is on screen now that the timer, or the Contents button at the edge, must not cover. `self` is left out, `more` comes along. */
export function keepClear(self = "", more = ""): Box[] {
  const all = [...document.querySelectorAll<HTMLElement>(more ? `${KEEP_CLEAR}, ${more}` : KEEP_CLEAR)].filter((el) => !self || !el.matches(self));
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.matches(TYPED_IN)) all.push(active);
  return all.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.bottom > 0 && r.top < window.innerHeight);
}

/** The part of the window that can be seen: without the on-screen keyboard. */
export function viewBox(): Box {
  const vv = window.visualViewport;
  const wide = document.documentElement.clientWidth;
  // Zoomed in, the visible part is small for another reason, and fixed things keep to the window.
  if (!vv || vv.scale > 1.01) return { left: 0, top: 0, right: wide, bottom: window.innerHeight };
  return { left: 0, top: vv.offsetTop, right: wide, bottom: Math.min(window.innerHeight, vv.offsetTop + vv.height) };
}
