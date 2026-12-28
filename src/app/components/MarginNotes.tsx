import { useRef, type ReactNode, type RefObject } from "react";
import type { Threads } from "../useThreads";
import { useNotesAlign } from "./useNotesAlign";

/** The saved questions of one section, shown beside the lesson (below it on a narrow screen). */
export function MarginNotes({ threads, count, live, notice, children, alignTo }: { threads: Threads; count: number; live: ReactNode; notice?: string; children: ReactNode; /** The lesson card: while the notes stand beside it, each note is moved down to the part it is about. */ alignTo?: RefObject<HTMLElement | null> }) {
  const box = useRef<HTMLElement | null>(null);
  useNotesAlign(box, alignTo);

  const { loadState, cachedOnly, slow } = threads;
  const status =
    loadState === "off"
      ? "Questions you ask are not saved in this view."
      : loadState === "failed"
        ? "Your saved questions could not be loaded."
        : loadState === "loaded"
          ? cachedOnly
            ? "Showing the copy kept in this browser. It may be out of date."
            : ""
          : slow
            ? "Your saved questions can't be reached yet. Still trying."
            : "Looking for your saved questions…";
  return (
    <aside className="margin" aria-labelledby="margin-title" ref={box}>
      <h2 id="margin-title" tabIndex={-1}>
        Margin notes
      </h2>
      {status && <p className="margin-status">{status}</p>}
      {loadState === "failed" && (
        <button type="button" className="btn btn-small" onClick={threads.reload}>
          Try loading again
        </button>
      )}
      {count === 0 && !live && (loadState === "off" || (loadState === "loaded" && !cachedOnly)) && (
        <p className="margin-empty">No questions on this lesson yet. When you ask the professor something, the answer is kept here.</p>
      )}
      {threads.notice && <p className="notice">{threads.notice}</p>}
      {notice && <p className="notice">{notice}</p>}
      {children}
      {live}
    </aside>
  );
}
