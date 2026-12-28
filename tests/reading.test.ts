import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LessonWatch, OPEN_DWELL_MS } from "../src/app/reading.ts";

describe("when a lesson counts as opened", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const make = () => {
    const log: string[] = [];
    const watch = new LessonWatch({ opened: () => log.push("opened") });
    watch.start();
    return { log, watch };
  };

  it("records nothing when the lesson is only loaded or passed through", () => {
    const { log, watch } = make();
    vi.advanceTimersByTime(OPEN_DWELL_MS - 1);
    expect(log).toEqual([]);
    watch.stop();
    vi.advanceTimersByTime(60_000);
    expect(log).toEqual([]);
  });

  it("counts as opened after a few seconds, or at the first thing the student does", () => {
    const a = make();
    vi.advanceTimersByTime(OPEN_DWELL_MS);
    expect(a.log).toEqual(["opened"]);
    a.watch.interacted();
    expect(a.log).toEqual(["opened"]);

    const b = make();
    b.watch.interacted();
    expect(b.log).toEqual(["opened"]);
    vi.advanceTimersByTime(60_000);
    expect(b.log).toEqual(["opened"]);
  });

  it("has nothing to say about reading: only the student marks a lesson as read", () => {
    const { log, watch } = make();
    for (let i = 0; i < 50; i++) watch.interacted();
    vi.advanceTimersByTime(3_600_000);
    expect(log).toEqual(["opened"]);
  });
});
