// Asking the professor: one question at a time, streamed, stoppable, and
// turned into a saved thread when the answer is complete.
import { useRef, useState } from "react";
import type { Section } from "../course/types";
import type { Capabilities, CapState } from "../platform/capabilities";
import type { SampleError } from "../platform/claude";
import type { SampleMessage } from "../platform/claude";
import { passageContext } from "../professor/passage";
import { buildFreeInput, buildProfessorInput, type ExerciseContext, type OpenProof } from "../professor/prompt";
import { newThreadId, threadsForPassage, type Thread } from "../professor/threads";
import { freeThreads, GENERAL_UNIT, OFFICE_HOURS_ID, unitTitle } from "./officeHours";
import type { Threads } from "./useThreads";

const UNAVAILABLE = new Set(["not_granted", "sampling_disabled", "not_declared", "capability_disabled", "capability_removed"]);

const errorCopy = (code: string): string => {
  if (UNAVAILABLE.has(code)) return "The professor is not available in this view.";
  switch (code) {
    case "rate_limited":
      return "Too many questions for now. Try again in a little while.";
    case "session_expired":
      return "Your session has expired. Sign in again, then ask once more.";
    case "refused":
      return "The professor declined that question. Try wording it differently.";
    case "prompt_too_large":
      return "That question is too long. Shorten it and ask again.";
    case "empty_completion":
      return "The professor gave no answer. Try a narrower question.";
    default:
      return "The answer was interrupted. Ask again to retry.";
  }
};

/** The earlier conversations to send, oldest first. The note a follow-up is about goes last, so it is never among those left out. */
export function earlierFor(here: Thread[], followsThread?: string): Thread[] {
  const about = followsThread ? here.find((t) => t.id === followsThread) : undefined;
  return about ? [...here.filter((t) => t !== about), about] : here;
}

export interface AskRequest {
  section: Section;
  unitNumber: number;
  /** The block or question asked about; "" for the lesson as a whole. */
  blockId: string;
  quote: string;
  /** True when the quote is a selection the student made, false when it is a whole block or question. */
  selected: boolean;
  exercise?: ExerciseContext;
  /** The unfinished proofs of the lesson. They go along when the question is not about an exercise. */
  openProofs?: readonly OpenProof[];
  /** The saved note the selection was made in, when the question follows up on that note. */
  followsThread?: string;
  question: string;
  /** Which question box this came from, so the live answer shows beside it. */
  from: "bubble" | "form";
}

/** A question that is not tied to a passage, asked in office hours. */
export interface FreeAskRequest {
  question: string;
  /** The unit the student filed it under; `GENERAL_UNIT` for none. */
  unit: number;
  /** Which lessons the student has read, as plain lines. */
  progress: string;
  /** What the student has written about their own design, if anything. */
  worksheet?: { title: string; text: string };
  /** The unfinished proofs of the lessons opened so far, the likeliest to be asked about first. */
  openProofs?: readonly OpenProof[];
  /** Told the thread just before it joins the saved ones, so that the page knows where to show it from the start. */
  onThread?: (thread: Thread) => void;
}

/** One question box: the bubble at a block of a lesson, or the lesson's own form. */
export interface Place {
  sectionId: string;
  blockId: string;
  from: "bubble" | "form";
}

/** The professor's notice, if it belongs to this question box. */
export function noticeFor(professor: Professor, place: Place): string {
  const at = professor.noticeAt;
  return at && at.sectionId === place.sectionId && at.from === place.from && (place.from === "form" || at.blockId === place.blockId) ? professor.notice : "";
}

export interface Asking extends Place {
  question: string;
  /** The answer so far. */
  text: string;
}

export interface Professor {
  /** "absent" also when the professor turned out to be unavailable on first use. */
  state: CapState;
  asking: Asking | null;
  /** The last problem or caution, in plain words; "" when there is none. */
  notice: string;
  /** Which question box the notice is about. A notice is shown only there. */
  noticeAt: Place | null;
  clearNotice(): void;
  /**
   * Why the professor may not be asked just now ("" when it may): set while an
   * exam is in progress. Nothing is sent while it is set.
   */
  paused: string;
  /** Resolves true when the answer arrived and became a thread. */
  ask(req: AskRequest): Promise<boolean>;
  /** Asks a question that is not tied to a passage. It is saved as a thread on `OFFICE_HOURS_ID`. */
  askFree(req: FreeAskRequest): Promise<boolean>;
  stop(): void;
}

/**
 * `paused` is why the professor may not be asked now ("" when they may).
 * `recheck` is asked again immediately before anything is sent, and may take
 * a moment (it reads the stored exams again, in case an exam was started in
 * another tab): it resolves to the reason not to send, or "".
 */
