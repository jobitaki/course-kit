// The focus timer: 25 minutes of study, then a break of 5 or 10, and so on.
// It belongs to this browser and not to the course: its state is one entry in
// `localStorage`, never the saved data, and nothing about learning, review or
// exams looks at it. Without `localStorage` it works for the visit.
//   - Time is kept by the clock on the wall. A running stage is the moment it
//     ends (`endsAt`), never a count of ticks, so a tab that slept, an iPad
//     that was locked and a reload all find the right time.
//   - A stage that ends while the page is awake leads straight into the next.
//     One that ended while it was away leads to the next stage too, but that
//     one waits for Start: nobody was there to begin it.
//   - Every change reads the entry again first, so that two tabs show one timer.
// No React.
import { browserKey } from "../course/current";
import { dayOf, isDay, type Day } from "./clock";

export type Stage = "study" | "break";
export type BreakMinutes = 5 | 10;
export type Corner = "bottom-left" | "bottom-right" | "top-left" | "top-right";
export const CORNERS: readonly Corner[] = ["bottom-left", "bottom-right", "top-left", "top-right"];

export interface Timer {
  /** Whether the student has turned it on. */
  on: boolean;
  stage: Stage;
  /** When the running stage ends; null while it stands still. */
  endsAt: number | null;
  /** What is left of the stage while it stands still, in milliseconds. */
  left: number;
  breakMinutes: BreakMinutes;
  muted: boolean;
  corner: Corner;
  /** The study stages finished on `day`. */
  day: Day;
  finished: number;
  /** The last change of stage that came by itself: when, and whether the new stage waits for Start. */
  turned: { at: number; waits: boolean } | null;
}

const MINUTE = 60_000;
export const STUDY_MINUTES = 25;
/** A stage that ended longer ago than this ended while the page was away. A hidden tab may be woken only once a minute. */
export const AWAY_MS = 90_000;
/** How long the message about a change of stage stays. */
export const NOTICE_MS = 10_000;

export const stageLength = (t: Pick<Timer, "stage" | "breakMinutes">): number => (t.stage === "study" ? STUDY_MINUTES : t.breakMinutes) * MINUTE;
export const newTimer = (now: number): Timer => ({ on: false, stage: "study", endsAt: null, left: STUDY_MINUTES * MINUTE, breakMinutes: 5, muted: false, corner: "bottom-left", day: dayOf(now), finished: 0, turned: null });

export const timeLeft = (t: Timer, now: number): number => Math.min(stageLength(t), Math.max(0, t.endsAt === null ? t.left : t.endsAt - now));
/** From 0 to 1. */
export const partDone = (t: Timer, now: number): number => 1 - timeLeft(t, now) / stageLength(t);
export const finishedToday = (t: Timer, now: number): number => (t.day === dayOf(now) ? t.finished : 0);
/** Neither begun nor running. */
export const isFresh = (t: Timer): boolean => t.endsAt === null && t.left === stageLength(t);

