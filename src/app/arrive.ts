import { settleAt } from "./settle";
import { underStrip } from "./strip";

// A saved question to show on arrival: office hours links back to the lesson a
// question was asked in, and the lesson then brings that note into view. Kept
// in memory only; nothing about it is in the address.
let pending: string | null = null;

/** Call just before following a link to the lesson the thread belongs to. */
export const arriveAtThread = (threadId: string): void => void (pending = threadId);
export const pendingArrival = (): string | null => pending;
export const clearArrival = (): void => void (pending = null);

// The same for one part of a lesson: the Toolkit links to the card of a tool.
let block: { sectionId: string; blockId: string } | null = null;
export const arriveAtBlock = (sectionId: string, blockId: string): void => void (block = { sectionId, blockId });
/** The part of this lesson to show on arrival, or "". Asked once: it is forgotten afterwards, also when another lesson was opened instead. */
export function takeBlockArrival(sectionId: string): string {
  const id = block?.sectionId === sectionId ? block.blockId : "";
  block = null;
  return id;
}

// And for one unit of the course map: a segment of the progress bar leads to it.
let unit: string | null = null;
export const arriveAtUnit = (unitId: string): void => void (unit = unitId);
export const unitArrival = (): string | null => unit;
/** How far from the top of the window, or from the pinned bar, the unit comes to stand. */
const UNIT_TOP = 10;
/** Shows that unit on the course map, which has to be drawn: at the top, with the focus on its heading, marked for a moment. False when no unit was asked for. */
export function landOnUnit(): boolean {
  const heading = unit === null ? null : document.getElementById(`unit-${unit}`);
  unit = null;
  const box = heading?.closest<HTMLElement>("section.unit");
  if (!heading || !box) return false;
  settleAt(() => box.isConnected && window.scrollBy({ top: box.getBoundingClientRect().top - underStrip() - UNIT_TOP, behavior: "instant" }));
  heading.focus({ preventScroll: true });
  // Taken off first, so that a second tap on the same unit marks it again.
  heading.classList.remove("unit-arrived");
  void heading.offsetWidth;
  heading.classList.add("unit-arrived");
  return true;
}
