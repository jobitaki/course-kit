// The lesson text the professor is shown with a question. A long section does
// not fit whole, and cutting it at a fixed length used to drop its end: the
// part asked about might be the part cut off. So the context is built around
// the part that was asked about: that part in full, the part before it and
// the two after it, the section's title, and one line that lists every part
// of the section so the professor knows what else the lesson holds.
// It stays under the limit by construction, not by clipping.
import { blockKind } from "../course/kinds";
import { blockPlainText, blockWords } from "../course/lookup";
import type { Block, CoreBlock, Section } from "../course/types";

/** The most text of a lesson that is sent with one question. */
export const PASSAGE_LIMIT = 6000;
/** How many words of a part its entry in the list of parts shows. */
const OUTLINE_WORDS = 7;

const KIND: Record<CoreBlock["kind"], string> = { p: "paragraph", h: "heading", list: "list", example: "example", tool: "tool", graph: "picture" };
/** A part of a plug-in's kind goes by the name the plug-in gives it: "rule E-If". Null for the kit's own kinds. */
const ownName = (b: Block): string | null => {
  const kind = blockKind(b.kind);
  return kind ? `${b.kind} ${kind.name(b as never)}` : null;
};

/** A part's entry in the list of parts: a rule or a tool by its name, anything else by how it begins. */
export function blockHeading(b: Block): string {
  const own = ownName(b);
  if (own !== null) return own;
  if (b.kind === "tool") return `tool "${b.tool.name}"`;
  const words = blockWords(b).replace(/`/g, "").split(/\s+/).filter(Boolean);
  const start = words.slice(0, OUTLINE_WORDS).join(" ");
  return `${KIND[b.kind as CoreBlock["kind"]]} "${start.slice(0, 60)}${words.length > OUTLINE_WORDS || start.length > 60 ? "…" : ""}"`;
}

/**
 * What the professor reads of a section for a question asked at `blockId`.
 * The asked part is always there in full. When `blockId` is not a part of
 * the lesson text (a question about the lesson as a whole, a recall question
 * or an exercise), the parts are given in order from the start for as long as
 * they fit, and the list of parts says what follows.
 */
export function passageContext(section: Section, blockId: string, limit = PASSAGE_LIMIT): string {
  const blocks = section.blocks;
  const at = blocks.findIndex((b) => b.id === blockId);
  const part = (i: number, asked = false) => `[Part ${i + 1}${asked ? ", the part the student asked about" : ""}]\n${blockPlainText(blocks[i]!)}`;
  const head = `${section.title} (${section.ref})`;
  const full = (i: number) => (asked: boolean) => part(i, asked);
  const join = (outline: string, parts: string[], tail = "") => [head, outline, ...parts, tail].filter(Boolean).join("\n\n");

  // Which parts are given in full, in the order they are tried.
  const wanted = at >= 0 ? [at, at - 1, at + 1, at + 2].filter((i) => i >= 0 && i < blocks.length) : blocks.map((_, i) => i);
  // The list of parts gives way first when room is short: its entries are shortened to the kind of part, then left out.
  const outlines = [
    `The parts of this lesson, in order: ${blocks.map((b, i) => `${i + 1}. ${blockHeading(b)}`).join("; ")}.`,
    `This lesson has ${blocks.length} parts: ${blocks.map((b, i) => `${i + 1}. ${ownName(b) ?? KIND[b.kind as CoreBlock["kind"]]}`).join("; ")}.`,
    `This lesson has ${blocks.length} parts.`,
  ];
  const build = (outline: string): string | null => {
    const chosen: number[] = [];
    const text = (extra?: number) => {
      const shown = [...chosen, ...(extra === undefined ? [] : [extra])].sort((a, b) => a - b);
      const missing = at < 0 && shown.length < blocks.length ? `[Parts ${shown.length + 1} to ${blocks.length} are not shown in full here.]` : "";
      return join(outline, shown.map((i) => full(i)(i === at)), missing);
    };
    for (const i of wanted) {
      if (text(i).length <= limit) chosen.push(i);
      // The part asked about must be there whole; for a whole-lesson question the parts stop at the first that does not fit.
      else if (i === at) return null;
      else if (at < 0) break;
    }
    return text();
  };
  for (const outline of outlines) {
    const out = build(outline);
    if (out !== null) return out;
  }
  // A single part longer than the limit (no lesson has one; a test says so): the part itself, as much as fits.
  return join("", [part(Math.max(at, 0), at >= 0)]).slice(0, limit);
}
