// The Toolkit beside the work: a "Tools" button in an exercise opens the cards
// of the lessons opened so far in a panel over the page, those for the shapes in
// front of the student first, each as one line that opens on a tap. Nothing on the page behind it moves or is lost.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { byUnit, filterTools, toolkit, TOOLS_AT_ONCE, type ToolkitEntry } from "../../course/toolkit";
import { useCourse } from "../../course/current";
import { toolkitHref } from "../routing";
import { ToolFilter, ToolRow } from "./ToolRows";

/** Says whether a lesson has been opened. Null while an exam is open: an exam is taken without the cards. */
export type ToolsAccess = ((unitId: string, sectionId: string, blockId: string) => boolean) | null;
const Access = createContext<ToolsAccess>(null);
export const ToolsProvider = Access.Provider;

/** Of the open tools, those that may help with what stands in front of the student, the likeliest first. */
export type ToolsHere = (open: readonly ToolkitEntry[]) => ToolkitEntry[];

export function ToolsButton({ here }: { here: ToolsHere }) {
  const isUnlocked = useContext(Access);
  const [open, setOpen] = useState(false);
  if (!isUnlocked) return null;
  return (
    <>
      <button type="button" className="btn btn-small" aria-haspopup="dialog" data-tools="" onClick={() => setOpen(true)}>
        Tools
      </button>
      {open && createPortal(<Panel isUnlocked={isUnlocked} here={here} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function Rows({ entries }: { entries: readonly ToolkitEntry[] }) {
  return (
    <ul className="tool-list">
      {entries.map((e) => (
        <li key={e.tool.id}>
          <ToolRow tool={e.tool} />
        </li>
      ))}
    </ul>
  );
}

function Panel({ isUnlocked, here: hereOf, onClose }: { isUnlocked: NonNullable<ToolsAccess>; here: ToolsHere; onClose: () => void }) {
  const box = useRef<HTMLDialogElement | null>(null);
  const [typed, setTyped] = useState("");
  const [all, setAll] = useState(false);
  const { units } = useCourse();
  const { groups, unlocked, total } = useMemo(() => toolkit(units, isUnlocked), [units, isUnlocked]);
  const open = useMemo(() => groups.flatMap((g) => g.entries).filter((e) => e.unlocked), [groups]);
  // While something is typed there is one list: the tools it is found in.
  const found = filterTools(open, typed);
  const here = typed.trim() ? [] : hereOf(open);
  const rest = byUnit(found.filter((e) => !here.includes(e)));

  useEffect(() => {
    const el = box.current!;
    const y = window.scrollY;
    const from = document.activeElement as HTMLElement | null;
    el.showModal();
    el.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    return () => {
      if (el.open) el.close();
      // The page behind stands as it stood, whatever the browser did with the focus.
      from?.focus({ preventScroll: true });
      if (window.scrollY !== y && el.dataset.leaving === undefined) window.scrollTo(0, y);
    };
  }, []);

  return (
    <dialog
      ref={box}
      className="tools-panel"
      aria-labelledby="tools-panel-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // A tap beside the panel closes it.
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="tools-panel-in">
        <div className="tools-panel-head">
          <h2 id="tools-panel-title" tabIndex={-1}>
            Tools
          </h2>
          <button type="button" className="btn btn-small" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="symbol-help" data-panel-count="">
          {unlocked === 0
            ? "No tool is open yet. A tool opens here once you have opened its lesson."
            : `${unlocked === total ? `All ${total}` : `${unlocked} of ${total}`} tools are open.${unlocked < total ? " The others open when you have opened their lessons." : ""}`}
        </p>
        {unlocked > 0 && <ToolFilter value={typed} onChange={setTyped} found={found.length} />}
        {here.length > 0 && (
          <section data-side="here" aria-labelledby="panel-here">
            <h3 id="panel-here">For the shapes in front of you</h3>
            <Rows entries={all ? here : here.slice(0, TOOLS_AT_ONCE)} />
            {!all && here.length > TOOLS_AT_ONCE && (
              <button type="button" className="btn btn-small" data-more-here="" onClick={() => setAll(true)}>
                Show {here.length - TOOLS_AT_ONCE} more for these shapes
              </button>
            )}
          </section>
        )}
        {rest.map((g) => (
          <section key={g.unit.id} data-unit={g.unit.id} aria-labelledby={`panel-${g.unit.id}`}>
            <h3 id={`panel-${g.unit.id}`}>
              {here.length > 0 && "Other tools, "}Unit {g.unit.number}: {g.unit.title}
            </h3>
            <Rows entries={g.entries} />
          </section>
        ))}
        <p>
          <a
            className="btn"
            href={toolkitHref}
            onClick={() => {
              box.current!.dataset.leaving = "";
            }}
          >
            Open the Toolkit page
          </a>
        </p>
      </div>
    </dialog>
  );
}
