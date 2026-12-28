import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { findChapter, findSection } from "../course/lookup";
import { useCourse } from "../course/current";
import type { Thread } from "../professor/threads";
import { useCapabilities } from "../platform/capabilities";
import { CourseMap } from "./components/CourseMap";
import { Header } from "./components/Header";
import { Contents, ContentsButton, type ContentsHere } from "./components/Contents";
import { FocusTimer, TimerButton } from "./components/FocusTimer";
import { LookPicker } from "./components/LookPicker";
import { ProgressBar } from "./components/ProgressBar";
import { statusLines } from "./statusLines";
import { ExamView } from "./components/ExamView";
import { LessonView } from "./components/LessonView";
import { PartBoundary } from "./components/PartBoundary";
import { OfficeHoursView } from "./components/OfficeHoursView";
import { PracticeView } from "./components/PracticeView";
import { ReviewView } from "./components/ReviewView";
import { ToolkitView } from "./components/ToolkitView";
import { ToolsProvider, type ToolsAccess } from "./components/ToolsPanel";
import type { NoteCard } from "./components/ThreadNote";
import { ContentsStore } from "./contents";
import { connectDraftsToHost, hotExtras } from "./drafts";
import { placeToHot } from "./quiz";
import { readPlace } from "./reviewPlace";
import { useReview } from "./useReview";
import { ExamLockProvider, type ExamLock } from "./examLock";
import { professorPause } from "./exams";
import { OFFICE_HOURS_ID } from "./officeHours";
import { landOnUnit } from "./arrive";
import { returnToPlace } from "./leaving";
import { toolOpen } from "./exercises/status";
import { examHref, lessonHref, officeHoursHref, useRoute } from "./routing";
import type { ReviewMemory } from "./components/ReviewView";
import { useCards } from "./useCards";
import { useExams } from "./useExams";
import { useLook } from "./useLook";
import { useStrip } from "./useStrip";
import { useWorkDrafts } from "./useWorkDrafts";
import { useProfessor, type Professor } from "./useProfessor";
import { useProgress } from "./useProgress";
import { TimerStore } from "./timer";
import { useThreads } from "./useThreads";

