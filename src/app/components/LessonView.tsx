import { useEffect, useMemo, useRef, useState } from "react";
import { blockPlainText, chapterInText, chapterLabel, neighbours, practiceLede, type Located } from "../../course/lookup";
import { answerDraft, clearAnswerDraft } from "../answerDrafts";
import { draftKeys, useDraft } from "../drafts";
import { useAskHost, type AskSource } from "../useAskHost";
import type { Rating } from "../progress";
import { lessonProgress } from "../exercises/status";
import { LessonWatch } from "../reading";
import { FRESH, questionContext, type QuestionPhase } from "../retrieval";
import { lessonHref, homeHref, practiceHref } from "../routing";
import type { Progress } from "../useProgress";
import { noticeFor, type Professor } from "../useProfessor";
import type { Threads } from "../useThreads";
import { AskButton, askHint } from "./AskControls";
import { BlockView, blockNames } from "./BlockView";
import { MarginNotes } from "./MarginNotes";
import { PartBoundary } from "./PartBoundary";
import { ExamLockNotice, useExamLock } from "../examLock";
import { RetrievalQuestion } from "./RetrievalQuestion";
import { ExerciseList } from "./exercises/ExerciseList";
import { LiveTurn, type NoteCard } from "./ThreadNote";
import type { Thread } from "../../professor/threads";
import { clearArrival, pendingArrival, takeBlockArrival } from "../arrive";
import { settleAt } from "../settle";
import { openProofsOf } from "../unfinished";

/**
 * One section of the course: the lesson text, its retrieval questions, its practice, a box
 * for questions about the whole lesson, and the margin notes. Asking about one
 * part opens a bubble at that part.
 */
