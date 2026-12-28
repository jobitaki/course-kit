// Asking the professor at a place on the page: the "?" beside each part, the
// "Ask about this" chip that follows a selection, and the bubble that opens
// right there. One host looks after one card (a lesson, or one section's
// practice on a chapter's practice page) and the threads of its section.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { Section } from "../course/types";
import type { ExerciseContext, OpenProof } from "../professor/prompt";
import { threadsForPassage, type Thread } from "../professor/threads";
import { AskBubble, BUBBLE_WIDTH, type Anchor } from "./components/AskBubble";
import { LiveTurn, ThreadNote, type NoteCard } from "./components/ThreadNote";
import { clearDraftIfUnchanged, draftKeys, drafts } from "./drafts";
import { CHIP_HOLD_MS, chipPlace, type Box } from "./askPlace";
import { anchorHome } from "./exercises/anchors";
import { markRange, selectionText } from "./selection";
import { noticeFor, type Asking, type Professor } from "./useProfessor";
import { underStrip } from "./strip";
import type { Threads } from "./useThreads";

/** What a "?" at some part of the card asks about. */
export interface AskSource {
  /** The part as plain text. */
  quote: string;
  /** For a question or an exercise: how far the student has got with it. */
  exercise?: ExerciseContext;
}

/** The chip that follows a selection: what it would ask about, the selection as it was when the chip appeared, and where its first and last lines were. */
interface ChipAt {
  anchor: Anchor;
  range: Range;
  first: Box;
  last: Box;
}

/** What an exercise gives the host so that its "?" buttons work: `node` is the path of a derivation node, when one was asked about. */
export type SourceGetter = (node?: string) => AskSource | null;

/** What a part of the card needs in order to offer "ask about this". */
export interface AskApi {
  /** The "?" button for a part. `blockId` must also be the `data-block` of the element around it. */
  button(blockId: string, what: string): ReactNode;
  /** Registers (or, with null, removes) what an exercise says about itself. Its node buttons use the ids `<exerciseId>@s<stage>:<path>`. */
  provide(exerciseId: string, getter: SourceGetter | null): void;
  /** Opens the question box at a part and asks this question there at once. Left out where the professor cannot be asked, as on a review card. */
  send?(blockId: string, question: string): void;
  /** False where there is no professor to send to: then nothing offers it. */
  canSend?: boolean;
}

export interface AskHost {
  /** Goes on the card: the positioned element that holds the parts and the bubble. */
  card: RefObject<HTMLElement | null>;
  api: AskApi;
  /** The saved threads of this section. */
  here: Thread[];
  /** The question now being answered, if it was asked in this section. */
  askingHere: Asking | null;
  /** True when the answer now arriving shows in the open bubble. */
  liveInBubble: boolean;
  /** The chip and the bubble. Render inside the card. */
  overlay: ReactNode;
  /** A saved thread as a note. */
  note(t: Thread, hideQuote?: boolean): ReactNode;
  /** The plain text of a part, as a "?" there would quote it. */
  wholeQuote(blockId: string): string;
  /** Asks from the bubble or, with "form", about the section as a whole. Resolves true when answered. */
  ask(from: "bubble" | "form", question: string): Promise<boolean>;
  /** A problem with a question asked in a bubble that has since been closed. */
  strayNotice: string;
  /** True while this card is on the page. */
  mounted: RefObject<boolean>;
}

/**
 * The part of a block that its bubble opens under. A large block (an exercise, a derivation node with
 * its premises) marks its own first line with `data-ask-at`, so the bubble opens by the "?" that was
 * pressed and not at the far end of the block.
 */
const askPlace = (block: HTMLElement): HTMLElement => block.querySelector<HTMLElement>("[data-ask-at]") ?? block;

