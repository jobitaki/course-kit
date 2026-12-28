import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { anchorHome } from "../exercises/anchors";

/**
 * Puts each saved note level with its part of the lesson, where there is room.
 * A note never moves up over the one before it, and never lies under a card
 * that spreads into the notes' column (an open proof) or under the piece of the
 * lesson card that reaches out around it: it goes below that instead. Only while
 * the notes are a column beside the lesson card; under it they keep their plain
 * order.
 */
export function useNotesAlign(box: RefObject<HTMLElement | null>, card: RefObject<HTMLElement | null> | undefined): void {
  const align = () => {
    const aside = box.current;
    const sheet = card?.current;
    if (!aside || !sheet) return;
    const parts = [...aside.children].filter((n): n is HTMLElement => n instanceof HTMLElement);
    // Most lessons have no notes yet, and measuring the whole page for nothing takes a tenth of a second.
    if (!parts.length) return;
    for (const n of parts) n.style.marginTop = "";
    const left = aside.getBoundingClientRect().left;
    if (left < sheet.getBoundingClientRect().right - 1) return;
    const blocks = [...sheet.querySelectorAll<HTMLElement>("[data-block]")];
    const wide = blocks.map((b) => b.getBoundingClientRect()).filter((r) => r.height > 0 && r.right > left + 1);
    // Around such a card the lesson card reaches out by its own padding and edge (styles.css), and then a gap.
    const clear = (wide.length ? parseFloat(getComputedStyle(sheet).paddingBottom) || 0 : 0) + 13;
    for (const n of parts) {
      const at = n.getBoundingClientRect();
      const id = n.dataset.noteBlock;
      const block = id ? (blocks.find((el) => el.dataset.block === id) ?? blocks.find((el) => el.dataset.block === anchorHome(id))) : undefined;
      let top = at.top;
      if (block && block.getClientRects().length > 0) top = Math.max(top, block.getBoundingClientRect().top);
      // The blocks are in reading order, so one pass finds the first free place.
      for (const w of wide) if (top < w.bottom + clear && top + at.height > w.top - clear) top = w.bottom + clear;
      const down = Math.round(top - at.top);
      if (down > 1) n.style.marginTop = `${down}px`;
    }
  };
  const latest = useRef(align);
  latest.current = align;
  // After every draw (a note added or deleted, a status line come or gone) ...
  useLayoutEffect(() => latest.current());
  // ... and whenever the lesson card changes size (an exercise opened, a proof grown, the tablet turned).
  useEffect(() => {
    const sheet = card?.current;
    if (!sheet) return;
    const again = () => latest.current();
    window.addEventListener("resize", again);
    const sized = typeof ResizeObserver === "function" ? new ResizeObserver(again) : null;
    sized?.observe(sheet);
    return () => {
      window.removeEventListener("resize", again);
      sized?.disconnect();
    };
  }, [card]);
}
