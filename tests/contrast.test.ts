// The palette lives in the token blocks of src/styles.css, one for each color
// theme (Night twice: by the system's setting and by choice). This computes
// WCAG contrast for every pair the page uses, in each block, so a change of
// palette that makes text or a control hard to see fails here and not in
// someone's eyes.
import { describe, expect, it } from "vitest";
import { LOOKS } from "../src/app/look.ts";

// Read from disk (the test runner hands stylesheets to tests empty). The project has no Node types, hence the loose import.
const fs = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as { readFileSync(path: URL, encoding: string): string };
const css = fs.readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Tokens = Record<string, string>;
type RGB = readonly number[];

/** Every rule that sets `--paper`, by its selector. */
const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*--paper:[^{}]*)\}/g)].map((m) => ({
  selector: m[1]!.trim().replace(/\s+/g, " "),
  tokens: Object.fromEntries([...m[2]!.matchAll(/(--[a-z-]+|color-scheme):\s*([^;]+);/g)].map((t) => [t[1]!.replace(/^--/, ""), t[2]!.trim()])) as Tokens,
}));

const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function luminance(c: RGB): number {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
/** A color with some transparency, as it looks on another. */
function over(color: string, below: RGB): RGB {
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(color)!;
  return below.map((v, i) => Number(m[i + 1]) * Number(m[4]) + v * (1 - Number(m[4])));
}

const SURFACES = ["paper", "sheet", "note", "code", "formula"];
const TEXT = ["ink", "muted", "accent", "done", "warn", "danger"];
const SOLID = [...SURFACES, ...TEXT, "line", "edge", "focus", "accent-ink", "danger-ink", "select", "bar", "bar-rest", "rest"];
const TOKENS = [...SOLID, "mark", "shadow", "color-scheme"];

/** What is read, and what is only seen, as [what, on what, how strongly]. */
function pairs(t: Tokens): { text: [string, number][]; marks: [string, number][] } {
  const c = (name: string) => hex(t[name]!);
  const of = (fgs: string[], bgs: string[]) => fgs.flatMap((fg) => bgs.map((bg): [string, number] => [`${fg} on ${bg}`, contrast(c(fg), c(bg))]));
  return {
    text: [
      ...of(TEXT, SURFACES),
      ...of(["accent-ink"], ["accent"]),
      ...of(["danger-ink"], ["danger"]),
      ...of(["ink"], ["select"]),
      ...SURFACES.map((bg): [string, number] => [`ink on a mark on ${bg}`, contrast(c("ink"), over(t.mark!, c(bg)))]),
    ],
    marks: [...of(["edge", "focus", "accent", "danger", "warn", "done", "rest"], SURFACES), ...of(["bar", "accent"], ["bar-rest", "paper"]), ...of(["rest"], ["bar-rest"])],
  };
}

describe("the palette", () => {
  it("knows black on white is 21 to 1", () => {
    expect(contrast(hex("#000000"), hex("#ffffff"))).toBeCloseTo(21, 5);
    expect(contrast(hex("#777777"), hex("#ffffff"))).toBeLessThan(4.5);
    expect(over("rgb(0 0 0 / 0.5)", [200, 100, 0])).toEqual([100, 50, 0]);
  });

  it("has a block for every theme that can be chosen, and Night once more for the system's setting", () => {
    const chosen = LOOKS.map((l) => l.id).filter((id) => id !== "auto");
    for (const id of chosen) expect(blocks.filter((b) => b.selector.includes(`[data-look="${id}"]`)), id).toHaveLength(1);
    expect(blocks).toHaveLength(chosen.length + 1);
    const nights = blocks.filter((b) => b.selector === ':root:not([data-theme="light"], [data-look])' || b.selector.includes('[data-look="night"]'));
    expect(nights).toHaveLength(2);
    expect(nights[1]!.tokens).toEqual(nights[0]!.tokens);
    // Without a choice the page is Paper.
    expect(blocks[0]!.selector).toBe(':root, [data-look="paper"]');
  });

  it("sets every token in every block, and has no color anywhere else", () => {
    for (const b of blocks) {
      expect(Object.keys(b.tokens).sort(), b.selector).toEqual([...TOKENS].sort());
      for (const t of SOLID) expect(b.tokens[t], `${t} in ${b.selector}`).toMatch(/^#[0-9a-f]{6}$/);
      expect(b.tokens["color-scheme"]).toBe(luminance(hex(b.tokens.paper!)) > 0.3 ? "light" : "dark");
    }
    const outside = css.replace(/\{[^{}]*--paper:[^{}]*\}/g, "");
    expect(outside.match(/#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|oklch|color-mix)\(/g) ?? []).toEqual([]);
    // A name that is used and never set would be no color at all.
    const known = new Set([...TOKENS, "font-body", "font-display", "font-mono", "grain", "notes", "notes-gap", "card-pad", "card-pad-y", "ask-rest", "stage", "visible-height", "covered", "strip"]);
    expect([...new Set([...css.matchAll(/var\(--([a-z-]+)/g)].map((m) => m[1]!))].filter((n) => !known.has(n))).toEqual([]);
  });

  it("changes nothing but colors with a theme: no rule outside the token blocks asks which one is on", () => {
    expect(css.replace(/[^{}]+\{[^{}]*--paper:[^{}]*\}/g, "")).not.toMatch(/data-look|data-theme/);
  });

  for (const { selector, tokens } of blocks) {
    it(`can be read and seen: ${selector}`, () => {
      const { text, marks } = pairs(tokens);
      for (const [what, much] of text) expect(much, what).toBeGreaterThanOrEqual(4.5);
      for (const [what, much] of marks) expect(much, what).toBeGreaterThanOrEqual(3);
    });
  }
});
