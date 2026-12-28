// Puts a course on the page. The course hands over its definition, once; the page has an element with the id "root".
import { createRoot } from "react-dom/client";
import "katex/dist/katex.min.css";
import "./fonts.css";
import "./styles.css";
import { App } from "./app/App";
import { keepPlaceOverReload } from "./app/leaving";
import { installCourse } from "./course/current";
import type { CourseDefinition } from "./course/definition";

export function mountCourse(definition: CourseDefinition, root: HTMLElement = document.getElementById("root")!): void {
  installCourse(definition);
  keepPlaceOverReload();
  // An error that a part of the page caught (see PartBoundary) is handled there, and said there as a warning: React's default
  // would report it as a console error, as if nothing had caught it.
  createRoot(root, { onCaughtError: () => {} }).render(<App />);
}
