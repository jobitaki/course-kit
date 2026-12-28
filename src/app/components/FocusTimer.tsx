import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { allowSound, chime } from "../chime";
import {
  clockText, finishedToday, isFresh, minutesText, NOTICE_MS, noticeText, partDone, pause, reset, setBreak, skip, stageName, start, timeLeft, timerKey, turn, type BreakMinutes, type Corner, type TimerStore,
} from "../timer";
import { findSpot, keepClear, nearestCorner, viewBox, type Spot } from "../timerPlace";

/** The button in the header that turns the timer on and off. */
export function TimerButton({ store, onTurnOn }: { store: TimerStore; onTurnOn: () => void }) {
  const on = useSyncExternalStore(store.subscribe, () => store.snapshot().on);
  return (
    <button
      type="button"
      className="timer-button"
      aria-pressed={on}
      aria-label="Focus timer"
      title="Focus timer"
      onClick={() => {
        allowSound();
        store.change((t, now) => turn(t, !on, now));
        if (!on) onTurnOn();
      }}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="10" r="7.75" />
        <path d="M10 5.5V10l3 2" />
      </svg>
    </button>
  );
}

const otherSide = (c: Corner): Corner => (c.endsWith("left") ? (c.replace("left", "right") as Corner) : (c.replace("right", "left") as Corner));

/**
 * The floating timer: a small bar in a corner, or the whole of it. `quiet`
 * while an exam is being answered: it then stays small and says and sounds
 * nothing, unless the student opens it.
 */
