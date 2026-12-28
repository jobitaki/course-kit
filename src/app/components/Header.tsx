import type { ReactNode } from "react";
import { useCourse } from "../../course/current";
import { homeHref, officeHoursHref, reviewHref, toolkitHref } from "../routing";
import type { StatusLine } from "../statusLines";

/**
 * The bar across the top: the course title, which leads home, and the links
 * between views and the buttons for the timer and the color theme. Under it, how far the student is, and a line for each thing that is unavailable or still
 * connecting. Nothing is shown when all is well.
 */
export function Header({ at, due, status, bar, tools }: { at: "home" | "review" | "office-hours" | "toolkit" | ""; due: number | null; status: StatusLine[]; bar: ReactNode; tools: ReactNode }) {
  // `due` is null until the review cards are known: the link then says nothing about how many there are today.
  const n = due ?? 0;
  const { title, toolkit } = useCourse();
  return (
    <header className="topbar">
      <div className="topbar-row">
        <a className="brand" href={homeHref}>
          {title}
        </a>
        <nav className="topnav" aria-label="Course">
          <a href={homeHref} aria-current={at === "home" ? "page" : undefined}>
            Course map
          </a>
          <a href={reviewHref} aria-current={at === "review" ? "page" : undefined} aria-label={n > 0 ? `Review: ${n} for today` : "Review"} data-due={due ?? "unknown"}>
            Review
            {n > 0 && (
              <span className="due-badge" aria-hidden="true">
                {n}
              </span>
            )}
          </a>
          <a href={officeHoursHref} aria-current={at === "office-hours" ? "page" : undefined}>
            Office hours
          </a>
          {toolkit && (
            <a href={toolkitHref} aria-current={at === "toolkit" ? "page" : undefined}>
              Toolkit
            </a>
          )}
        </nav>
        <div className="topbar-tools">{tools}</div>
      </div>
      {bar}
      {status.length > 0 && (
        <ul className="status-lines" aria-label="Connection status">
          {status.map((s) => (
            <li key={s.text}>
              {s.text}
              {s.retry && (
                <button type="button" className="btn btn-small" onClick={s.retry}>
                  Try again
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </header>
  );
}
