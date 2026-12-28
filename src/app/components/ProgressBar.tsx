import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { useCourse } from "../../course/current";
import { courseCount, currentUnit, lessonsText } from "../courseProgress";
import { arriveAtUnit, landOnUnit } from "../arrive";
import { homeHref, parseHash } from "../routing";
import type { Progress } from "../useProgress";
import type { StripState } from "../useStrip";

const OPTIONAL = "Optional lessons are not counted until you mark them as read.";

/**
 * One thin bar for the whole course, a segment for each unit, as wide as the
 * unit has lessons. Under it one line: the unit the student is in, or the unit
 * they point at. Bar and line are one link to the course map, tall enough for a finger:
 * a segment leads to its unit there, the line to the unit the student is in.
 * `here` is the unit of the page, if it has one; `lastHere` that of the lesson looked at last.
 * The bar stays at the top of the window while the page scrolls, unless the student hides it: then it scrolls away with the header.
 * `extra` stands beside it.
 */
export function ProgressBar({ progress, here, lastHere, at, announce, strip, extra }: { progress: Progress; here: string | null; lastHere: string | null; at: string; announce: (text: string) => void; strip: StripState; extra: ReactNode }) {
  const known = progress.load === "loaded" || progress.load === "off";
  // Until everything has been read from storage there is no number to show, so none is shown.
  const units = known ? progress.units : {};
  const count = courseCount(useCourse().units, units);
  const current = known ? currentUnit(count, units, here, lastHere) : null;
  const [pickedId, setPicked] = useState<string | null>(null);
  const picked = known ? (count.units.find((c) => c.unit.id === pickedId) ?? null) : null;
  const track = useRef<HTMLDivElement | null>(null);
  const resting = useRef<HTMLSpanElement | null>(null);
  const link = useRef<HTMLAnchorElement | null>(null);

  // A tap on a segment leads to the map, which still names that unit. Any other page starts afresh, and so does a tap elsewhere.
  useEffect(() => {
    if (at !== "home") setPicked(null);
  }, [at]);
  useEffect(() => {
    if (pickedId === null) return;
    const away = (e: Event) => !link.current?.contains(e.target as Node) && setPicked(null);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [pickedId]);

  /** The unit at a point: that of the nearest segment, however narrow, but none on the resting line of text itself. */
  const unitAt = (x: number, y: number): string | null => {
    const line = resting.current?.getBoundingClientRect();
    if (line && y >= line.top && x <= line.right) return null;
    const parts = [...(track.current?.children ?? [])].map((el) => el.getBoundingClientRect());
    const away = parts.map((r) => Math.max(r.left - x, x - r.right, 0));
    return count.units[away.indexOf(Math.min(...away))]?.unit.id ?? null;
  };
  const onClick = (e: MouseEvent) => {
    // A click made with the keyboard is at no place: it means the unit that the arrow keys chose.
    const chosen = e.detail > 0 ? unitAt(e.clientX, e.clientY) : pickedId;
    setPicked(chosen);
    // A new tab opens the map as it is.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const to = chosen ?? current?.unit.id ?? here;
    if (!to) return;
    arriveAtUnit(to);
    // From another page the map has to be drawn first, and App.tsx lands there.
    if (parseHash(window.location.hash).view !== "home") return;
    e.preventDefault();
    landOnUnit();
  };
  const onPointer = (e: PointerEvent) => e.pointerType === "mouse" && setPicked(unitAt(e.clientX, e.clientY));
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === " ") {
      e.preventDefault();
      if (!e.repeat) link.current?.click();
      return;
    }
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step || !known || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const from = count.units.indexOf((picked ?? current)!);
    const next = count.units[Math.min(count.units.length - 1, Math.max(0, from + step))];
    if (!next) return;
    setPicked(next.unit.id);
    announce(`Unit ${next.unit.number}: ${next.unit.title}. ${lessonsText(next)} read.`);
  };

  const saved = progress.load === "off" ? " · not saved" : "";
  const rest = current ? `Unit ${current.unit.number} · ${lessonsText(current)} · Course ${count.percent}%${saved}` : progress.load === "failed" ? "Your progress could not be loaded" : "";
  const spoken = current
    ? `Unit ${current.unit.number}, ${current.unit.title}: ${lessonsText(current)} read. Course: ${count.percent}%, ${lessonsText(count)} read. ${OPTIONAL}${saved ? " Progress is not saved in this view." : ""}`
    : rest || "Your progress is loading";
  const bar = (
    <div className="course-bar" data-course-bar={known ? "known" : progress.load}>
      <div ref={track} className="course-track" role="progressbar" aria-label="Lessons read" aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? count.percent : undefined} aria-valuetext={spoken}>
        {count.units.map((c) => (
          <span
            key={c.unit.id}
            className={`course-part${c === current ? " course-part-current" : ""}${c === picked ? " course-part-picked" : ""}`}
            data-bar-unit={c.unit.id}
            data-read={known ? c.read : undefined}
            data-total={known ? c.total : undefined}
            style={{ flexGrow: c.total }}
          >
            <span style={{ width: `${(100 * c.read) / c.total}%` }} />
          </span>
        ))}
      </div>
      <a
        ref={link}
        className="course-link"
        href={homeHref}
        aria-label={`${rest || "Your progress"}. Open the course map at ${picked ? `Unit ${picked.unit.number}` : "this unit"}. The arrow keys choose another unit.`}
        title={OPTIONAL}
        onClick={onClick}
        onPointerMove={onPointer}
        onPointerLeave={(e) => e.pointerType === "mouse" && setPicked(null)}
        onKeyDown={onKeyDown}
        onBlur={() => at !== "home" && setPicked(null)}
      >
        <span ref={resting} className="course-line" data-bar-line="" style={picked ? { visibility: "hidden" } : undefined}>
          {current ? (
            <>
              Unit {current.unit.number} · {current.read} of {current.total}
              <span className="course-word">{current.total === 1 ? " lesson" : " lessons"}</span> · Course {count.percent}%{saved}
            </>
          ) : (
            rest
          )}
        </span>
        {picked && (
          <span className="course-line course-picked" data-bar-picked={picked.unit.id}>
            <span>
              Unit {picked.unit.number}: {picked.unit.title}
            </span>
            <span>&nbsp;· {lessonsText(picked)}</span>
          </span>
        )}
      </a>
    </div>
  );
  return (
    <div className="course-strip" data-pinned={strip.pinned ? "" : undefined}>
      {bar}
      {extra}
      <button
        type="button"
        className="strip-button"
        data-strip-button={strip.pinned ? "hide" : "pin"}
        aria-label={strip.pinned ? "Hide the progress bar while you scroll" : "Pin the progress bar to the top of the screen"}
        title={strip.pinned ? "Hide it while you scroll" : "Keep it in view while you scroll"}
        onClick={() => {
          strip.pin(!strip.pinned);
          announce(strip.pinned ? "The progress bar now scrolls away with the top of the page. Pin keeps it in view again." : "The progress bar stays in view.");
        }}
      >
        {strip.pinned ? "Hide" : "Pin"}
      </button>
    </div>
  );
}