/** "24:59". A second that has begun still counts, so a full stage shows 25:00 and the end 0:00. */
export function clockText(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export const minutesText = (ms: number): string => `${Math.ceil(ms / MINUTE)} min`;
export const stageName = (t: Pick<Timer, "stage" | "breakMinutes">): string => (t.stage === "study" ? `Study ${STUDY_MINUTES} min` : `Break ${t.breakMinutes} min`);

/** What is said when a stage has ended by itself. */
export function noticeText(t: Timer): string {
  const next = t.stage === "study" ? `Study: ${STUDY_MINUTES} minutes` : `Break: ${t.breakMinutes} minutes`;
  if (!t.turned?.waits) return `${next}.`;
  return `The ${t.stage === "study" ? "break" : "study time"} ended while you were away. ${next}, when you press Start.`;
}

// ---- what can happen to it

/** The next stage, whole and standing still. */
const following = (t: Timer): Timer => {
  const next: Timer = { ...t, stage: t.stage === "study" ? "break" : "study", endsAt: null };
  return { ...next, left: stageLength(next) };
};

/** The timer as it is at `now`: the same object, unless a stage has ended. */
export function settle(t: Timer, now: number): Timer {
  if (t.endsAt === null || now < t.endsAt) return t;
  const { endsAt } = t;
  const day = dayOf(endsAt);
  const counted = t.stage === "study" ? { day, finished: (t.day === day ? t.finished : 0) + 1 } : {};
  const next = { ...following(t), ...counted };
  const waits = now - endsAt > AWAY_MS;
  // The next stage begins where this one ended, not when that was noticed.
  return { ...next, endsAt: waits ? null : endsAt + next.left, turned: { at: now, waits } };
}
export const start = (t: Timer, now: number): Timer => (t.endsAt === null ? { ...t, endsAt: now + t.left, turned: null } : t);
export const pause = (t: Timer, now: number): Timer => (t.endsAt === null || now >= t.endsAt ? settle(t, now) : { ...t, endsAt: null, left: timeLeft(t, now) });
/** The stage from its beginning, standing still. */
export const reset = (t: Timer): Timer => ({ ...t, endsAt: null, left: stageLength(t), turned: null });
/** On to the next stage, running if this one was. A study stage that is skipped is not a finished one. */
export function skip(t: Timer, now: number): Timer {
  const next = { ...following(t), turned: null };
  return t.endsAt === null ? next : start(next, now);
}
/** In a break the new length counts at once: what has passed of it has passed. */
export function setBreak(t: Timer, minutes: BreakMinutes, now: number): Timer {
  if (t.breakMinutes === minutes) return t;
  const next = { ...t, breakMinutes: minutes };
  if (t.stage === "study") return next;
  const left = Math.max(0, stageLength(next) - (stageLength(t) - timeLeft(t, now)));
  // A break that is over by the new length ends now.
  return { ...next, left: left || 1, endsAt: t.endsAt === null ? null : now + left };
}
/** Turned off, it stands still: nothing runs or rings that is not on the page. */
export const turn = (t: Timer, on: boolean, now: number): Timer => (on === t.on ? t : { ...(on ? t : pause(t, now)), on });

// ---- where it is kept

export const timerKey = () => browserKey("timer");

/** What is stored may be anything: null for all that is not a timer. */
export function parseTimer(text: string | null): Timer | null {
  let d: Partial<Record<keyof Timer, unknown>> & { v?: unknown };
  try {
    d = JSON.parse(text ?? "null") as typeof d;
  } catch {
    return null;
  }
  if (typeof d !== "object" || d === null || d.v !== 1) return null;
  const { on, stage, endsAt, left, breakMinutes, muted, corner, day, finished } = d;
  if (typeof on !== "boolean" || typeof muted !== "boolean" || (stage !== "study" && stage !== "break") || (breakMinutes !== 5 && breakMinutes !== 10)) return null;
  if (!CORNERS.includes(corner as Corner) || !isDay(day) || !Number.isSafeInteger(finished) || (finished as number) < 0) return null;
  const whole = stageLength({ stage, breakMinutes });
  if (typeof left !== "number" || !(left > 0 && left <= whole)) return null;
  if (endsAt !== null && !Number.isFinite(endsAt)) return null;
  const turned = d.turned as Timer["turned"] | undefined;
  return {
    on, stage, breakMinutes, muted, left, day,
    endsAt: endsAt as number | null,
    corner: corner as Corner,
    finished: finished as number,
    turned: turned && Number.isFinite(turned.at) && typeof turned.waits === "boolean" ? { at: turned.at, waits: turned.waits } : null,
  };
}

type Box = Pick<Storage, "getItem" | "setItem">;
const browserBox = (): Box | null => {
  try {
    return window.localStorage;
  } catch {
    return null; // Not allowed in this view.
  }
};

/** The one timer of this browser, as this tab sees it. */
export class TimerStore {
  private state: Timer;
  private listeners = new Set<() => void>();
  constructor(
    private box: Box | null = browserBox(),
    private readonly now: () => number = Date.now,
  ) {
    this.state = newTimer(now());
    this.read();
  }

  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  snapshot = (): Timer => this.state;

  /** Takes up what another tab has written. */
  read = (): void => {
    let kept: Timer | null = null;
    try {
      kept = parseTimer(this.box?.getItem(timerKey()) ?? null);
    } catch {
      this.box = null;
    }
    if (kept && JSON.stringify(kept) !== JSON.stringify(this.state)) this.hold(kept);
  };

  /** Applies a change to the timer as it is now, whoever changed it last and whatever has ended since. True when something changed. */
  change(f: (t: Timer, now: number) => Timer): boolean {
    this.read();
    const now = this.now();
    const next = f(settle(this.state, now), now);
    if (next === this.state) return false;
    try {
      this.box?.setItem(timerKey(), JSON.stringify({ v: 1, ...next }));
    } catch {
      // Full, or not allowed. From here on it lives in this tab: what is stored is no longer the truth.
      this.box = null;
    }
    this.hold(next);
    return true;
  }
  /** Moves on if the stage has ended. True in the one tab that did it. */
  settle = (): boolean => this.change((t) => t);

  private hold(t: Timer): void {
    this.state = t;
    this.listeners.forEach((f) => f());
  }
}
