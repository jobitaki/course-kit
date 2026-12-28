// What each part of a lesson is called on its "?" button. A screen reader
// lists the buttons of a page by name, so every name on one lesson must be
// different: the kind of part, its number among its kind, and how it begins.
import { blockKind } from "../course/kinds";
import { blockWords } from "../course/lookup";
import type { Block, CoreBlock } from "../course/types";

const KIND: Record<CoreBlock["kind"], string> = { p: "paragraph", h: "heading", list: "list", example: "example", tool: "tool", graph: "picture" };

/** The first few words of a part, without the marks of the lesson notation. */
function opening(text: string, words = 6): string {
  const plain = text
    .replace(/\$([^$]*)\$/g, "$1")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const all = plain.split(" ");
  return all.length <= words ? plain : `${all.slice(0, words).join(" ")}…`;
}

/** One name per block, in order: "paragraph 3: A term is a value…", "example 2: …", "rule E-IfTrue" (with its number when the lesson shows the rule twice). */
export function blockNames(blocks: readonly Block[]): string[] {
  const seen: Record<string, number> = {};
  const own = blocks.map((b) => blockKind(b.kind)?.name(b as never));
  return blocks.map((b, i) => {
    const n = (seen[b.kind] = (seen[b.kind] ?? 0) + 1);
    const name = own[i];
    if (name !== undefined) return blocks.some((x, k) => k !== i && x.kind === b.kind && own[k] === name) ? `${b.kind} ${name} (${b.kind} ${n} of this lesson)` : `${b.kind} ${name}`;
    if (b.kind === "tool") return `tool: ${opening(b.tool.name)}`;
    return `${KIND[b.kind as CoreBlock["kind"]]} ${n}: ${opening(blockWords(b))}`;
  });
}