export function useAskHost({
  section,
  unitNumber,
  professor,
  threads,
  onLiveBoxClosed,
  sourceOf,
  focusFallback,
  cardOf,
  openProofs,
}: {
  section: Section;
  unitNumber: number;
  professor: Professor;
  threads: Threads;
  /** Told when the bubble that asked the question now being answered is no longer open here. */
  onLiveBoxClosed: (closed: boolean) => void;
  /** What the lesson's own parts (blocks, questions) say about themselves; exercises register theirs through `api.provide`. */
  sourceOf?: (blockId: string) => AskSource | null;
  /** Where focus goes when a bubble closes and its "?" is gone. */
  focusFallback?: RefObject<HTMLElement | null>;
  /** The review card of a thread: every note offers "Add to review" when this is given. */
  cardOf?: (t: Thread) => NoteCard;
  /** The proofs of the section that the student has not finished, as they stand when a question is sent. */
  openProofs: () => OpenProof[];
}): AskHost {
  // A small "Ask about this" button that follows the selection, and the question bubble it opens.
  const [chip, setChip] = useState<ChipAt | null>(null);
  const chipEl = useRef<HTMLButtonElement | null>(null);
  // When the chip was last pressed: the press itself can collapse the selection, and that must not take the chip away under the finger.
  const chipPressed = useRef(0);
  const [bubble, setBubble] = useState<Anchor | null>(null);
  const bubbleBox = useRef<HTMLTextAreaElement | null>(null);
  // The selection a bubble was opened on, kept so the bubble can find its place again when the layout changes.
  const askedRange = useRef<Range | null>(null);
  const bubbleRef = useRef<Anchor | null>(null);
  bubbleRef.current = bubble;
  // An answer can arrive after the student has left this card. Nothing here may touch the page then.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const card = useRef<HTMLElement | null>(null);
  const getters = useRef(new Map<string, SourceGetter>());

  const here = threadsForPassage(threads.all, section.id);
  const { asking } = professor;
  const askingHere = asking?.sectionId === section.id ? asking : null;
  const liveInBubble = !!askingHere && askingHere.from === "bubble" && bubble?.blockId === askingHere.blockId;

  // The bubble that asked the question now being answered has been closed (or moved to another part).
  const liveBoxClosed = !!askingHere && askingHere.from === "bubble" && !liveInBubble;
  const isAskingHere = !!askingHere;
  useEffect(() => {
    // Only the card the question was asked in has anything to say about its box.
    if (!isAskingHere) return;
    onLiveBoxClosed(liveBoxClosed);
    return () => onLiveBoxClosed(false);
  }, [onLiveBoxClosed, liveBoxClosed, isAskingHere]);

  useEffect(() => () => markRange(null), []);

  const sourceRef = useRef(sourceOf);
  sourceRef.current = sourceOf;
  /** What a part says about itself: a lesson part, an exercise, or one node of an exercise's derivation. */
  const source = (blockId: string): AskSource | null => {
    const own = sourceRef.current?.(blockId);
    if (own) return own;
    const at = blockId.indexOf("@");
    const getter = getters.current.get(at < 0 ? blockId : blockId.slice(0, at));
    return getter?.(at < 0 ? undefined : blockId.slice(at + 1)) ?? null;
  };
  const wholeQuote = (blockId: string): string => source(blockId)?.quote ?? "";

  const blockEl = (blockId: string): HTMLElement | null => [...(card.current?.querySelectorAll<HTMLElement>("[data-block]") ?? [])].find((el) => el.dataset.block === blockId) ?? null;
  /** The "?" button of a part, where focus goes back to when its bubble closes. */
  const askButtonOf = (blockId: string): HTMLElement | null => blockEl(blockId)?.querySelector<HTMLElement>(".block-ask") ?? null;

  const closeBubble = () => {
    const was = bubbleRef.current;
    if (!was) return;
    markRange(null);
    askedRange.current = null;
    const focusInside = !!document.activeElement?.closest(".bubble");
    flushSync(() => setBubble(null));
    // Closing must not leave the focus nowhere: go back to the button that opens this bubble.
    if (focusInside || document.activeElement === document.body) (askButtonOf(was.blockId) ?? focusFallback?.current)?.focus({ preventScroll: true });
  };
  const closeRef = useRef(closeBubble);
  closeRef.current = closeBubble;

  // Escape closes the bubble wherever the focus happens to be.
  const bubbleOpen = !!bubble;
  useEffect(() => {
    if (!bubbleOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [bubbleOpen]);

  /** Where to put a bubble so it sits just under `rect` and stays inside the card. */
  const place = (rect: DOMRect): { top: number; left: number } => {
    const box = card.current!.getBoundingClientRect();
    const width = Math.min(BUBBLE_WIDTH, box.width - 24);
    return {
      top: rect.bottom - box.top + 10,
      left: Math.max(12, Math.min(rect.left - box.left, box.width - width - 12)),
    };
  };
  const placeRef = useRef(place);
  placeRef.current = place;

  // The bubble's position is worked out from where its text is. When the layout changes (the window
  // is resized, the tablet is turned, something above grows), work it out again.
  useEffect(() => {
    if (!bubbleOpen) return;
    const again = () =>
      setBubble((cur) => {
        if (!cur || !card.current) return cur;
        const rects = cur.selected ? askedRange.current?.getClientRects() : undefined;
        const block = [...card.current.querySelectorAll<HTMLElement>("[data-block]")].find((el) => el.dataset.block === cur.blockId);
        const rect = rects && rects.length > 0 ? rects[rects.length - 1]! : block ? askPlace(block).getBoundingClientRect() : undefined;
        if (!rect) return cur;
        const at = placeRef.current(rect);
        return Math.abs(at.top - cur.top) < 1 && Math.abs(at.left - cur.left) < 1 ? cur : { ...cur, ...at };
      });
    window.addEventListener("resize", again);
    window.addEventListener("orientationchange", again);
    const sized = typeof ResizeObserver === "function" ? new ResizeObserver(again) : null;
    if (card.current) sized?.observe(card.current);
    return () => {
      window.removeEventListener("resize", again);
      window.removeEventListener("orientationchange", again);
      sized?.disconnect();
    };
  }, [bubbleOpen]);

  // When text in the card is selected, offer to ask about it right there.
  // The offer waits until the selection has settled, so it does not chase a
  // finger that is still dragging the selection handles.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const region = (n: Node | null) => (n instanceof Element ? n : n?.parentElement)?.closest("[data-select]") ?? null;
    const onSelection = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const sel = window.getSelection();
        const drop = () => {
          // A tap on the chip may collapse the selection before the click arrives: the chip stays for that tap.
          if (Date.now() - chipPressed.current < CHIP_HOLD_MS) return;
          setChip(null);
        };
        if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !card.current) return drop();
        const [from, to] = [region(sel.anchorNode), region(sel.focusNode)];
        // The saved notes beside the lesson stand outside the card but belong to it.
        const mine = (el: Element) => card.current!.contains(el) || (!!el.closest(".margin .note") && card.current!.closest(".sheet")?.contains(el) === true);
        if (!from || !to || !mine(from) || !mine(to)) return drop();
        const range = sel.getRangeAt(0);
        const quote = selectionText(range);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
        const first = rects[0];
        const last = rects[rects.length - 1];
        if (!quote || !first || !last) return drop();
        const end = range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement;
        // A selection inside a saved note asks a follow-up at the place that note hangs on.
        const noteEl = end?.closest<HTMLElement>(".note[data-thread]");
        const blockId = noteEl ? (noteEl.dataset.noteBlock ?? "") : (end?.closest<HTMLElement>("[data-block]")?.dataset.block ?? "");
        const toBox = (r: DOMRect): Box => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
        setChip({ anchor: { blockId, quote, selected: true, noteId: noteEl?.dataset.thread, ...placeRef.current(last) }, range: range.cloneRange(), first: toBox(first), last: toBox(last) });
      }, 250);
    };
    document.addEventListener("selectionchange", onSelection);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", onSelection);
    };
  }, []);

  const openBubble = (anchor: Anchor, range: Range | null) => {
    markRange(range);
    askedRange.current = range;
    // Render the bubble at once so the question box can take focus inside the
    // same tap; iPad only raises the keyboard for focus made during a tap.
    flushSync(() => {
      setChip(null);
      setBubble(anchor);
    });
    bubbleBox.current?.focus({ preventScroll: true });
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    bubbleBox.current?.closest(".bubble")?.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
  };

  // The chip finds its own place once it is on the page and its width is known.
  useLayoutEffect(() => {
    const el = chipEl.current;
    if (!chip || !el || !card.current) return;
    const vv = window.visualViewport;
    const view = { top: Math.max(vv?.offsetTop ?? 0, underStrip()), bottom: (vv?.offsetTop ?? 0) + (vv?.height ?? window.innerHeight) };
    const box = card.current.getBoundingClientRect();
    // A selection in a margin note stands outside the card: the chip goes beside it, inside the margin.
    const margin = chip.anchor.noteId ? card.current.closest(".sheet")?.querySelector(".margin")?.getBoundingClientRect() : undefined;
    const at = chipPlace({ first: chip.first, last: chip.last, card: box, across: margin ?? box, chip: { width: el.offsetWidth, height: el.offsetHeight }, view });
    el.style.top = `${at.top}px`;
    el.style.left = `${at.left}px`;
    el.dataset.side = at.side;
    el.style.visibility = "visible";
  }, [chip]);

  // The quote and the range were taken down when the chip appeared, so a selection the tap has collapsed since is no loss.
  const openFromSelection = () => {
    if (!chip) return;
    openBubble(chip.anchor, chip.range);
    window.getSelection()?.removeAllRanges();
  };

  const openAt = (blockId: string, button: HTMLElement) => {
    const cur = bubbleRef.current;
    if (cur?.blockId === blockId && !cur.selected) return closeBubble();
    const quote = wholeQuote(blockId);
    const at = button.closest<HTMLElement>("[data-block]");
    if (!quote || !at) return;
    window.getSelection()?.removeAllRanges();
    openBubble({ blockId, quote, selected: false, ...place(askPlace(at).getBoundingClientRect()) }, null);
  };
  const openAtRef = useRef(openAt);
  openAtRef.current = openAt;

  const ask = async (from: "bubble" | "form", question: string): Promise<boolean> => {
    const at = from === "bubble" ? bubbleRef.current : null;
    if (from === "bubble" && !at) return false;
    const blockId = at?.blockId ?? "";
    const draftKey = at ? draftKeys.bubble(section.id, blockId) : draftKeys.lesson(section.id);
    // A selection inside an exercise (its text, a hint, what the checker said) is still a question about that exercise.
    const exercise = blockId ? source(blockId)?.exercise : undefined;
    const ok = await professor.ask({
      section,
      unitNumber,
      blockId,
      quote: at?.quote ?? "",
      selected: at?.selected ?? false,
      exercise,
      openProofs: exercise ? undefined : openProofs(),
      followsThread: at?.noteId,
      question,
      from,
    });
    // Clear the box only if it still holds what was sent.
    if (ok) clearDraftIfUnchanged(draftKey, question);
    // The student may have moved elsewhere while the answer came in: leave their focus alone.
    if (!mounted.current) return ok;
    // The Ask button was replaced by Stop while the answer came in; do not leave the focus nowhere.
    if (from === "bubble" && document.activeElement === document.body) bubbleBox.current?.focus({ preventScroll: true });
    return ok;
  };

  // The question goes through the box at the part, where the answer shows and can be followed up. What the student has typed there and not sent stays.
  const send = (blockId: string, question: string) => {
    const cur = bubbleRef.current;
    if (cur?.blockId !== blockId || cur.selected) {
      const button = askButtonOf(blockId);
      if (button) openAt(blockId, button);
    }
    if (professor.state === "absent" || bubbleRef.current?.blockId !== blockId) return;
    const key = draftKeys.bubble(section.id, blockId);
    // In the box as well, so that a question that could not be sent just now, or was cut off, can be asked again with one tap.
    if (!drafts.get(key).trim()) drafts.set(key, question);
    void ask("bubble", question);
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  // Where focus goes once a deleted note has left the page; run when the list of notes has changed.
  const afterDelete = useRef<(() => void) | null>(null);
  useEffect(() => {
    afterDelete.current?.();
    afterDelete.current = null;
  }, [here.length]);

  const removeNote = async (t: Thread, noteEl: HTMLElement | null) => {
    const sibling = (el: Element | null | undefined) => (el instanceof HTMLElement && el.classList.contains("note") && !el.classList.contains("note-live") ? el : null);
    const next = sibling(noteEl?.nextElementSibling) ?? sibling(noteEl?.previousElementSibling);
    const inBubble = !!noteEl?.closest(".bubble");
    const margin = noteEl?.closest(".margin")?.querySelector<HTMLElement>("h2") ?? document.getElementById("margin-title");
    // The note's buttons are replaced by "Deleting…": keep the focus on the note meanwhile.
    noteEl?.focus({ preventScroll: true });
    // Set before the delete, because the page may redraw before this function continues.
    const focusNext = () => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const home = inBubble ? bubbleBox.current : margin;
      (next?.isConnected ? next : home)?.focus({ preventScroll: true });
    };
    afterDelete.current = focusNext;
    const gone = await threads.remove(t);
    if (!gone && afterDelete.current === focusNext) afterDelete.current = null;
  };

  const note = (t: Thread, hideQuote = false) => (
    <ThreadNote
      key={t.id}
      thread={t}
      hideQuote={hideQuote}
      status={threads.saveLabel(t.id)}
      deleting={threads.saveState(t.id) === "deleting"}
      card={cardOf?.(t)}
      onDelete={(el) => void removeNote(t, el)}
      onRetry={threads.saveState(t.id) === "failed" ? () => threads.retrySave(t) : undefined}
    />
  );

  const counts = new Map<string, number>();
  // A thread from before stages were part of a derivation line's id is counted at its exercise (see `anchorHome`).
  for (const t of here) counts.set(anchorHome(t.blockId), (counts.get(anchorHome(t.blockId)) ?? 0) + 1);
  const canSend = professor.state !== "absent";
  const openId = bubble && !bubble.selected ? bubble.blockId : null;
  const countKey = [...counts].map(([k, n]) => `${k}:${n}`).join("|");
  // The buttons only change when a count or the open bubble does, so parts that take `api` need not redraw on every keystroke.
  const api = useMemo<AskApi>(
    () => ({
      button(blockId, what) {
        const n = counts.get(blockId) ?? 0;
        return (
          <button
            type="button"
            className={`block-ask${n ? " block-ask-has" : ""}`}
            aria-label={n ? `${what}: ${n} saved ${n === 1 ? "question" : "questions"}. Open or ask another` : `Ask about ${what}`}
            aria-expanded={openId === blockId}
            onClick={(e) => openAtRef.current(blockId, e.currentTarget)}
          >
            <span className="ask-mark">{n || "?"}</span>
          </button>
        );
      },
      provide(exerciseId, getter) {
        if (getter) getters.current.set(exerciseId, getter);
        else getters.current.delete(exerciseId);
      },
      send: (blockId, question) => sendRef.current(blockId, question),
      canSend,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [countKey, openId, canSend],
  );

  const at = professor.noticeAt;
  const strayNotice = at && at.sectionId === section.id && at.from === "bubble" && !(bubble && bubble.blockId === at.blockId) ? professor.notice : "";

  const overlay = (
    <>
      {chip && !bubble && (
        <button
          type="button"
          className="ask-chip"
          ref={chipEl}
          style={{ top: chip.anchor.top, left: chip.anchor.left, visibility: "hidden" }}
          onPointerDown={(e) => {
            // Keeps the selection (and the keyboard focus) where it is, and holds the chip through the tap.
            e.preventDefault();
            chipPressed.current = Date.now();
          }}
          onClick={openFromSelection}
        >
          Ask about this
        </button>
      )}
      {bubble && (
        <AskBubble
          key={`${bubble.blockId}/${bubble.selected}`}
          anchor={bubble}
          draftKey={draftKeys.bubble(section.id, bubble.blockId)}
          professor={professor}
          notice={noticeFor(professor, { sectionId: section.id, blockId: bubble.blockId, from: "bubble" })}
          mine={liveInBubble}
          boxRef={bubbleBox}
          onAsk={(q) => void ask("bubble", q)}
          onClose={closeBubble}
        >
          {here.filter((t) => anchorHome(t.blockId) === bubble.blockId).map((t) => note(t, !t.quote.trim() || t.quote === bubble.quote || t.quote === wholeQuote(bubble.blockId)))}
          {liveInBubble && askingHere && <LiveTurn question={askingHere.question} text={askingHere.text} />}
        </AskBubble>
      )}
    </>
  );

  return { card, api, here, askingHere, liveInBubble, overlay, note, wholeQuote: useCallback(wholeQuote, []), ask, strayNotice, mounted };
}
