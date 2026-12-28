import { describe, expect, it } from "vitest";
import { plainProse, proseParts } from "../src/app/prose.ts";

describe("the notation of prose", () => {
  it("reads code between backticks and a term between asterisks", () => {
    expect(proseParts("A *guard* is `x > 0`.")).toEqual([
      { kind: "text", text: "A " },
      { kind: "em", text: "guard" },
      { kind: "text", text: " is " },
      { kind: "code", text: "x > 0" },
      { kind: "text", text: "." },
    ]);
    expect(proseParts("*Latency-insensitive design* (and *this*): done")).toEqual([
      { kind: "em", text: "Latency-insensitive design" },
      { kind: "text", text: " (and " },
      { kind: "em", text: "this" },
      { kind: "text", text: "): done" },
    ]);
  });

  it("leaves every other asterisk as it is", () => {
    for (const text of ["2 * 3 * 4", "a*b*c", "a * b", "an asterisk: *", "* a list item *", "**", "x**2 and y**2"]) expect(proseParts(text)).toEqual([{ kind: "text", text }]);
  });

  it("reads nothing inside code as emphasis", () => {
    expect(proseParts("`a *b* c`")).toEqual([{ kind: "code", text: "a *b* c" }]);
    expect(proseParts("`*p` and `*q`")).toEqual([{ kind: "code", text: "*p" }, { kind: "text", text: " and " }, { kind: "code", text: "*q" }]);
  });

  it("gives the words alone for what is spoken", () => {
    expect(plainProse("A *guard* is `x > 0`, and 2 * 3 is 6.")).toBe("A guard is x > 0, and 2 * 3 is 6.");
  });
});