export function FocusTimer({ store, open, setOpen, quiet, announce }: { store: TimerStore; open: boolean; setOpen: (open: boolean) => void; quiet: boolean; announce: (text: string) => void }) {
  const t = useSyncExternalStore(store.subscribe, store.snapshot);
  const [now, setNow] = useState(Date.now);
  const box = useRef<HTMLDivElement | null>(null);
  const still = quiet && !open;
  const stillRef = useRef(still);
  stillRef.current = still;

  // An exam that begins folds it.
  useEffect(() => {
    if (quiet) setOpen(false);
  }, [quiet, setOpen]);

  // ---- time
  const look = useCallback(() => {
    store.read();
    const { on, endsAt } = store.snapshot();
    const late = endsAt === null ? 0 : Date.now() - endsAt;
    // Of two tabs, the one that is looked at moves on, and rings; one in the background does it only when no other has.
    if (on && late >= (document.visibilityState === "visible" ? 0 : 1500) && store.settle()) {
      const after = store.snapshot();
      if (!after.muted && !stillRef.current) chime(after.stage === "study");
    }
    setNow(Date.now());
  }, [store]);
  useEffect(() => {
    if (!t.on) return;
    look();
    const { endsAt } = t;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      // At the next full second of the time that is left.
      const wait = endsAt === null ? 15_000 : Math.max(20, ((endsAt - Date.now()) % 1000) + 15);
      timer = setTimeout(() => (look(), next()), wait);
    };
    next();
    return () => clearTimeout(timer);
  }, [t.on, t.endsAt, t, look]);
  useEffect(() => {
    const back = () => document.visibilityState === "visible" && look();
    const onStorage = (e: StorageEvent) => (e.key === timerKey() || e.key === null) && look();
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", back);
    window.addEventListener("pageshow", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", back);
      window.removeEventListener("pageshow", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [look]);
  // After a reload the timer runs on, and the first touch of the page lets it sound again.
  useEffect(() => {
    if (!t.on || t.muted) return;
    const touched = () => allowSound();
    document.addEventListener("pointerup", touched, { once: true });
    document.addEventListener("keydown", touched, { once: true });
    return () => {
      document.removeEventListener("pointerup", touched);
      document.removeEventListener("keydown", touched);
    };
  }, [t.on, t.muted]);

  // ---- what is said at a change of stage, in every tab that is looked at
  const said = t.turned;
  const notice = t.on && !still && said && now - said.at < NOTICE_MS ? noticeText(t) : "";
  const told = useRef(0);
  useEffect(() => {
    if (!notice || !said || told.current === said.at || document.visibilityState !== "visible") return;
    told.current = said.at;
    announce(notice);
  }, [notice, said, announce]);

  // ---- place
  const [spot, setSpot] = useState<Spot | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const placed = useRef<string>("");
  const settlePlace = useCallback(
    (first: boolean) => {
      const el = box.current;
      if (!el || dragRef.current) return;
      const { corner } = store.snapshot();
      const next = findSpot({ width: el.offsetWidth, height: el.offsetHeight }, viewBox(), corner, keepClear());
      // The whole timer over something that is needed: it folds, and the bar finds a place. Just opened, it stays as asked.
      if (!next.free && !first && el.dataset.timer === "open") return setOpen(false);
      setSpot((cur) => (cur && cur.left === next.left && cur.top === next.top && cur.free === next.free ? cur : next));
    },
    [store, setOpen],
  );
  // When its own size or corner changes: at once, before it is seen.
  useLayoutEffect(() => {
    if (!t.on) return void (placed.current = "");
    const how = `${open} ${t.corner}`;
    settlePlace(placed.current !== how);
    placed.current = how;
  }, [t.on, open, t.corner, notice, settlePlace]);
  // When the page under it changes: when that has come to rest.
  useEffect(() => {
    if (!t.on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => settlePlace(false), 90);
    };
    const seen = new MutationObserver((list) => list.some((m) => !box.current?.contains(m.target)) && later());
    seen.observe(document.body, { childList: true, subtree: true });
    const vv = window.visualViewport;
    window.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    document.addEventListener("focusin", later);
    vv?.addEventListener("resize", later);
    vv?.addEventListener("scroll", later);
    return () => {
      clearTimeout(timer);
      seen.disconnect();
      window.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
      document.removeEventListener("focusin", later);
      vv?.removeEventListener("resize", later);
      vv?.removeEventListener("scroll", later);
    };
  }, [t.on, settlePlace]);

  // ---- dragging it to another corner
  const draggedAt = useRef(0);
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary || endDrag.current) return;
    const r = box.current!.getBoundingClientRect();
    const [x, y] = [e.clientX, e.clientY];
    let moved = false;
    // On the window: a quick mouse is off the timer before the first move is told.
    const move = (m: globalThis.PointerEvent) => {
      if (m.pointerId !== e.pointerId || (!moved && Math.hypot(m.clientX - x, m.clientY - y) < 8)) return;
      moved = true;
      setDrag({ x: r.left + m.clientX - x, y: r.top + m.clientY - y });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      endDrag.current = null;
    };
    const end = (m: globalThis.PointerEvent) => {
      if (m.pointerId !== e.pointerId) return;
      stop();
      if (!moved) return;
      draggedAt.current = Date.now();
      dragRef.current = null;
      setDrag(null);
      if (m.type === "pointerup") {
        const corner = nearestCorner(r.left + m.clientX - x + r.width / 2, r.top + m.clientY - y + r.height / 2, viewBox());
        store.change((cur) => (cur.corner === corner ? cur : { ...cur, corner }));
      }
      settlePlace(true);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    endDrag.current = stop;
  };

  if (!t.on) return null;
  const left = timeLeft(t, now);
  const running = t.endsAt !== null;
  const done = `${(100 * partDone(t, now)).toFixed(2)}%`;
  const name = t.stage === "study" ? "Study" : "Break";
  const act = (f: Parameters<TimerStore["change"]>[0]) => () => {
    store.change(f);
    setNow(Date.now());
  };
  /** Folding or opening takes the focused button away: the focus goes to what took its place. */
  const show = (next: boolean) => {
    setOpen(next);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(next ? "[data-timer-run]" : ".timer-pill")?.focus({ preventScroll: true }));
  };
  const hide = () => {
    store.change((cur, at) => turn(cur, false, at));
    document.querySelector<HTMLElement>(".timer-button")?.focus({ preventScroll: true });
  };
  const at = drag ?? { x: spot?.left ?? 0, y: spot?.top ?? 0 };
  return (
    <div
      ref={box}
      className="timer"
      role="group"
      aria-label="Focus timer"
      data-timer={open ? "open" : "bar"}
      data-stage={t.stage}
      data-side={t.corner.endsWith("left") ? "left" : "right"}
      data-running={running}
      // Where the bar has no free place at all it is only drawn, faintly, and does not take a tap meant for what is under it.
      data-no-place={!open && !drag && spot && !spot.free ? "" : undefined}
      style={{ left: at.x, top: at.y, visibility: spot || drag ? undefined : "hidden" }}
      onPointerDown={onPointerDown}
      onClickCapture={(e) => {
        // The click that ends a drag is no tap.
        if (Date.now() - draggedAt.current < 80 && e.detail > 0) e.stopPropagation();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        show(false);
      }}
    >
      {notice && <p className="timer-notice">{notice}</p>}
      {!open ? (
        <button type="button" className="timer-pill" aria-expanded={false} aria-label={`${name}: ${minutesText(left)} left${running ? "" : isFresh(t) ? ", not started" : ", paused"}. Open the focus timer`} onClick={() => show(true)}>
          <span className="timer-pill-in">
            <span className="timer-small">
              <span>{name}</span>
              <span>{running ? minutesText(left) : !isFresh(t) ? "paused" : t.turned?.waits ? "ready" : minutesText(left)}</span>
            </span>
            <span className="timer-track">
              <span style={{ width: done }} />
            </span>
          </span>
        </button>
      ) : (
        <div className="timer-card">
          <div className="timer-head">
            <span className="timer-stage">{stageName(t)}</span>
            <button type="button" className="btn btn-quiet btn-small" aria-expanded={true} onClick={() => show(false)}>
              Collapse
            </button>
          </div>
          <p className="timer-time" role="timer" aria-live="off">
            {clockText(left)}
          </p>
          <div className="timer-track" role="progressbar" aria-label="How much of this stage has passed" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100 * partDone(t, now))}>
            <span style={{ width: done }} />
          </div>
          <div className="timer-row">
            <button
              type="button"
              className="btn btn-small btn-primary"
              data-timer-run=""
              onClick={() => {
                allowSound();
                act(running ? pause : start)();
              }}
            >
              {running ? "Pause" : "Start"}
            </button>
            <button type="button" className="btn btn-small" onClick={act(reset)}>
              Reset
            </button>
            <button type="button" className="btn btn-small" onClick={act(skip)}>
              Skip<span className="sr-only"> to the next stage</span>
            </button>
          </div>
          <div className="timer-row timer-break" role="group" aria-label="Length of a break">
            <span>Break</span>
            <span className="segmented">
              {([5, 10] as BreakMinutes[]).map((m) => (
                <button key={m} type="button" className="btn btn-small segment" aria-pressed={t.breakMinutes === m} onClick={act((cur, when) => setBreak(cur, m, when))}>
                  {m} min
                </button>
              ))}
            </span>
          </div>
          <p className="timer-count" data-finished={finishedToday(t, now)}>
            Study stages finished today: {finishedToday(t, now)}
          </p>
          <div className="timer-row timer-foot">
            <button
              type="button"
              className="btn btn-quiet btn-small"
              aria-pressed={!t.muted}
              onClick={() => {
                allowSound();
                store.change((cur) => ({ ...cur, muted: !cur.muted }));
              }}
            >
              Sound: {t.muted ? "off" : "on"}
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={act((cur) => ({ ...cur, corner: otherSide(cur.corner) }))}>
              Move {t.corner.endsWith("left") ? "right" : "left"}
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={hide}>
              Hide
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
