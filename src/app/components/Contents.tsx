// The table of contents: the unit's parts and lessons, and under the open
// lesson its headings, recall questions and practice, each one tap away.
//   - With room beside the lesson it is a panel at the top of the right
//     column that stays there while the page scrolls. It takes no room of its
//     own, so no note is moved, and it gives way while a note or an open proof
//     stands where it would be.
//   - Anywhere else, and whenever it has given way, the same list opens over
//     the page from the right.
//   - Its button is in the bar at the top. When that bar scrolls away with the
//     header, a small button takes its place at the right edge.
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";
import { useCourse } from "../../course/current";
import type { Chapter, Section, Unit } from "../../course/types";
import { contentsOf, contentsUnits, placeInView, placesOfLesson, placesOfPractice, type ContentsStore, type Place } from "../contents";
import { lessonHref } from "../routing";
import { settleAt } from "../settle";
import { underStrip } from "../strip";
import { findSpot, keepClear, viewBox, type Spot } from "../timerPlace";
import type { Progress } from "../useProgress";
import { Prose } from "./Prose";

/** From this width on the right column is wide enough for the panel. styles.css has the same number. */
const BESIDE = "(min-width: 1001px)";
/** The space between the pinned bar and what a jump brings to the top. */
const GAP = 12;

/** The page that is open: a lesson, a part's practice page, or (with neither) one that has no contents of its own. */
export interface ContentsHere {
  unit: Unit | null;
  lesson: Section | null;
  practice: Chapter | null;
}

function useBeside(): boolean {
  const [beside, setBeside] = useState(() => window.matchMedia(BESIDE).matches);
  useEffect(() => {
    const m = window.matchMedia(BESIDE);
    const again = () => setBeside(m.matches);
    m.addEventListener("change", again);
    again();
    return () => m.removeEventListener("change", again);
  }, []);
  return beside;
}

// ---- Places in the page

const find = (id: string): HTMLElement | null => {
  if (id === "recall") return document.getElementById("questions-title");
  if (id === "practice") return document.getElementById("practice-title");
  if (id.startsWith("section:")) return document.getElementById(`practice-${id.slice(8)}`);
  return [...document.querySelectorAll<HTMLElement>(".passage-body > [data-block]")].find((el) => `block:${el.dataset.block}` === id) ?? null;
};
/** Brings a place to just below the pinned bar and holds it there while the page settles. "" is the top of the page. */
function jumpTo(id: string): void {
  const el = id ? find(id) : document.querySelector<HTMLElement>("main h1");
  if (!el) return;
  if (id) settleAt(() => el.isConnected && window.scrollBy({ top: el.getBoundingClientRect().top - underStrip() - GAP, behavior: "instant" }));
  else settleAt(() => window.scrollTo({ top: 0, behavior: "instant" }));
  if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

/**
 * Calls `look` when the page has been scrolled, resized or drawn anew: at most once a frame, or, with `rest`, when nothing has
 * happened for so many ms. And when `again` changes.
 */
function useLookOut(look: () => void, on: boolean, rest = 0, again: unknown = null): void {
  const latest = useRef(look);
  latest.current = look;
  useEffect(() => {
    if (!on) return;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      if (rest) {
        clearTimeout(timer);
        timer = setTimeout(() => latest.current(), rest);
      } else
        frame ||= requestAnimationFrame(() => {
          frame = 0;
          latest.current();
        });
    };
    const main = document.getElementById("main");
    const sized = typeof ResizeObserver === "function" && main ? new ResizeObserver(later) : null;
    if (main) sized?.observe(main);
    // An open proof or a new note can come without the page changing its height.
    const drawn = new MutationObserver(later);
    if (main) drawn.observe(main, { childList: true, subtree: true });
    window.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    later();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      sized?.disconnect();
      drawn.disconnect();
      window.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
    };
  }, [on, rest, again]);
}

