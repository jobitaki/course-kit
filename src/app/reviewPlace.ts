// Where the student is in review, kept for this tab over a reload of the page
// (a republish hands it over by itself, see App). Without session storage it
// lasts as long as the page is open. No React.
import { browserKey } from "../course/current";

const key = () => browserKey("review-place");

export function readPlace(): unknown {
  try {
    return JSON.parse(sessionStorage.getItem(key()) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}
export function keepPlace(place: unknown): void {
  try {
    if (place === undefined) sessionStorage.removeItem(key());
    else sessionStorage.setItem(key(), JSON.stringify(place));
  } catch {
    // Full, or not allowed in this view.
  }
}
