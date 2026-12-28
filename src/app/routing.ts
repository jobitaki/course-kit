// Views are routed on a plain `#name` hash. A name is ASCII letters, digits
// and hyphens, and never one the host page uses for itself.
import { useEffect, useState } from "react";
import { findPracticeChapter, findSectionBySlug, practiceSlug } from "../course/lookup";
import { examSlug, findExamUnit } from "../course/pool";
import type { Chapter, Unit } from "../course/types";
import { course, perCourse } from "../course/current";
import { unitArrival } from "./arrive";
import { forgetPlace, placeLeft, rememberPlace } from "./leaving";

export type Route =
  | { view: "home" }
  | { view: "lesson"; sectionId: string }
  /** All the exercises of one chapter: `#ch3-practice`. */
  | { view: "practice"; chapterId: string }
  /** The daily review queue: `#review`. */
  | { view: "review" }
  /** The log of saved questions and the free question box: `#office-hours`. */
  | { view: "office-hours" }
  /** Every technique of the course, those of the lessons opened so far unlocked: `#toolkit`. */
  | { view: "toolkit" }
  /** A unit's exam: `#unit0-exam`. */
  | { view: "exam"; unitId: string }
  /** A hash that names nothing here. The course map is shown with a short note. */
  | { view: "unknown"; name: string };

/** Hash names the host page keeps for itself. */
const HOST_NAMES = new Set(["settings", "sidebar", "customize", "upgrade", "downloads"]);
export const HOME_NAME = "home";
/** Names taken by views other than lessons, now or soon. A lesson may not use them. */
export const REVIEW_NAME = "review";
export const OFFICE_HOURS_NAME = "office-hours";
export const TOOLKIT_NAME = "toolkit";
export const viewNames = perCourse(({ units }): ReadonlySet<string> => new Set([HOME_NAME, REVIEW_NAME, OFFICE_HOURS_NAME, TOOLKIT_NAME, ...units.map((u) => examSlug(u))]));

export function isValidHashName(name: string): boolean {
  return /^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/.test(name) && !HOST_NAMES.has(name) && !name.startsWith("comment-");
}

/** The view for a `location.hash` value ("" and "#" are the course map). */
export function parseHash(hash: string): Route {
  const name = hash.startsWith("#") ? hash.slice(1) : hash;
  if (name === "" || name.toLowerCase() === HOME_NAME) return { view: "home" };
  // Lesson names are lower case; a link typed or pasted with capitals still finds its lesson.
  if (!isValidHashName(name)) return { view: "unknown", name };
  const lower = name.toLowerCase();
  if (lower === REVIEW_NAME) return { view: "review" };
  if (lower === OFFICE_HOURS_NAME) return { view: "office-hours" };
  if (lower === TOOLKIT_NAME && course().toolkit) return { view: "toolkit" };
  const exam = findExamUnit(lower);
  if (exam) return { view: "exam", unitId: exam.id };
  const found = findSectionBySlug(lower);
  if (found) return { view: "lesson", sectionId: found.section.id };
  const practice = findPracticeChapter(name.toLowerCase());
  return practice ? { view: "practice", chapterId: practice.chapter.id } : { view: "unknown", name };
}

export const homeHref = `#${HOME_NAME}`;
export const lessonHref = (slug: string) => `#${slug}`;
export const reviewHref = `#${REVIEW_NAME}`;
export const officeHoursHref = `#${OFFICE_HOURS_NAME}`;
export const toolkitHref = `#${TOOLKIT_NAME}`;
export const examHref = (unit: Pick<Unit, "number">) => `#${examSlug(unit)}`;
export const practiceHref = (chapter: Pick<Chapter, "number" | "practice">) => `#${practiceSlug(chapter)}`;

/** The current view. Follows the address bar, the back button and in-page links. */
export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    let from = window.location.hash;
    const onHash = () => {
      const to = window.location.hash;
      // The old page is still showing: the Toolkit can lead back to the very place, and so can the browser's Back
      // from a unit of the map that the progress bar led to. Any other page in between ends that.
      if (to !== from) {
        const [was, is] = [parseHash(from).view, parseHash(to).view];
        if (to === placeLeft()) {
          // On the way back: it is taken up when the page is drawn.
        } else if ((is === "toolkit" && was !== "toolkit") || (is === "home" && was !== "home" && unitArrival() !== null)) rememberPlace(from || homeHref);
        else if (is !== "toolkit") forgetPlace();
      }
      from = to;
      setRoute(parseHash(to));
    };
    window.addEventListener("hashchange", onHash);
    onHash();
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route;
}
