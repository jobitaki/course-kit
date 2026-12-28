// Office hours: a box for questions that are not about one passage, the
// conversation that is open right under it, and the log of every other saved
// question, grouped by unit and lesson, with a search.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { perCourse } from "../../course/current";
import type { Thread } from "../../professor/threads";
import { arriveAtThread } from "../arrive";
import { clearDraftIfUnchanged, draftKeys, drafts, useDraft } from "../drafts";
import { buildLog, fileableUnits, freeThreads, GENERAL_UNIT, OFFICE_HOURS_ID, progressSummary, searchTerms, threadMatches, unitTitle, worksheetOf } from "../officeHours";
import { Conversation, splitOpen } from "../conversation";
import { lessonHref } from "../routing";
import { underStrip } from "../strip";
import { openProofsFor } from "../unfinished";
import { noticeFor, type Professor } from "../useProfessor";
import type { Progress } from "../useProgress";
import type { Threads } from "../useThreads";
import { AskButton, askHint } from "./AskControls";
import { LiveTurn, ThreadNote, type NoteCard } from "./ThreadNote";

const FREE_DRAFT = `ask:${OFFICE_HOURS_ID}`;
const PLACE = { sectionId: OFFICE_HOURS_ID, blockId: "", from: "form" } as const;
/** One for the page: an answer may arrive after the student has left this view and come back. Made when the view is first drawn, since what it is kept under is the course's. */
const conversationOf = perCourse(() => new Conversation());
/** Whether this view is on the page. */
let showing = false;