export function LessonView({
  located,
  professor,
  threads,
  progress,
  announce,
  onLiveBoxClosed,
  cardOf,
}: {
  located: Located;
  professor: Professor;
  threads: Threads;
  progress: Progress;
  announce: (text: string) => void;
  /** Told when the bubble that asked the question now being answered is no longer open here. */
  onLiveBoxClosed: (closed: boolean) => void;
  /** The review card of a saved question, for the "Add to review" button on each note. */
  cardOf: (t: Thread) => NoteCard;
}) {
  const { unit, chapter, section } = located;
  const [phases, setPhases] = useState<Record<string, QuestionPhase>>({});
  // During an exam the recall questions are closed: revealing one shows a model answer.
  const examLock = useExamLock();
  const [draft, setDraft] = useDraft(draftKeys.lesson(section.id));
  const formBox = useRef<HTMLTextAreaElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);

  const mine = progress.units[unit.id];
  const saved = lessonProgress(section.id, mine);

  /** What a "?" beside a block or a question asks about. Asking about a question tells the professor how far the student has got with it. */
  const sourceOf = (blockId: string): AskSource | null => {
    const block = section.blocks.find((b) => b.id === blockId);
    if (block) return { quote: blockPlainText(block) };
    const q = section.questions.find((x) => x.id === blockId);
    if (!q) return null;
    const last = Object.hasOwn(saved.questions, q.id) ? saved.questions[q.id] : undefined;
    return { quote: q.prompt, exercise: questionContext(q, phases[q.id] ?? FRESH, last, answerDraft(section.id, q.id)) };
  };
  const host = useAskHost({ section, unitNumber: unit.number, professor, threads, onLiveBoxClosed, sourceOf, focusFallback: heading, cardOf, openProofs: () => openProofsOf(section, progress.units[unit.id]) });
  const { card, here, askingHere, liveInBubble, note, wholeQuote } = host;
  const askButton = host.api.button;
  const names = useMemo(() => blockNames(section.blocks), [section]);
  // When a lesson counts as opened is decided in `reading.ts`; this only reports what happens. Read it is when the student says so.
  const { opened } = progress;
  useEffect(() => {
    const watch = new LessonWatch({ opened: () => opened(unit.id, section.id) });
    watch.start();
    const onUse = () => watch.interacted();
    // The page moving itself to the top of a new lesson is not the student scrolling.
    const onScroll = () => {
      if (window.scrollY > 8) watch.interacted();
    };
    const el = card.current;
    el?.addEventListener("pointerdown", onUse);
    el?.addEventListener("keydown", onUse);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      watch.stop();
      el?.removeEventListener("pointerdown", onUse);
      el?.removeEventListener("keydown", onUse);
      window.removeEventListener("scroll", onScroll);
    };
  }, [opened, unit.id, section.id]);

  // Arriving from office hours to see one saved question: bring its note into view and put the focus on it.
  const hereCount = here.length;
  useEffect(() => {
    const id = pendingArrival();
    if (!id) return;
    // After the page has put a new view at its top with the focus on its heading.
    const frame = requestAnimationFrame(() => {
      const note = [...document.querySelectorAll<HTMLElement>(".margin [data-thread]")].find((el) => el.dataset.thread === id);
      if (!note) return;
      clearArrival();
      note.classList.add("note-arrived");
      note.focus({ preventScroll: true });
      settleAt(() => note.scrollIntoView({ block: "center" }));
    });
    return () => cancelAnimationFrame(frame);
  }, [hereCount]);

  // Arriving from the Toolkit to see one tool: bring its card into view.
  useEffect(() => {
    const id = takeBlockArrival(section.id);
    if (!id) return;
    // Not cancelled when the effect runs again: the arrival has been taken and would be lost.
    requestAnimationFrame(() => {
      const part = [...document.querySelectorAll<HTMLElement>(".passage-body [data-block]")].find((el) => el.dataset.block === id);
      if (part) settleAt(() => part.scrollIntoView({ block: "center" }));
    });
  }, [section.id]);

  const askForm = async (question: string) => {
    await host.ask("form", question);
    // The Ask button was replaced by Stop while the answer came in; do not leave the focus nowhere.
    if (host.mounted.current && document.activeElement === document.body) formBox.current?.focus({ preventScroll: true });
  };

  const rate = (questionId: string, answer: string, rating: Rating) => {
    progress.answered(unit.id, section.id, questionId, { answer, rating, at: Date.now() });
    clearAnswerDraft(section.id, questionId, answer);
    setPhases((cur) => ({ ...cur, [questionId]: FRESH }));
    announce("Your answer and rating are noted.");
  };

  // Two buttons for one mark: at the top, for who does not scroll to the end, and at the end. Until what is stored has been read the mark is not known.
  const isRead = saved.readAt !== undefined;
  const marksKnown = progress.load !== "waiting" && progress.load !== "loading";
  const readMark = (where: "top" | "end") => (
    <button
      type="button"
      className="btn btn-small read-mark"
      data-read-mark={where}
      data-marked={isRead ? "yes" : "no"}
      disabled={!marksKnown}
      onClick={() => {
        (isRead ? progress.unread : progress.read)(unit.id, section.id);
        announce(isRead ? "This lesson is no longer marked as read. Your answers and exercises are kept." : "Marked as read.");
      }}
    >
      {isRead ? "Read ✓ · undo" : "Mark as read"}
    </button>
  );

  const { previous, next } = neighbours(section.id);
  let needed = section.optional ? next : null;
  while (needed?.section.optional) needed = neighbours(needed.section.id).next;
  const formIsMine = !!askingHere && askingHere.from === "form";
  const formNotice = noticeFor(professor, { sectionId: section.id, blockId: "", from: "form" });
  // A problem with a question asked in a bubble that has since been closed still has to show somewhere.
  const { strayNotice } = host;
  const formHint = askHint(professor, formIsMine, "To ask about one part, select the text or tap the ? beside it.");

  return (
    <div className="sheet">
      <div className="sheet-main">
        <article className="passage" ref={card} data-passage-id={section.id}>
          <header className="passage-head">
            <div className="passage-top">
              <p className="section-tag">
                Unit {unit.number} · {chapterLabel(chapter)} · {section.ref}
              </p>
              {readMark("top")}
            </div>
            <h1 tabIndex={-1} ref={heading}>
              {section.title}
            </h1>
            {section.optional && (
              <p className="optional-note" data-optional="">
                Optional: no later lesson needs this one. If you do it, what you miss comes back in review like everything else.
                {needed && (
                  <a className="optional-on" href={lessonHref(needed.section.slug)}>
                    You can also go on to: {needed.section.title}
                  </a>
                )}
              </p>
            )}
            {/* On a narrow screen the notes are below the lesson: say how many there are and lead to them. */}
            <button
              type="button"
              className="btn btn-small notes-jump"
              data-notes-jump=""
              onClick={() => {
                const title = document.getElementById("margin-title");
                title?.scrollIntoView({ block: "start" });
                title?.focus({ preventScroll: true });
              }}
            >
              Notes ({here.length})
            </button>
          </header>

          <div className="passage-body" data-select>
            {section.blocks.map((b, i) => (
              <div className="block" key={b.id} data-block={b.id}>
                <PartBoundary name={`block:${b.id}`}>
                  <BlockView block={b} />
                </PartBoundary>
                {b.kind !== "h" && askButton(b.id, names[i] ?? "this part")}
              </div>
            ))}
          </div>

          <section className="questions" aria-labelledby="questions-title">
            <h2 id="questions-title">Check what you remember</h2>
            <p className="questions-lede">
              Answer from memory, without looking back up the page. Writing an answer before you see the model answer is what makes it
              stick. Then compare the two and rate yourself honestly.
            </p>
            {examLock ? (
              <ExamLockNotice lock={examLock} what="These questions are" />
            ) : (
            <ol className="question-list">
              {section.questions.map((q, i) => (
                <RetrievalQuestion
                  key={q.id}
                  sectionId={section.id}
                  question={q}
                  number={i + 1}
                  phase={phases[q.id] ?? FRESH}
                  saved={Object.hasOwn(saved.questions, q.id) ? saved.questions[q.id] : undefined}
                  onPhase={(p) => {
                    setPhases((cur) => ({ ...cur, [q.id]: p }));
                    if (p.revealed && !(phases[q.id] ?? FRESH).revealed) announce("The model answer is showing below your answer.");
                  }}
                  onRate={(answer, rating) => rate(q.id, answer, rating)}
                  askButton={askButton(q.id, `question ${i + 1}`)}
                />
              ))}
            </ol>
            )}
          </section>

          {section.exercises.length > 0 && (
            <section className="practice" aria-labelledby="practice-title">
              <h2 id="practice-title">Practice</h2>
              <p className="questions-lede">
                {practiceLede(section, unit.track)}
              </p>
              <ExerciseList unitId={unit.id} section={section} progress={progress} announce={announce} ask={host.api} />
              <p>
                <a className="btn btn-small" href={practiceHref(chapter)}>
                  All the exercises of {chapterInText(chapter)}
                </a>
              </p>
            </section>
          )}

          {host.overlay}

          <form
            className="ask"
            onSubmit={(e) => {
              e.preventDefault();
              void askForm(draft);
            }}
          >
            <label htmlFor="ask-box">Ask the professor about the lesson as a whole</label>
            <textarea
              id="ask-box"
              ref={formBox}
              rows={3}
              value={draft}
              disabled={professor.state === "absent"}
              placeholder="For example: can you explain the main idea of this lesson in a different way?"
              onChange={(e) => setDraft(e.target.value)}
            />
            <div className="ask-row">
              <span className="ask-hint">{formHint}</span>
              <AskButton professor={professor} mine={formIsMine} text={draft} />
            </div>
            {formNotice && <p className="notice">{formNotice}</p>}
          </form>

          <div className="read-end">
            {readMark("end")}
            <p>{isRead ? "This lesson counts as read." : "A lesson counts as read only when you mark it. Looking around leaves your progress as it is."}</p>
          </div>
        </article>

        <nav className="pager" aria-label="Lessons before and after this one">
          {previous ? (
            <a className="pager-link" href={lessonHref(previous.section.slug)}>
              <span className="pager-dir">Previous</span>
              <span className="pager-title">{previous.section.title}</span>
            </a>
          ) : (
            <a className="pager-link" href={homeHref}>
              <span className="pager-dir">Back to</span>
              <span className="pager-title">Course map</span>
            </a>
          )}
          {next ? (
            <a className="pager-link pager-next" href={lessonHref(next.section.slug)}>
              <span className="pager-dir">Next</span>
              <span className="pager-title">{next.section.title}</span>
            </a>
          ) : (
            <a className="pager-link pager-next" href={homeHref}>
              <span className="pager-dir">End of the lessons so far</span>
              <span className="pager-title">Course map</span>
            </a>
          )}
        </nav>
      </div>

      <MarginNotes
        alignTo={card}
        threads={threads}
        count={here.length}
        notice={strayNotice && `About your last question: ${strayNotice}`}
        live={askingHere && !liveInBubble ? <LiveTurn question={askingHere.question} text={askingHere.text} /> : null}
      >
        {here.map((t) => note(t, t.quote === wholeQuote(t.blockId)))}
      </MarginNotes>
    </div>
  );
}