export function useProfessor(caps: Capabilities, threads: Threads, announce: (text: string) => void, paused = "", recheck?: () => Promise<string>): Professor {
  const [asking, setAsking] = useState<Asking | null>(null);
  const [notice, setNoticeText] = useState("");
  const [noticeAt, setNoticeAt] = useState<Place | null>(null);
  const [off, setOff] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const recheckRef = useRef(recheck);
  recheckRef.current = recheck;

  /** Sends one question and turns the answer into a saved thread. `input` is built only once it is certain that it will be sent. */
  const run = async (place: Place, rawQuestion: string, input: () => SampleMessage[], meta: Pick<Thread, "passageId" | "section" | "unit" | "blockId" | "quote">, onThread?: (thread: Thread) => void): Promise<boolean> => {
    const sample = caps.sample;
    const question = rawQuestion.trim();
    if (!sample || !question || busy.current || pausedRef.current) return false;
    busy.current = true;

    const control = new AbortController();
    ctl.current = control;
    const setNotice = (text: string) => {
      setNoticeText(text);
      setNoticeAt(text ? place : null);
    };
    setNotice("");
    announce("The professor is thinking.");
    const live = { ...place, question };
    setAsking({ ...live, text: "" });
    const askedAt = Date.now();
    try {
      const why = recheckRef.current ? await recheckRef.current().catch(() => "It could not be checked whether an exam is in progress. Try again in a moment.") : "";
      if (control.signal.aborted) throw new Error("stopped");
      if (why || pausedRef.current) {
        setNotice(why || pausedRef.current);
        announce(why || pausedRef.current);
        return false;
      }
      const { text, truncated } = await sample(input(), {
        modelTier: "default",
        cache: false,
        signal: control.signal,
        onText: ({ text: soFar }) => setAsking({ ...live, text: soFar }),
      });
      const now = Date.now();
      const thread: Thread = {
        id: newThreadId(askedAt),
        v: 1,
        ...meta,
        turns: [
          { role: "student", text: question, at: askedAt },
          { role: "professor", text, at: now },
        ],
        createdAt: askedAt,
        updatedAt: now,
      };
      onThread?.(thread);
      threads.add(thread);
      const cut = truncated ? "That answer was cut short. Ask a narrower follow-up for the rest." : "";
      setNotice(cut);
      announce(`The professor answered: ${text} ${cut}`);
      return true;
    } catch (err) {
      const e = (err ?? {}) as Partial<SampleError>;
      // However the runtime reports it (its own code, or a DOMException), a question the student stopped was stopped.
      const code = control.signal.aborted ? "cancelled" : typeof e.code === "string" ? e.code : "upstream_error";
      if (UNAVAILABLE.has(code)) setOff(true);
      const copy = code === "cancelled" ? "" : errorCopy(code);
      setNotice(copy);
      announce(copy || "Stopped.");
      return false;
    } finally {
      busy.current = false;
      setAsking(null);
      ctl.current = null;
    }
  };

  const ask = (req: AskRequest): Promise<boolean> => {
    const { section, blockId, quote, from } = req;
    return run(
      { sectionId: section.id, blockId, from },
      req.question,
      () =>
        buildProfessorInput({
          passage: { id: section.id, section: section.ref, text: passageContext(section, blockId) },
          quote,
          quoteSelected: req.selected,
          quoteFromNote: !!req.followsThread,
          exercise: req.exercise,
          openProofs: req.openProofs,
          earlier: earlierFor(threadsForPassage(threads.all, section.id), req.followsThread),
          question: req.question.trim(),
        }),
      { passageId: section.id, section: section.ref, unit: req.unitNumber, blockId, quote },
    );
  };

  const askFree = (req: FreeAskRequest): Promise<boolean> => {
    const about = req.unit === GENERAL_UNIT ? "General" : unitTitle(req.unit);
    return run(
      { sectionId: OFFICE_HOURS_ID, blockId: "", from: "form" },
      req.question,
      () => buildFreeInput({ about, progress: req.progress, worksheet: req.worksheet, openProofs: req.openProofs, earlier: freeThreads(threads.all), question: req.question.trim() }),
      { passageId: OFFICE_HOURS_ID, section: "Office hours", unit: req.unit, blockId: "", quote: "" },
      req.onThread,
    );
  };

  return {
    state: off ? "absent" : caps.state.sample,
    asking,
    notice,
    noticeAt,
    paused,
    clearNotice: () => {
      setNoticeText("");
      setNoticeAt(null);
    },
    ask,
    askFree,
    stop: () => ctl.current?.abort(),
  };
}