export function OfficeHoursView({ professor, threads, progress, cardOf, announce }: { professor: Professor; threads: Threads; progress: Progress; cardOf: (t: Thread) => NoteCard; announce: (text: string) => void }) {
  const conversation = conversationOf();
  const [draft, setDraft] = useDraft(FREE_DRAFT);
  const [unit, setUnit] = useState<number>(GENERAL_UNIT);
  // Kept with the drafts, so the search is still there after a republish of the page (it is not written to storage).
  const [query, setQuery] = useDraft(draftKeys.officeSearch);
  const box = useRef<HTMLTextAreaElement | null>(null);
  const logHead = useRef<HTMLHeadingElement | null>(null);
  const talkHead = useRef<HTMLHeadingElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    showing = true;
    return () => {
      mounted.current = false;
      showing = false;
      // Whoever leaves the page finds the conversation in the log.
      conversation.clear();
    };
  }, []);
  const openIds = useSyncExternalStore(conversation.subscribe, conversation.snapshot);
  const { open, log: filed } = useMemo(() => splitOpen(threads.all, openIds), [threads.all, openIds]);

  const terms = useMemo(() => searchTerms(query), [query]);
  const matching = useMemo(() => filed.filter((t) => threadMatches(t, terms)), [filed, terms]);
  const log = useMemo(() => buildLog(matching), [matching]);
  const total = filed.length;

  // Say how many match once the typing has paused.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => announce(terms.length === 0 ? `Showing all ${total} saved questions.` : `${matching.length} of ${total} saved questions match.`), 700);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const mine = !!professor.asking && professor.asking.sectionId === OFFICE_HOURS_ID;
  const ask = async () => {
    const question = draft;
    // Drawn before it is known whether it can be sent, so that the focus has a place to go to.
    let sent!: Promise<boolean>;
    flushSync(() => {
      sent = professor.askFree({
        question,
        unit,
        progress: progressSummary(progress.units),
        openProofs: openProofsFor([question, ...freeThreads(threads.all).slice(-1).flatMap((t) => t.turns.filter((x) => x.role === "student").map((x) => x.text))].join("\n"), progress.units),
        worksheet: worksheetOf(progress.units, (key) => drafts.get(key)),
        onThread: (t) => showing && conversation.add(t.id),
      });
    });
    // The focus goes to where the answer will be, which also takes an on-screen keyboard away. The page moves now, if at all, and not when the answer comes.
    talkHead.current?.focus({ preventScroll: true });
    makeRoom(talkHead.current);
    const ok = await sent;
    if (ok) clearDraftIfUnchanged(FREE_DRAFT, question);
    if (mounted.current && document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  };
  const file = () => {
    const units = [...new Set(open.map((t) => unitTitle(t.unit)))];
    conversation.clear();
    professor.clearNotice();
    announce(`Filed in the log below, under ${units.join(" and ")}. You can ask a new question.`);
    box.current?.focus({ preventScroll: true });
  };

  const remove = async (t: Thread) => {
    const gone = await threads.remove(t);
    if (!gone || !mounted.current || (document.activeElement && document.activeElement !== document.body)) return;
    // Out of the open conversation: to its heading, or, if that was all of it, to that of the page.
    (openIds.includes(t.id) ? (talkHead.current ?? title.current) : logHead.current)?.focus({ preventScroll: true });
  };

  const { loadState, cachedOnly, slow } = threads;
  const status =
    loadState === "off"
      ? "Questions you ask are not saved in this view. They last until you close the page."
      : loadState === "failed"
        ? "Your saved questions could not be loaded."
        : loadState === "loaded"
          ? cachedOnly
            ? "Showing the copy kept in this browser. It may be out of date."
            : ""
          : slow
            ? "Your saved questions can't be reached yet. Still trying."
            : "Looking for your saved questions…";
  const notice = noticeFor(professor, PLACE);
  const gone = professor.state === "absent";

  const note = (t: Thread, words?: readonly string[], extra?: ReactNode) => (
    <ThreadNote
      key={t.id}
      thread={t}
      terms={words}
      status={threads.saveLabel(t.id)}
      deleting={threads.saveState(t.id) === "deleting"}
      onRetry={threads.saveState(t.id) === "failed" ? () => threads.retrySave(t) : undefined}
      onDelete={() => void remove(t)}
      card={cardOf(t)}
      extra={extra}
    />
  );
  const talking = mine || open.length > 0;

  return (
    <div className="office">
      <header className="map-head">
        <h1 tabIndex={-1} ref={title}>
          Office hours
        </h1>
        <p className="lede">
          Ask the professor anything about the course here, even when it is not about one passage. Below is every question you have saved,
          from the lessons, the exercises and this page.
        </p>
      </header>

      <form
        className="passage office-ask"
        aria-label="Ask a free question"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <label className="field-label" htmlFor="office-box">
          {open.length > 0 ? "Your follow-up question" : "Your question"}
        </label>
        <textarea
          id="office-box"
          ref={box}
          rows={3}
          value={draft}
          disabled={gone}
          placeholder={gone ? "The professor is not available in this view." : "For example: how do evaluation rules and typing rules fit together?"}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="office-row">
          <label className="field-label" htmlFor="office-unit">
            File it under
          </label>
          <select id="office-unit" className="rule-select" value={unit} onChange={(e) => setUnit(Number(e.target.value))}>
            <option value={GENERAL_UNIT}>General</option>
            {fileableUnits().map((u) => (
              <option key={u.id} value={u.number}>
                Unit {u.number}: {u.title}
              </option>
            ))}
          </select>
        </div>
        <div className="ask-row">
          <span className="ask-hint">{askHint(professor, mine, "The professor is told which lessons you have opened and marked as read, what you wrote in the worksheet for your own design, and one line about your project. Nothing else about you.")}</span>
          <AskButton professor={professor} mine={mine} text={draft} />
        </div>
        {notice && <p className="notice">{notice}</p>}
        {talking && (
          <section className="office-talk" aria-labelledby="talk-title">
            <div className="office-talk-head">
              <h2 id="talk-title" tabIndex={-1} ref={talkHead}>
                This conversation
              </h2>
              {/* There from the start, so that nothing moves when the answer has come. */}
              <button type="button" className="btn btn-small" data-file-it="" disabled={mine} onClick={file}>
                File it and start a new question
              </button>
            </div>
            {/* The newest first: the answer just asked for stands right under the box. */}
            {mine && professor.asking && <LiveTurn question={professor.asking.question} text={professor.asking.text} />}
            {open.map((t) => note(t))}
            {open.length > 0 && threads.notice && <p className="notice">{threads.notice}</p>}
          </section>
        )}
      </form>

      <section className="office-log" aria-labelledby="log-title">
        <h2 id="log-title" tabIndex={-1} ref={logHead}>
          Your saved questions
        </h2>
        {status && <p className="margin-status">{status}</p>}
        {loadState === "failed" && (
          <div>
            <button type="button" className="btn btn-small" onClick={threads.reload}>
              Try loading again
            </button>
          </div>
        )}
        {open.length === 0 && threads.notice && <p className="notice">{threads.notice}</p>}
        <div className="office-search">
          <label className="field-label" htmlFor="office-search">
            Search your questions, the answers and the quoted text
          </label>
          <input id="office-search" className="search-field" type="search" value={query} autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="search" onChange={(e) => setQuery(e.target.value)} />
          <p className="office-count" data-count={matching.length}>
            {total === 0
              ? open.length > 0
                ? "Nothing filed yet. The conversation above comes here when you file it or leave this page."
                : loadState === "off"
                ? "No questions yet. What you ask shows here until you close the page."
                : loadState === "loaded"
                  ? "No saved questions yet. When you ask the professor something, in a lesson or here, the answer is kept."
                  : ""
              : terms.length === 0
                ? `${total} saved ${total === 1 ? "question" : "questions"}, newest first.`
                : `${matching.length} of ${total} match.`}
          </p>
        </div>
        {log.map((u) => (
          <section className="office-unit" key={u.unit} aria-label={u.title}>
            <h3 className="office-unit-title">{u.title}</h3>
            {u.places.map((place) => (
              <div className="office-place" key={place.key}>
                <p className="office-place-title">
                  <strong>{place.title}</strong>
                  {place.detail && <span> · {place.detail}</span>}
                </p>
                {place.threads.map((t) =>
                  note(
                    t,
                    terms,
                    place.slug ? (
                      <a className="btn btn-small" href={lessonHref(place.slug)} onClick={() => arriveAtThread(t.id)}>
                        Open at its passage
                      </a>
                    ) : null,
                  ),
                )}
              </div>
            ))}
          </section>
        ))}
      </section>
    </div>
  );
}

/** Scrolls up, if need be, so that there is room for an answer under this heading: on a phone the question box fills most of the screen. */
function makeRoom(head: HTMLElement | null): void {
  if (!head) return;
  const { top } = head.getBoundingClientRect();
  const view = window.innerHeight;
  if (top + 300 > view) window.scrollBy({ top: top - Math.max(underStrip() + 12, view * 0.3), behavior: "instant" });
}
