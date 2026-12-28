// The Toolkit: each technique of the course as a named card. A lesson shows a
// tool where it teaches it (a `tool` block); the Toolkit page lists them all.
// Everything here is worked out from the lessons, so a unit that is written
// later adds its tools by having them in its sections. No React, and nothing
// is stored: what is unlocked follows from which lessons are read.
import type { DesignClaim } from "./definition";
import { toolSupport } from "./kinds";
import type { Section, Shape, Tool, Unit, Works } from "./types";

/** What a tool works on; null for a way of working. Without a plug-in that knows better, the side its card names. */
export const toolWorks = (tool: Pick<Tool, "move" | "name" | "side">): Works | null => (toolSupport() ? toolSupport()!.works(tool) : tool.side === "any" ? null : tool.side);
/** The title of the tool's move, or "" when the tool is not one move. */
export const toolMoveTitle = (tool: Pick<Tool, "move" | "name">): string => toolSupport()?.moveTitle(tool) ?? "";
/** The tag for it, in the words of the page. */
export const WORKS_WORDS: Record<Works, string> = { want: "On what you want", know: "On a fact you know", either: "On either" };
/** Whether a tool can be used on `on`. One that works on either is found under both. */
export const canWorkOn = (tool: Tool, on: Works): boolean => {
  const works = toolWorks(tool);
  return works === on || (works === "either" && on !== "either");
};

const SIDE_WORDS: Record<Tool["side"], string> = { want: "you want", know: "you know", any: "" };

/** "you want two things at once: `A ∧ B`", or the shape alone for a tool that starts from neither side. */
export const toolWhen = (tool: Tool): string => [SIDE_WORDS[tool.side], tool.shape].filter(Boolean).join(" ");

/** A tool card as plain text: what the professor reads, and what a "?" on the card quotes. */
export function toolText(tool: Tool): string {
  const move = toolMoveTitle(tool);
  const works = toolWorks(tool);
  return [
    `Tool: ${tool.name}.`,
    `Use it when ${toolWhen(tool)}. ${tool.when}`,
    `It gives you: ${tool.gives}`,
    works ? `It works ${works === "either" ? "on either what you want or a fact you know" : WORKS_WORDS[works].replace("On", "on")}.` : "",
    !toolSupport() ? "" : move ? `In the proof builder this is the move "${move}".` : "It is not one move of the proof builder.",
    tool.books ? `Books call it: ${tool.books}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export interface LocatedTool {
  tool: Tool;
  unit: Unit;
  section: Section;
  /** The id of the block that shows it, for a link to the card. */
  blockId: string;
}

/** Every tool of the given units, in reading order. */
export function toolsOf(units: readonly Unit[]): LocatedTool[] {
  return units.flatMap((unit) =>
    unit.chapters.flatMap((c) => c.sections.flatMap((section) => section.blocks.flatMap((b) => (b.kind === "tool" ? [{ tool: b.tool, unit, section, blockId: b.id }] : [])))),
  );
}

/** How many of the tools for a place are in view at once. A course can hold in a test that the tool for the next step is always among them. */
export const TOOLS_AT_ONCE = 6;
/** The unit whose tools the Toolkit page shows unfolded: the one the student comes from, else the last one with an open tool. */
export function currentToolUnit(groups: readonly ToolkitGroup[], cameFrom: string | null = null): string | undefined {
  return (groups.find((g) => g.unit.id === cameFrom) ?? groups.filter((g) => g.entries.some((e) => e.unlocked)).at(-1) ?? groups[0])?.unit.id;
}
/** For each shape, the tools for it when it is wanted and when it is known. A later shape has a row once a tool for it is open. */
export function toolTable<T extends { tool: Tool; unlocked?: boolean }>(entries: readonly T[]): { shape: Shape; name: string; sign: string; want: T[]; know: T[] }[] {
  const of = (side: "want" | "know", shape: Shape) => entries.filter((e) => e.tool.on?.[side]?.includes(shape));
  return (toolSupport()?.shapes ?? [])
    .map((r) => ({ ...r, want: of("want", r.shape), know: of("know", r.shape) }))
    .filter((r) => (r.later ? [...r.want, ...r.know].some((e) => e.unlocked !== false) : r.want.length + r.know.length > 0));
}

/** The table by claim: each claim with its cards. A claim none of whose cards is open yet has no row, as with the later shapes. */
export function claimTable<T extends { tool: Tool; unlocked?: boolean }>(claims: readonly DesignClaim[], entries: readonly T[]): { claim: DesignClaim; tools: T[] }[] {
  const by = new Map(entries.map((e) => [e.tool.id, e]));
  return claims.map((claim) => ({ claim, tools: claim.tools.flatMap((id) => by.get(id) ?? []) })).filter((r) => r.tools.some((e) => e.unlocked !== false));
}

/** The words of a tool that the filter looks in, in small letters. */
const wordsOf = (t: Tool): string => [t.name, toolWhen(t), t.when, t.gives, toolMoveTitle(t), t.books ?? ""].join(" ").replace(/`/g, "").toLowerCase();
/** The tools in which every word of what was typed is found somewhere, in any order. All of them for a blank. */
export function filterTools<T extends { tool: Tool }>(entries: readonly T[], typed: string): T[] {
  const parts = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => parts.every((x) => wordsOf(e.tool).includes(x)));
}

export interface ToolkitEntry extends LocatedTool {
  /** True when the lesson that teaches the tool has been read. A locked tool shows its name and its lesson only. */
  unlocked: boolean;
}
export interface ToolkitGroup {
  unit: Unit;
  entries: ToolkitEntry[];
}

/**
 * The Toolkit: every tool, by the unit that teaches it, in reading order.
 * `isOpen(unitId, sectionId, blockId)` says whether the card's lesson has been
 * opened (the block is for a card that was in another lesson before); nothing
 * else decides what is unlocked. Units without tools are left out.
 */
export function toolkit(units: readonly Unit[], isOpen: (unitId: string, sectionId: string, blockId: string) => boolean): { groups: ToolkitGroup[]; unlocked: number; total: number } {
  const all = toolsOf(units).map((t): ToolkitEntry => ({ ...t, unlocked: isOpen(t.unit.id, t.section.id, t.blockId) }));
  return { groups: byUnit(all), unlocked: all.filter((e) => e.unlocked).length, total: all.length };
}
/** The same tools under the units that teach them. */
export function byUnit(entries: readonly ToolkitEntry[]): ToolkitGroup[] {
  const out = new Map<string, ToolkitGroup>();
  for (const e of entries) {
    const g = out.get(e.unit.id);
    if (g) g.entries.push(e);
    else out.set(e.unit.id, { unit: e.unit, entries: [e] });
  }
  return [...out.values()];
}
