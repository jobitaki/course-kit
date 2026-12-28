// Everything the kit is told about a course. A course builds one of these and
// hands it to `mountCourse`; the kit never imports from a course.
import type { ReactNode } from "react";
import type { MovedData } from "./moved";
import type { SubjectPlugin } from "./plugin";
import type { Exercise, Section, Unit } from "./types";

/** A part of the course map that stands under a heading of its own. Exams look back over units of their own part only. */
export interface Track {
  title: string;
  about: string;
  /** Which way is the short one, for a student who wants to get to the last unit. Shown when a unit of the part has optional lessons. */
  shortWay?: string;
  /** Gives the part a way in of its own at the top of the map, for one that needs nothing from what stands before it: "Start <wayIn>: …". */
  wayIn?: string;
  /** How the page checks the exercises of this part, when that is not as in the rest of the course (`words.practice`). */
  practice?: PracticeWords;
}
export interface PracticeWords {
  /** Over the exercises of a lesson. */
  lesson: string;
  /** Finishes "The page checks …" at the top of a chapter's practice page. */
  checks: string;
}

export interface CourseWords {
  /** Under the heading of the course map. */
  lede: ReactNode;
  practice: PracticeWords;
}

/** One line of the Toolkit's table by claim: something one may want to say, and the tools for it in the order to try them. */
export interface DesignClaim {
  /** Letters, digits and dashes, unique here. */
  id: string;
  /** The claim as one would say it, in the notation of a paragraph. */
  says: string;
  /** Ids of tool cards (`Tool.id`). */
  tools: readonly string[];
}

/** The page that collects the `tool` blocks of the lessons. */
export interface ToolkitWords {
  /** The small line over its title. */
  tag: string;
  lede: string;
  /** Its line on the course map. */
  onMap: string;
  claims?: { title: string; rows: readonly DesignClaim[] };
}

/** What the professor is told that only this course knows. The rules on hints, verdicts and quoting are the kit's own. */
export interface ProfessorWords {
  /** Who the professor is, in lines of the prompt. Ends with "Follow these rules on every answer." */
  persona: readonly string[];
  /** Rule 1 where the lesson is in the book: what to cite. Its first line begins with "1. ". */
  citeBook: readonly string[];
  /** Rule 1 for a lesson the book has no section for: asked for one, the professor would make it up. */
  citeLesson: readonly string[];
  /** Whether a section's `ref` names a section of the book. */
  isBookRef(ref: string): boolean;
  /** Rule 6: who the student is, and which words need saying. Its first line begins with "6. ". */
  student: readonly string[];
  /** The signs of the course, as an example of Unicode notation in rule 7: "(→ λ ⊢)". */
  signs: string;
  /** What a free question is told about the course, before the student's progress. */
  course: readonly string[];
  /** What the student is working towards. It goes along wherever their own design may come up. */
  project?: string;
}

/** All of it can be left out. */
export interface ReviewOptions {
  /** Points a day until the student chooses for themselves: a card is one, a heavy one two. `null`: no limit. 10 when left out. */
  dailyLimit?: number | null;
  /** Minutes a card takes, by kind of exercise, and for "question", "thread" and "quiz" (one quiz question). Used until the student's own times are known. */
  minutes?: Readonly<Record<string, number>>;
  /** From this many days away on, review is recommended before the next lesson. 7 when left out. */
  awayDays?: number;
  /** From this many days away on, the student is welcomed back with a small share of cards. 14 when left out. */
  welcomeDays?: number;
  /** The points of that share. 5 when left out. */
  welcomeLimit?: number;
}

export interface CourseDefinition {
  /** The name at the top of every page. */
  title: string;
  /**
   * What this course's saved data goes by: `data/users/<uid>/<storageKey>/…` in the store and `<storageKey>-…` in the browser.
   * Never change it once students have saved work.
   */
  storageKey: string;
  /** Every unit, in reading order. */
  units: readonly Unit[];
  /** By the `track` that units name. */
  tracks?: Readonly<Record<string, Track>>;
  /** Questions only an exam asks, by section id. */
  examOnly?: Readonly<Record<string, readonly Exercise[]>>;
  /** What has changed place or meaning since students saved work on it. */
  moved?: Partial<MovedData>;
  /** The kinds of exercise and block beside the kit's own. */
  plugins?: readonly SubjectPlugin[];
  words: CourseWords;
  professor: ProfessorWords;
  /** Left out: there is no Toolkit page, and nothing leads to one. */
  toolkit?: ToolkitWords;
  /** How review goes, where the course wants it otherwise than the kit does (app/share.ts). */
  review?: ReviewOptions;
  features?: {
    /** The student's own design (`openDesign` exercises) goes along with free questions in office hours. */
    worksheet?: boolean;
  };
}

/** Only checks the type; for a `course.ts` that reads well. */
export const defineCourse = (course: CourseDefinition): CourseDefinition => course;
export type { Section };
