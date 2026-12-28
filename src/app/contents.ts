// The table of contents: what it lists for a unit and for the lesson that is
// open, which of the open lesson's parts is in view, and whether the panel is
// open. No React.
import { chapterLabel, practiceSlug } from "../course/lookup";
import type { Section, Unit } from "../course/types";
import { browserKey, course } from "../course/current";
import { lessonProgress } from "./exercises/status";
import type { UnitProgress } from "./progress";

/** A place inside the page that is open. */
export interface Place {
  /** `block:<id>` for a heading of the lesson, `recall`, `practice`, or `section:<slug>` on a practice page. */
  id: string;
  /** Page-authored: backticks mean code. */
  text: string;
}
export interface ContentsLesson {
  id: string;
  slug: string;
  title: string;
  read: boolean;
  optional: boolean;
}
export interface ContentsPart {
  id: string;
  title: string;
  lessons: ContentsLesson[];
  /** The hash name of its practice page, or "" when it has no exercises. */
  practice: string;
}

/** The units that have lessons, in the order of the course. */
export const contentsUnits = (units: readonly Unit[] = course().units): Unit[] => units.filter((u) => u.chapters.some((c) => c.sections.length > 0));

/** The parts and lessons of a unit, in order, with the student's read marks. */
export function contentsOf(unit: Unit, saved: UnitProgress | undefined): ContentsPart[] {
  return unit.chapters
    .filter((c) => c.sections.length > 0)
    .map((c) => ({
      id: c.id,
      title: `${chapterLabel(c)}: ${c.title}`,
      practice: c.sections.some((s) => s.exercises.length > 0) ? practiceSlug(c) : "",
      lessons: c.sections.map((s) => ({ id: s.id, slug: s.slug, title: s.title, read: lessonProgress(s.id, saved).readAt !== undefined, optional: !!s.optional })),
    }));
}

/** What a lesson has to jump to, in the order of its page: its headings, the recall questions, the exercises. */
export const placesOfLesson = (s: Section): Place[] => [
  ...s.blocks.flatMap((b) => (b.kind === "h" ? [{ id: `block:${b.id}`, text: b.text }] : [])),
  ...(s.questions.length ? [{ id: "recall", text: "Recall questions" }] : []),
  ...(s.exercises.length ? [{ id: "practice", text: "Practice" }] : []),
];
/** The same for a practice page: the lessons whose exercises it shows. */
export const placesOfPractice = (sections: readonly Section[]): Place[] => sections.filter((s) => s.exercises.length > 0).map((s) => ({ id: `section:${s.slug}`, text: s.title }));

/**
 * The place that is being read: the last one whose heading has come up to
 * `line`; none before the first. At the very end of the page, where the last
 * headings cannot come up that far, the last one that shows.
 */
export function placeInView(tops: readonly { id: string; top: number }[], line: number, end: { atEnd: boolean; bottom: number }): string | null {
  const limit = end.atEnd ? end.bottom : line;
  return tops.filter((t) => t.top <= limit).at(-1)?.id ?? null;
}

// ---- Whether it is open

export const contentsKey = () => browserKey("contents");
type Box = Pick<Storage, "getItem" | "setItem">;
const browserBox = (): Box | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};
/** Open unless the student closed it. */
export function readContentsOpen(box: Box | null = browserBox()): boolean {
  try {
    return box?.getItem(contentsKey()) !== "closed";
  } catch {
    return true;
  }
}

export interface ContentsState {
  /** The panel beside the lesson, where there is room for one. This browser remembers it. */
  open: boolean;
  /** The panel has no place just now: a note or an open proof stands where it would be. */
  gaveWay: boolean;
  /** The page over which the list is open ("" for none): with another page it is gone. */
  sheet: string;
}
/** Outside React state, so that a panel that gives way while the page scrolls does not draw the whole page again. */
export class ContentsStore {
  private state: ContentsState;
  private listeners = new Set<() => void>();
  /** The page on which the student has just asked for the panel, until it has been placed. */
  private asked = "";
  constructor(private box: Box | null = browserBox()) {
    this.state = { open: readContentsOpen(box), gaveWay: false, sheet: "" };
  }
  snapshot = (): ContentsState => this.state;
  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  set(change: Partial<ContentsState>): void {
    const next = { ...this.state, ...change };
    if (next.open === this.state.open && next.gaveWay === this.state.gaveWay && next.sheet === this.state.sheet) return;
    if (next.open !== this.state.open)
      try {
        this.box?.setItem(contentsKey(), next.open ? "open" : "closed");
      } catch {
        // It then lasts for the visit.
      }
    this.state = next;
    this.listeners.forEach((f) => f());
  }
  /** The Contents button of a page: `beside` is true where there is room for the panel. */
  press(page: string, beside: boolean): void {
    if (!beside || (this.state.open && this.state.gaveWay)) this.set({ sheet: page });
    else {
      this.asked = this.state.open ? "" : page;
      this.set({ open: !this.state.open });
    }
  }
  /** Told by the panel whether it has its place. Asked for where it has none, the list opens over the page instead. */
  placed(hasPlace: boolean): void {
    const sheet = this.state.sheet || (hasPlace ? "" : this.asked);
    this.asked = "";
    this.set({ gaveWay: !hasPlace, sheet });
  }
}
