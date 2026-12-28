// Lookups over the course data, and the plain-text form of a lesson that the
// professor reads. No React here.
import { course, perCourse } from "./current";
import type { PracticeWords } from "./definition";
import { blockKind, kindOf } from "./kinds";
import { toolText } from "./toolkit";
import type { Block, Chapter, Concept, CoreBlock, Section, Unit } from "./types";

export interface Located {
  unit: Unit;
  chapter: Chapter;
  section: Section;
}

/** Every written section, in reading order. */
export const allSections = perCourse((c): Located[] => c.units.flatMap((unit) => unit.chapters.flatMap((chapter) => chapter.sections.map((section) => ({ unit, chapter, section })))));

export const findSection = (id: string): Located | null => allSections().find((l) => l.section.id === id) ?? null;
/** The id of the lesson that has an exercise, wherever the exercise is shown. */
export const lessonOf = (exerciseId: string): string | undefined => allSections().find((l) => l.section.exercises.some((e) => e.id === exerciseId))?.section.id;
export const findSectionBySlug = (slug: string): Located | null => allSections().find((l) => l.section.slug === slug) ?? null;

/**
 * The ideas a student has been taught by the end of a section: what the
 * section itself teaches and what the sections before it in its chapter do.
 * Each chapter starts again, because its first sections explain their own
 * words. An unknown section has been taught nothing.
 */
export function taughtBy(sectionId: string): ReadonlySet<Concept> {
  const at = findSection(sectionId);
  const out = new Set<Concept>();
  if (!at) return out;
  for (const s of at.chapter.sections) {
    for (const c of s.teaches ?? []) out.add(c);
    if (s.id === sectionId) break;
  }
  return out;
}

/** A chapter with its unit. */
export interface LocatedChapter {
  unit: Unit;
  chapter: Chapter;
}

/** The chapters that have exercises, in reading order. Each has a practice page. */
export function practiceChapters(): LocatedChapter[] {
  return course().units.flatMap((unit) => unit.chapters.filter((c) => c.sections.some((s) => s.exercises.length > 0)).map((chapter) => ({ unit, chapter })));
}

/** The hash name of a chapter's practice page: "ch3-practice", or the chapter's own (`practice`) when it is not a chapter of the book. */
export const practiceSlug = (chapter: Pick<Chapter, "number" | "practice">): string => chapter.practice ?? `ch${chapter.number}-practice`;

/** What a chapter is called: "Chapter 3", or its own label ("Part A") when it is not a chapter of the book. */
export const chapterLabel = (chapter: Pick<Chapter, "number" | "label">): string => chapter.label ?? `Chapter ${chapter.number}`;
/** The same inside a sentence: "chapter 3", "Part A". */
export const chapterInText = (chapter: Pick<Chapter, "number" | "label">): string => chapter.label ?? `chapter ${chapter.number}`;

/** The written sections of the units under one heading of the map; of the main line for `undefined`. */
export const sectionsOfTrack = (track: string | undefined): Located[] => allSections().filter((l) => l.unit.track === track);

export const findPracticeChapter = (slug: string): LocatedChapter | null => practiceChapters().find((c) => practiceSlug(c.chapter) === slug) ?? null;
export const findChapter = (id: string): LocatedChapter | null => practiceChapters().find((c) => c.chapter.id === id) ?? null;

/** The sections before and after one, across chapters and units. A part of the course with a heading of its own (`Unit.track`) begins with nothing before it. */
export function neighbours(sectionId: string): { previous: Located | null; next: Located | null } {
  const i = allSections().findIndex((l) => l.section.id === sectionId);
  if (i < 0) return { previous: null, next: null };
  const before = allSections()[i - 1];
  return { previous: before && before.unit.track === allSections()[i]!.unit.track ? before : null, next: allSections()[i + 1] ?? null };
}

/** How the page checks the exercises of a part of the course. */
export const practiceWords = (track: string | undefined): PracticeWords => (track ? course().tracks?.[track]?.practice : undefined) ?? course().words.practice;
/** What a lesson says over its exercises. */
export function practiceLede(section: Section, track: string | undefined): string {
  const kinds = [...new Set(section.exercises.map((ex) => ex.kind))].map((kind) => kindOf({ kind }));
  if (kinds.length === 1 && kinds[0]!.lede) return kinds[0]!.lede.alone;
  return practiceWords(track).lesson + kinds.flatMap((k) => (k.lede ? [` ${k.lede.beside}`] : [])).join("");
}

/** The words of a block that is not a tool card, as the lesson has them. "" for a kind that a plug-in draws. */
export function blockWords(block: Block): string {
  const b = block as CoreBlock;
  if (b.kind === "graph") return b.caption;
  if (b.kind === "list") return b.items.join(" ");
  return b.kind === "p" || b.kind === "h" || b.kind === "example" ? b.text : "";
}

/** A block as plain text: what the professor is shown, and what a "?" question quotes. */
export function blockPlainText(block: Block): string {
  const own = blockKind(block.kind);
  if (own) return own.text(block as never);
  const b = block as CoreBlock;
  if (b.kind === "h") return `Heading: ${b.text}`;
  if (b.kind === "list") return b.items.map((x, i) => `${b.numbered ? `${i + 1}.` : "-"} ${x}`).join("\n");
  if (b.kind === "example") return `Example: ${b.text}`;
  if (b.kind === "tool") return toolText(b.tool);
  if (b.kind === "graph") return `Picture: ${b.caption}`;
  return b.text;
}

/** The lesson text of a section. The retrieval questions and their answers are left out on purpose. */
export function sectionPlainText(s: Section): string {
  return [s.title, ...s.blocks.map(blockPlainText)].join("\n\n");
}
