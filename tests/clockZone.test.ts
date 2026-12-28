// Calendar days are the device's local days, wherever the device is. The
// other tests run in whatever zone the machine has (often UTC, where a local
// day and a UTC day are the same thing), so this file sets zones far from UTC.
import { afterAll, describe, expect, it } from "vitest";
import { dayOf, today } from "../src/app/clock.ts";
import { newCard } from "../src/app/review.ts";

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const before = env.TZ;
afterAll(() => {
  if (before === undefined) delete env.TZ;
  else env.TZ = before;
});

describe("local days in other time zones", () => {
  const noonUtc = Date.UTC(2026, 0, 1, 12, 0);

  it("is the next day already, fourteen hours ahead of UTC", () => {
    env.TZ = "Pacific/Kiritimati";
    expect(new Date(noonUtc).getHours()).toBe(2); // the zone really is in force
    expect(dayOf(noonUtc)).toBe("2026-01-02");
    expect(today(noonUtc)).toBe("2026-01-02");
    // A card made then is due the day after the local day.
    expect(newCard("x-a--b", { kind: "exercise", unit: "bake", section: "a", exerciseId: "b" }, noonUtc).due).toBe("2026-01-03");
  });

  it("is still the day before, west of UTC in the small hours", () => {
    env.TZ = "America/Los_Angeles";
    const earlyUtc = Date.UTC(2026, 0, 1, 3, 0);
    expect(dayOf(earlyUtc)).toBe("2025-12-31");
    expect(dayOf(noonUtc)).toBe("2026-01-01");
  });
});
