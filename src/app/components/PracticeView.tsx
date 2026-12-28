import { useRef } from "react";
import { chapterLabel, practiceWords, type LocatedChapter } from "../../course/lookup";
import type { Section, Unit } from "../../course/types";
import { practiceLabel, practiceOfChapter, practiceOfSection } from "../exercises/status";
import { homeHref, lessonHref } from "../routing";
import { openProofsOf } from "../unfinished";
import { useAskHost } from "../useAskHost";
import type { Professor } from "../useProfessor";
import type { Progress } from "../useProgress";
import type { Threads } from "../useThreads";
import { ExerciseList } from "./exercises/ExerciseList";
import { useNotesAlign } from "./useNotesAlign";
import { LiveTurn, type NoteCard } from "./ThreadNote";
import type { Thread } from "../../professor/threads";

interface Shared {
  professor: Professor;
  threads: Threads;
  progress: Progress;
  announce: (text: string) => void;
  onLiveBoxClosed: (closed: boolean) => void;
  cardOf: (t: Thread) => NoteCard;
}

/** A chapter's practice page: every exercise of the chapter, section by section, each with a mark for how far the student is. */
export function PracticeView({ located, ...shared }: { located: LocatedChapter } & Shared) {
  const { unit, chapter } = located;
  const sum = practiceOfChapter(chapter, shared.progress.units[unit.id]);
  return (
    <div className="practice-page">
      <header className="map-head">
        <p className="section-tag">
          Unit {unit.number} · {chapterLabel(chapter)}
        </p>
        <h1 tabIndex={-1}>Practice: {chapter.title}</h1>
        <p className="lede">
          Every exercise of this {chapter.label ? "part" : "chapter"}, in the order of its lessons. Open one to work on it. The page checks{" "}
          {practiceWords(unit.track).checks}. You can ask the professor about any exercise with the ? beside it.
        </p>
        <p className="practice-sum">
          <strong>{practiceLabel(sum)}</strong>
        </p>
      </header>
      {chapter.sections
        .filter((s) => s.exercises.length > 0)
        .map((s) => (
          <PracticeSection key={s.id} unit={unit} section={s} {...shared} />
        ))}
      <nav className="pager" aria-label="Other pages">
        <a className="pager-link" href={homeHref}>
          <span className="pager-dir">Back to</span>
          <span className="pager-title">Course map</span>
        </a>
      </nav>
    </div>
  );
}

/** One section's exercises as a card of their own, with the questions the student has asked about them beside it. */
function PracticeSection({ unit, section, professor, threads, progress, announce, onLiveBoxClosed, cardOf }: { unit: Unit; section: Section } & Shared) {
  const title = useRef<HTMLHeadingElement | null>(null);
  const host = useAskHost({ section, unitNumber: unit.number, professor, threads, onLiveBoxClosed, focusFallback: title, cardOf, openProofs: () => openProofsOf(section, progress.units[unit.id]) });
  const { card, askingHere, liveInBubble, strayNotice } = host;
  const sum = practiceOfSection(section, progress.units[unit.id]);
  const ids = new Set(section.exercises.map((e) => e.id));
  // Only what was asked about these exercises: questions about the lesson text are on the lesson's own page.
  const notes = host.here.filter((t) => ids.has(t.blockId.split("@")[0]!));
  const live = askingHere && !liveInBubble && ids.has(askingHere.blockId.split("@")[0]!) ? askingHere : null;
  const headId = `practice-${section.slug}`;
  const aside = useRef<HTMLElement | null>(null);
  useNotesAlign(aside, card);
  return (
    <div className="sheet">
      <section className="passage" ref={card} data-passage-id={section.id} aria-labelledby={headId}>
        <header className="passage-head">
          <p className="section-tag">{section.ref}</p>
          <h2 id={headId} tabIndex={-1} ref={title}>
            {section.title}
          </h2>
          <p className="practice-meta">
            {section.optional && <span className="section-optional">Optional</span>}
            <span className="practice-count">{practiceLabel(sum)}</span>
            <a href={lessonHref(section.slug)}>Read the lesson</a>
          </p>
        </header>
        <ExerciseList unitId={unit.id} section={section} progress={progress} announce={announce} ask={host.api} collapsed />
        {host.overlay}
      </section>
      {(notes.length > 0 || live || strayNotice) && (
        <aside className="margin" aria-labelledby={`${headId}-notes`} ref={aside}>
          <h2 id={`${headId}-notes`} tabIndex={-1}>
            Your questions on these exercises
          </h2>
          {threads.notice && <p className="notice">{threads.notice}</p>}
          {strayNotice && <p className="notice">About your last question: {strayNotice}</p>}
          {notes.map((t) => host.note(t, t.quote === host.wholeQuote(t.blockId)))}
          {live && <LiveTurn question={live.question} text={live.text} />}
        </aside>
      )}
    </div>
  );
}
