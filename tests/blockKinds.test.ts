// Two kinds of block for longer lessons: a heading and a list.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { blockNames } from "../src/app/blockNames.ts";
import { BlockView } from "../src/app/components/BlockView.tsx";
import { blockPlainText, findSection } from "../src/course/lookup.ts";
import type { Block } from "../src/course/types.ts";
import { blockHeading, passageContext } from "../src/professor/passage.ts";

const BLOCKS: Block[] = [
  { id: "head", kind: "h", text: "The order of `Γ`" },
  { id: "items", kind: "list", items: ["Take `t`.", "Assume the rest."] },
  { id: "steps", kind: "list", items: ["First.", "Then."], numbered: true },
];

describe("a heading and a list in a lesson", () => {
  it("are drawn as such, in the notation of a paragraph", () => {
    const [h, ul, ol] = BLOCKS.map((block) => renderToStaticMarkup(createElement(BlockView, { block })));
    expect(h).toMatch(/^<h2[^>]*>.*<code[^>]*>.*<\/h2>$/);
    expect(ul).toMatch(/^<ul[^>]*><li>.*<\/li><li>.*<\/li><\/ul>$/);
    expect(ol).toMatch(/^<ol/);
  });
  it("have names for their buttons, and words for the professor", () => {
    expect(blockNames(BLOCKS)).toEqual(["heading 1: The order of Γ", "list 1: Take t. Assume the rest.", "list 2: First. Then."]);
    expect(blockPlainText(BLOCKS[2]!)).toBe("1. First.\n2. Then.");
    const s = { ...findSection("more.kinds.proofs")!.section, blocks: BLOCKS };
    expect(passageContext(s, "items")).toContain("- Take `t`.\n- Assume the rest.");
    expect(passageContext(s, "items")).toContain('list "Take t.');
    expect(blockHeading({ id: "r", kind: "rule", calculus: "arith", rule: "E-IfTrue" })).toBe("rule E-IfTrue");
  });
});
