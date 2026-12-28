import { describe, expect, it } from "vitest";
import { arriveAtBlock, takeBlockArrival } from "../src/app/arrive.ts";

describe("arriving at one part of a lesson", () => {
  it("shows it once, and forgets it when another lesson was opened instead", () => {
    arriveAtBlock("s.one", "tool-a");
    expect(takeBlockArrival("s.one")).toBe("tool-a");
    expect(takeBlockArrival("s.one")).toBe("");
    arriveAtBlock("s.one", "tool-a");
    expect(takeBlockArrival("s.two")).toBe("");
    expect(takeBlockArrival("s.one")).toBe("");
  });
});
