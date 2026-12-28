// "What should I do now?" at the top of the course map (advice.ts).
import { findSection } from "../../course/lookup";
import type { Advice } from "../advice";
import { cardsText, minutesText } from "../advice";
import { lessonHref, reviewHref } from "../routing";

/** What there is to do, in a sentence: "8 cards, about 12 minutes." */
export const amountText = (cards: number, minutes: number): string => `${cardsText(cards)}, ${minutesText(minutes)}.`;

/** `lesson` is the way on in the lessons, as the map already has it. */
export function AdvicePanel({ advice, cards, minutes, lesson }: { advice: Advice; cards: number; minutes: number; lesson: { id: string; words: string; className: string } | null }) {
  const at = lesson ? findSection(lesson.id) : null;
  const button = (what: Advice["first"], primary: boolean) =>
    what === "review" ? (
      <a key={what} className={primary ? "btn btn-primary" : "btn"} href={reviewHref} data-go="review">
        {primary ? "Go to review" : "Review"}
      </a>
    ) : what === "lesson" && at ? (
      <a key={what} className={`btn ${primary ? "btn-primary " : ""}${lesson!.className}`} href={lessonHref(at.section.slug)} data-go="lesson">
        {lesson!.words}: {at.section.title}
      </a>
    ) : null;
  return (
    <section className="advice" aria-labelledby="advice-title" data-advice={advice.kind}>
      <h2 id="advice-title">{advice.title}</h2>
      <p>
        {advice.reason}
        {advice.first === "review" && ` ${amountText(cards, minutes)}`}
      </p>
      <div className="exercise-actions">
        {button(advice.first, true)}
        {button(advice.second, false)}
      </div>
    </section>
  );
}