function usePlaceInView(places: readonly Place[]): string | null {
  const [at, setAt] = useState<string | null>(null);
  useLookOut(() => {
    const tops = places.flatMap(({ id }) => {
      const el = find(id);
      return el ? [{ id, top: el.getBoundingClientRect().top }] : [];
    });
    const root = document.documentElement;
    const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= root.scrollHeight - 2;
    setAt(placeInView(tops, underStrip() + GAP + 28, { atEnd, bottom: window.innerHeight - 40 }));
  }, places.length > 0);
  return places.length > 0 ? at : null;
}

// ---- The button

export function ContentsButton({ store, page, hasPanel }: { store: ContentsStore; page: string; /** True on a page beside whose text the panel may stand. */ hasPanel: boolean }) {
  const s = useSyncExternalStore(store.subscribe, store.snapshot);
  const beside = useBeside() && hasPanel;
  const shown = s.sheet === page || (beside && s.open && !s.gaveWay);
  return (
    <button type="button" className="strip-button" data-contents-button="" aria-label="Contents" aria-expanded={shown} aria-haspopup={beside ? undefined : "dialog"} onClick={() => store.press(page, beside)}>
      <ListIcon />
      <span className="strip-word">Contents</span>
    </button>
  );
}
const ListIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
    <path d="M6.5 4h9M6.5 9h9M6.5 14h9M2.5 4h.01M2.5 9h.01M2.5 14h.01" />
  </svg>
);

// ---- The list