/** The course shell: capabilities, saved data, the header, and the view for the current hash. */
export function App() {
  const { units } = useCourse();
  const caps = useCapabilities();
  const route = useRoute();
  // One persistent polite region carries every status change to screen readers.
  // Each announcement replaces the node inside the region (a new key), so saying the same words twice is
  // still a change a screen reader hears.
  const [announcement, setAnnouncement] = useState({ text: "", n: 0 });
  const announce = useCallback((text: string) => setAnnouncement((cur) => ({ text, n: cur.n + 1 })), []);
  const storedThreads = useThreads(caps, announce);
  const progress = useProgress(caps);
  const cards = useCards(caps, progress.units, progress.load, storedThreads);
  const exams = useExams(caps);
  // A review session lives here, not in the review view, so that leaving the page for a lesson and coming back finds it as it was.
  const [reviewMemory] = useState<ReviewMemory>(() => ({ session: null, round: 0, kept: new Map(), fromLast: readPlace() }));
  const review = useReview(caps, cards, progress, storedThreads, exams);
  const work = useWorkDrafts(caps);
  const { look, choose, saveFailed: lookSaveFailed, retry: retryLook } = useLook(caps);
  const strip = useStrip(caps);
  const [contents] = useState(() => new ContentsStore());
  // Deleting a saved question also takes away the review card made from it.
  const { threadDeleted } = cards;
  const threads = useMemo(
    () => ({
      ...storedThreads,
      remove: async (t: Thread) => {
        const gone = await storedThreads.remove(t);
        if (gone) threadDeleted(t.id);
        return gone;
      },
    }),
    [storedThreads, threadDeleted],
  );
  // An exam is taken without help: while one is open nothing is sent to the professor, from any view. Until the stored exams have
  // been read nobody knows whether one is open, so the professor waits for that too; a read that failed is "not known", not "none".
  const examOpen = exams.open;
  const paused = professorPause(exams.known, examOpen?.phase ?? null);
  const { refresh: refreshExams } = exams;
  const knownRef = useRef({ known: exams.known, open: examOpen });
  knownRef.current = { known: exams.known, open: examOpen };
  // Asked again just before a question is sent: another tab may have started an exam since this one last looked.
  const recheck = useCallback(async () => {
    const sure = await refreshExams();
    const now = knownRef.current;
    return professorPause(sure ? now.known : "failed", now.open?.phase ?? null);
  }, [refreshExams]);
  const professor = useProfessor(caps, threads, announce, paused, recheck);
  // An answer that is still arriving when an exam starts is stopped: nothing from the professor during an exam.
  const { stop: stopProfessor } = professor;
  const answering = examOpen?.phase === "answering";
  const stopRef = useRef(stopProfessor);
  stopRef.current = stopProfessor;
  useEffect(() => {
    if (answering) stopRef.current();
  }, [answering]);
  // The focus timer: this browser's own, apart from everything that is saved. Whether it is open is a matter of this tab.
  const [timer] = useState(() => new TimerStore());
  const [timerOpen, setTimerOpen] = useState(false);
  const lockUnit = answering ? units.find((u) => u.id === examOpen?.unitId) : undefined;
  const examLock = useMemo<ExamLock | null>(() => (lockUnit ? { name: `the Unit ${lockUnit.number} exam`, href: examHref(lockUnit) } : null), [lockUnit]);

  // A tool opens with its lesson, whether or not the lesson is marked as read.
  const isOpen = useCallback((unitId: string, sectionId: string, blockId: string) => toolOpen(sectionId, blockId, progress.units[unitId]), [progress.units]);
  const tools: ToolsAccess = answering ? null : isOpen;

  const { hasThread, toggleThread } = cards;
  const cardsReady = cards.ready;
  const cardOf = useCallback(
    (t: Thread): NoteCard => ({
      inReview: hasThread(t.id),
      unavailable: cardsReady === "yes" ? "" : cardsReady === "loading" ? "Review cards are loading…" : "Review cards could not be loaded",
      onToggle: () => {
        if (cardsReady !== "yes") return;
        announce(hasThread(t.id) ? "Removed from review." : "Added to review. It is due tomorrow.");
        toggleThread(t);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards.all, cardsReady, toggleThread, announce],
  );

  // Keep unsent text across a republish of the page, and with it where a review session stands.
  useEffect(() => {
    const memory = reviewMemory;
    const off = hotExtras.provide(
      "review",
      () => (memory.today && memory.fromLast === undefined ? placeToHot(memory.session, memory.quiz, memory.today, memory.round) : memory.fromLast),
      (data) => {
        memory.fromLast = data;
        memory.handedOver = true;
      },
    );
    connectDraftsToHost();
    return off;
  }, [reviewMemory]);

  // The height that is really visible, which shrinks when an on-screen keyboard is up. The question
  // bubble sizes itself by it so that its box and buttons stay above the keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const set = () => {
      const root = document.documentElement.style;
      root.setProperty("--visible-height", `${Math.round(vv.height)}px`);
      // How much of the bottom of the window the keyboard covers: what sticks to the bottom stands above it.
      // When the page is zoomed the view is smaller for another reason.
      const covered = vv.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      root.setProperty("--covered", `${covered}px`);
    };
    set();
    vv.addEventListener("resize", set);
    vv.addEventListener("scroll", set);
    return () => {
      vv.removeEventListener("resize", set);
      vv.removeEventListener("scroll", set);
    };
  }, []);

  // True when the bubble that asked the question now being answered was closed: its Stop button went with it.
  const [liveBoxClosed, setLiveBoxClosed] = useState(false);

  // A new view starts at its top, with focus on its heading.
  const main = useRef<HTMLElement | null>(null);
  const routeKey = route.view === "lesson" ? route.sectionId : route.view === "practice" ? `practice:${route.chapterId}` : route.view === "exam" ? `exam:${route.unitId}` : route.view;
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      // After a reload: where the student was.
      returnToPlace(window.location.hash);
      return;
    }
    if (route.view === "home" && landOnUnit()) return;
    if (returnToPlace(window.location.hash)) return;
    window.scrollTo(0, 0);
    main.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey]);

  const status = statusLines(
    {
      db: caps.state.db,
      user: caps.state.user,
      professor: professor.state,
      progress,
      threads: { load: threads.loadState, slow: threads.slow },
      cardsFailed: cards.load === "failed",
      examsFailed: exams.known === "failed",
      cardsOrExamsSaveFailed: cards.saveFailed || review.saveFailed || exams.saveFailed,
      workSaveFailed: work.saveFailed,
      workLoadFailed: work.loadFailed,
      lookSaveFailed,
      limitSaveFailed: review.limitSaveFailed,
      stripSaveFailed: strip.saveFailed,
    },
    () => {
      progress.retry();
      if (threads.loadState === "failed") threads.reload();
      cards.retry();
      review.retry();
      exams.retry();
      work.retry();
      retryLook();
      strip.retry();
    },
  );
  // What is left of today's share. Until the cards are known the header says nothing about it.
  const due = cards.ready === "yes" ? review.cards.length : null;
  const statusText = status.map((s) => s.text).join(" ");
  useEffect(() => {
    if (statusText) announce(statusText);
  }, [statusText, announce]);

  const located = route.view === "lesson" ? findSection(route.sectionId) : null;
  const practice = route.view === "practice" ? findChapter(route.chapterId) : null;
  // The sections whose questions show on this view: a question being answered in one of them needs no "elsewhere" strip.
  const hereIds = located ? [located.section.id] : practice ? practice.chapter.sections.map((s) => s.id) : route.view === "office-hours" ? [OFFICE_HOURS_ID] : [];
  const examUnit = route.view === "exam" ? units.find((u) => u.id === route.unitId) : undefined;

  // The unit of the lesson looked at last, for the bar on the pages that belong to no unit.
  const lastUnit = useRef<string | null>(null);
  if (located) lastUnit.current = located.unit.id;
  const at = located || practice || examUnit ? "" : route.view === "review" || route.view === "office-hours" || route.view === "toolkit" ? route.view : "home";

  const hereUnit = (located ?? practice)?.unit ?? examUnit ?? null;
  // On a page without a unit of its own the contents begin with the unit looked at last.
  const contentsHere: ContentsHere = { unit: hereUnit ?? units.find((u) => u.id === lastUnit.current) ?? null, lesson: located?.section ?? null, practice: practice?.chapter ?? null };

  return (
    <div className="page">
      <button type="button" className="btn skip-link" onClick={() => main.current?.focus()}>
        Skip to the content
      </button>
      <ToolsProvider value={tools}>
      <ExamLockProvider value={examLock}>
      <Header
        at={at}
        due={due}
        status={status}
        tools={
          <>
            <TimerButton store={timer} onTurnOn={() => setTimerOpen(true)} />
            <LookPicker look={look} choose={choose} />
          </>
        }
        bar={<ProgressBar progress={progress} here={hereUnit?.id ?? null} lastHere={lastUnit.current} at={at || routeKey} announce={announce} strip={strip} extra={<ContentsButton store={contents} page={routeKey} hasPanel={!!(located ?? practice)} />} />}
      />
      <main ref={main} id="main" tabIndex={-1}>
        <PartBoundary name="view" key={routeKey}>
        {located ? (
          <LessonView
            key={located.section.id}
            located={located}
            professor={professor}
            threads={threads}
            progress={progress}
            announce={announce}
            onLiveBoxClosed={setLiveBoxClosed}
            cardOf={cardOf}
          />
        ) : practice ? (
          <PracticeView key={practice.chapter.id} located={practice} professor={professor} threads={threads} progress={progress} announce={announce} onLiveBoxClosed={setLiveBoxClosed} cardOf={cardOf} />
        ) : route.view === "review" ? (
          <ReviewView cards={cards} threads={threads} progress={progress} announce={announce} memory={reviewMemory} review={review} sample={caps.sample} />
        ) : route.view === "office-hours" ? (
          <OfficeHoursView professor={professor} threads={threads} progress={progress} cardOf={cardOf} announce={announce} />
        ) : route.view === "toolkit" ? (
          <ToolkitView isOpen={isOpen} />
        ) : examUnit ? (
          <ExamView key={examUnit.id} unit={examUnit} exams={exams} progress={progress} announce={announce} />
        ) : (
          <CourseMap progress={progress} exams={exams} due={due} review={review} cardsFailed={cards.ready === "failed"} cardCount={cards.all.length} unknown={route.view === "unknown" ? route.name : undefined} />
        )}
        </PartBoundary>
        <PartBoundary name="contents" key={`contents:${routeKey}`}>
          <Contents store={contents} here={contentsHere} progress={progress} pageKey={routeKey} pinned={strip.pinned} />
        </PartBoundary>
      </main>
      </ExamLockProvider>
      </ToolsProvider>
      <FocusTimer store={timer} open={timerOpen} setOpen={setTimerOpen} quiet={answering} announce={announce} />
      <ElsewhereStrip professor={professor} hereIds={hereIds} liveBoxClosed={liveBoxClosed} />
      <p className="sr-only" role="status">
        <span key={announcement.n}>{announcement.text}</span>
      </p>
    </div>
  );
}

