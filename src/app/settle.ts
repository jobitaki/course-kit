// Keeping a place of the page where it was put while the page is still filling
// up: exercises that are drawn a moment later, saved work that arrives, notes
// that move down beside their part.

/** How long the page may still move after an arrival. Slow tablets need about two seconds for the exercises of a lesson. */
const SETTLE_MS = 6000;
const TOUCHES = ["pointerdown", "wheel", "touchstart", "keydown"] as const;

/** Ends the arrival that holds the page now. There is one at a time: a card opened from the Toolkit is not pulled back to where the lesson was left. */
let endLast: () => void = () => {};

/**
 * Runs `place` now, and again whenever the page changes size, until the page has been still for a while
 * or the student does anything: from then on the page is theirs. Returns a function that ends it early.
 */
export function settleAt(place: () => void): () => void {
  endLast();
  place();
  if (typeof ResizeObserver !== "function") return () => {};
  const root = document.getElementById("main") ?? document.body;
  const watch = new ResizeObserver(place);
  const seen = new Set<Element>();
  // The list of notes changes size on its own, beside a page that stays as high as it was.
  for (const el of [root, ...root.querySelectorAll(".passage, .margin")]) if (!seen.has(el)) (seen.add(el), watch.observe(el));
  const end = () => {
    watch.disconnect();
    clearTimeout(timer);
    for (const t of TOUCHES) window.removeEventListener(t, end, true);
  };
  const timer = setTimeout(end, SETTLE_MS);
  for (const t of TOUCHES) window.addEventListener(t, end, { capture: true, passive: true });
  endLast = end;
  return end;
}