function List({ here, progress, go }: { here: ContentsHere; progress: Progress; /** Jumps inside this page. */ go: (jump: () => void) => void }) {
  const units = contentsUnits();
  const home = here.unit ?? units[0]!;
  const [unitId, setUnitId] = useState(home.id);
  const unit = units.find((u) => u.id === unitId) ?? home;
  const places = here.lesson ? placesOfLesson(here.lesson) : here.practice ? placesOfPractice(here.practice.sections) : [];
  const at = usePlaceInView(places);
  const box = useRef<HTMLDivElement | null>(null);

  // What is current stays in sight in the list itself; the page behind is not touched. (No layout effect: the sheet around it has to be open.)
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>("[aria-current=location]") ?? box.current?.querySelector<HTMLElement>("[aria-current=page]");
    const scroller = box.current?.closest<HTMLElement>("[data-contents-scroll]");
    if (!el || !scroller) return;
    const [r, s] = [el.getBoundingClientRect(), scroller.getBoundingClientRect()];
    // The title and the choice of a unit stay at the top of it.
    const top = box.current!.querySelector<HTMLElement>(".contents-choice")!.offsetHeight + (scroller.querySelector<HTMLElement>(".contents-head")?.offsetHeight ?? 0);
    if (r.top < s.top + top + 8 || r.bottom > s.bottom - 8) scroller.scrollTop += r.top - s.top - top - 60;
  }, [at, unitId]);

  const inPage = (
    <ul className="contents-places">
      {places.map((p) => (
        <li key={p.id}>
          <button type="button" className="contents-item contents-place" data-place={p.id} aria-current={p.id === at ? "location" : undefined} onClick={() => go(() => jumpTo(p.id))}>
            <span>
              <Prose text={p.text} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
  /** A link to a page, or, to the page that is open, the way back to its top. */
  const link = (slug: string, current: boolean) => ({
    href: lessonHref(slug),
    "aria-current": current ? ("page" as const) : undefined,
    onClick: (e: React.MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      if (!current) return;
      e.preventDefault();
      go(() => jumpTo(""));
    },
  });
  const option = (u: Unit) => (
    <option key={u.id} value={u.id}>
      Unit {u.number}: {u.title}
    </option>
  );
  const plain = units.filter((u) => u.track === undefined);
  return (
    <div className="contents-list" ref={box}>
      <div className="contents-choice">
        <select className="rule-select contents-unit" aria-label="Unit" value={unit.id} onChange={(e) => setUnitId(e.target.value)}>
          {plain.map(option)}
          {Object.entries(useCourse().tracks ?? {}).map(([t, { title }]) => (
            <optgroup key={t} label={title}>
              {units.filter((u) => u.track === t).map(option)}
            </optgroup>
          ))}
        </select>
      </div>
      {contentsOf(unit, progress.units[unit.id]).map((part) => (
        <Fragment key={part.id}>
          <h3 className="contents-part">{part.title}</h3>
          <ol className="contents-lessons">
            {part.lessons.map((l) => {
              const current = l.id === here.lesson?.id;
              return (
                <li key={l.id}>
                  <a className="contents-item" data-lesson={l.slug} {...link(l.slug, current)}>
                    <span className="contents-mark" data-read={l.read ? "" : undefined}>
                      {l.read && (
                        <>
                          <span aria-hidden="true">✓</span>
                          <span className="sr-only">Read: </span>
                        </>
                      )}
                    </span>
                    <span>
                      {l.title}
                      {l.optional && <span className="contents-optional"> (optional)</span>}
                    </span>
                  </a>
                  {current && inPage}
                </li>
              );
            })}
            {part.practice && (
              <li>
                <a className="contents-item contents-practice" data-lesson={part.practice} {...link(part.practice, part.id === here.practice?.id)}>
                  <span className="contents-mark" />
                  <span>All its exercises</span>
                </a>
                {part.id === here.practice?.id && inPage}
              </li>
            )}
          </ol>
        </Fragment>
      ))}
    </div>
  );
}

// ---- Where it stands

interface Shared {
  store: ContentsStore;
  here: ContentsHere;
  progress: Progress;
}

/** Everything of the contents but its button in the bar. `pageKey` names the page that is open: this is drawn afresh for each. */
export function Contents({ store, here, progress, pageKey, pinned }: Shared & { pageKey: string; /** Whether the bar with the button stays at the top. */ pinned: boolean }) {
  const s = useSyncExternalStore(store.subscribe, store.snapshot);
  const beside = useBeside() && !!(here.lesson ?? here.practice);
  useEffect(() => {
    if (!beside) store.placed(true);
  }, [beside, store]);
  useEffect(() => () => store.set({ sheet: "" }), [store]);
  const sheet = s.sheet === pageKey;
  return (
    <>
      {beside && s.open && <Panel key={pageKey} store={store} here={here} progress={progress} />}
      {sheet && createPortal(<Sheet store={store} here={here} progress={progress} />, document.body)}
      <EdgeButton store={store} page={pageKey} covered={sheet || (beside && s.open && !s.gaveWay)} pinned={pinned} />
    </>
  );
}

/** What the panel must not lie over: notes, an exercise that spreads into their column, a question box. */
const IN_ITS_WAY = ".margin > *, .sheet .exercise, .bubble, .ask-chip";
/** Around a spread exercise the lesson card reaches out by its padding (styles.css). */
const AROUND = 34;

function Panel({ store, here, progress }: Shared) {
  const lane = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  const { gaveWay } = useSyncExternalStore(store.subscribe, store.snapshot);
  const look = () => {
    const [el, box] = [panel.current, lane.current];
    const main = box?.parentElement;
    if (!el || !box || !main) return;
    // It begins below what stands at the top of the notes' column: its title, and a line when there are no notes.
    const left = box.getBoundingClientRect().left;
    let from = 0;
    const notes = document.querySelector<HTMLElement>("main > .sheet > .margin");
    if (notes && notes.getBoundingClientRect().right > left)
      for (const child of notes.children) {
        if (child.classList.contains("note")) break;
        from = child.getBoundingClientRect().bottom - main.getBoundingClientRect().top + GAP;
      }
    box.style.top = `${Math.round(from)}px`;
    const at = el.getBoundingClientRect();
    const inTheWay = [...document.querySelectorAll<HTMLElement>(IN_ITS_WAY)].some((x) => {
      const r = x.getBoundingClientRect();
      const more = x.classList.contains("exercise") ? AROUND : 0;
      return r.height > 0 && r.right > at.left && r.left < at.right && r.top - more < at.bottom && r.bottom + more > at.top;
    });
    store.placed(!inTheWay);
  };
  useLayoutEffect(() => {
    look();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLookOut(look, true);
  return (
    <div className="contents-lane" ref={lane}>
      <nav ref={panel} className="contents-panel" aria-labelledby="contents-title" data-contents-scroll="" data-gave-way={gaveWay ? "" : undefined}>
        <div className="contents-head">
          <h2 id="contents-title">Contents</h2>
          <button
            type="button"
            className="btn btn-quiet btn-small"
            onClick={() => {
              store.set({ open: false });
              document.querySelector<HTMLElement>("[data-contents-button]")?.focus({ preventScroll: true });
            }}
          >
            Close
          </button>
        </div>
        <List here={here} progress={progress} go={(jump) => jump()} />
      </nav>
    </div>
  );
}

function Sheet({ store, here, progress }: Shared) {
  const box = useRef<HTMLDialogElement | null>(null);
  const close = useCallback(() => store.set({ sheet: "" }), [store]);
  // A layout effect: when the sheet goes, all of this is done before the jump that closed it.
  useLayoutEffect(() => {
    const el = box.current!;
    const y = window.scrollY;
    const from = document.activeElement as HTMLElement | null;
    el.showModal();
    el.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    return () => {
      if (el.open) el.close();
      from?.focus({ preventScroll: true });
      // The page behind stands as it stood, whatever the browser did with the focus.
      if (window.scrollY !== y) window.scrollTo(0, y);
    };
  }, []);
  return (
    <dialog
      ref={box}
      className="tools-panel contents-sheet"
      aria-labelledby="contents-sheet-title"
      data-contents-scroll=""
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      // A tap beside it closes it.
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="tools-panel-in">
        <div className="tools-panel-head contents-head">
          <h2 id="contents-sheet-title" tabIndex={-1}>
            Contents
          </h2>
          <button type="button" className="btn btn-small" onClick={close}>
            Close
          </button>
        </div>
        <nav aria-labelledby="contents-sheet-title">
          <List
            here={here}
            progress={progress}
            go={(jump) => {
              flushSync(close);
              jump();
            }}
          />
        </nav>
      </div>
    </dialog>
  );
}

/** The Contents button for when the bar with its own is scrolled away. Like the focus timer it moves along the edge of the window to where nothing is in its way. */
function EdgeButton({ store, page, covered, pinned }: { store: ContentsStore; page: string; covered: boolean; pinned: boolean }) {
  const box = useRef<HTMLButtonElement | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  useLookOut(() => {
    const bar = document.querySelector(".course-strip")?.getBoundingClientRect();
    if (!bar || bar.bottom > 8 || !box.current) return setSpot(null);
    const { offsetWidth: width, offsetHeight: height } = box.current;
    const next = findSpot({ width, height }, viewBox(), "top-right", keepClear(".contents-edge", ".margin .note"));
    setSpot((cur) => (cur && cur.left === next.left && cur.top === next.top && cur.free === next.free ? cur : next));
    // Shorter than the focus timer waits, which then finds this button in its new place.
  }, true, 50, pinned);
  const shown = !!spot && spot.free && !covered;
  return (
    <button ref={box} type="button" className="contents-edge" data-shown={shown ? "" : undefined} aria-label="Contents" aria-haspopup="dialog" style={{ left: spot?.left ?? 0, top: spot?.top ?? 0, visibility: shown ? undefined : "hidden" }} onClick={() => store.set({ sheet: page })}>
      <span>
        <ListIcon />
      </span>
    </button>
  );
}
