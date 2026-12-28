// Where the "Ask about this" chip goes for a selection. Kept apart from the
// hook that shows it so the rule can be tested without a page.

/** A box in window coordinates. */
export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** The space between the selection and the chip. */
export const CHIP_GAP = 12;

/**
 * The chip's place inside its card (the positioned element it is drawn in).
 *
 * Across: centred on the end of the selection (the right end of its last
 * line), and kept inside the card by the chip's own measured width. The chip
 * is narrow; it must not be clamped as if it were the 440 px question bubble.
 *
 * Down: just under the last line of the selection, a gap below it. On iPadOS
 * the system's own Copy / Look Up callout opens ABOVE a selection, so below
 * is the side that stays clear of it. Only when there is no room below in the
 * part of the window that shows (`view`, taken from the visual viewport, which
 * the on-screen keyboard shortens) does the chip go above the first line, and
 * if neither side has room it stays at the bottom edge of what shows.
 */
export function chipPlace({
  first,
  last,
  card,
  chip,
  view,
  across = card,
  gap = CHIP_GAP,
}: {
  first: Box;
  last: Box;
  card: Box;
  chip: { width: number; height: number };
  view: { top: number; bottom: number };
  /** What the chip is kept inside from side to side: the card, or for a selection in a margin note, the margin. */
  across?: { left: number; right: number };
  gap?: number;
}): { top: number; left: number; side: "below" | "above" | "edge" } {
  const edge = 8;
  const x = Math.max(across.left + edge, Math.min(last.right - chip.width / 2, across.right - chip.width - edge));
  const left = x - card.left;
  const below = last.bottom + gap;
  const above = first.top - gap - chip.height;
  if (below + chip.height <= view.bottom - 4) return { top: below - card.top, left, side: "below" };
  if (above >= view.top + 4) return { top: above - card.top, left, side: "above" };
  return { top: view.bottom - chip.height - 4 - card.top, left, side: "edge" };
}

/** How long after a press on the chip a collapsing selection may not take the chip away (the tap itself can collapse it). */
export const CHIP_HOLD_MS = 400;