/**
 * A question keeps being answered when the student moves on or closes the box that asked it. This strip
 * says so wherever they are, with Stop and a way back. It also carries a problem with a question asked
 * in another lesson, which would otherwise show nowhere.
 */
function ElsewhereStrip({ professor, hereIds, liveBoxClosed }: { professor: Professor; hereIds: readonly string[]; liveBoxClosed: boolean }) {
  const { asking, noticeAt, notice } = professor;
  if (asking && (!hereIds.includes(asking.sectionId) || liveBoxClosed)) {
    const at = findSection(asking.sectionId);
    const free = asking.sectionId === OFFICE_HOURS_ID;
    return (
      <div className="elsewhere" role="group" aria-label="A question is being answered">
        <span className="elsewhere-text">
          The professor is answering your question{at ? (hereIds.includes(asking.sectionId) ? (hereIds.length === 1 ? " on this lesson" : " on this page") : ` in “${at.section.title}”`) : free ? " from office hours" : ""}.
        </span>
        {at && !hereIds.includes(asking.sectionId) && (
          <a className="btn btn-small" href={lessonHref(at.section.slug)}>
            Go to that lesson
          </a>
        )}
        {free && (
          <a className="btn btn-small" href={officeHoursHref}>
            Go to office hours
          </a>
        )}
        <button type="button" className="btn btn-small" onClick={professor.stop}>
          Stop
        </button>
      </div>
    );
  }
  if (!asking && notice && noticeAt && !hereIds.includes(noticeAt.sectionId)) {
    const at = findSection(noticeAt.sectionId);
    return (
      <div className="elsewhere" role="group" aria-label="About your last question">
        <span className="elsewhere-text">
          About your question{at ? ` in “${at.section.title}”` : noticeAt.sectionId === OFFICE_HOURS_ID ? " from office hours" : ""}: {notice}
        </span>
        <button type="button" className="btn btn-small" onClick={professor.clearNotice}>
          Dismiss
        </button>
      </div>
    );
  }
  return null;
}
