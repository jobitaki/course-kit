import { useState, type ReactNode } from "react";
import type { Thread } from "../../professor/threads";
import { highlight } from "../officeHours";

/** Whether a saved thread is a review card, and the one tap that changes it. */
export interface NoteCard {
  inReview: boolean;
  /** Why the card cannot be changed just now (the review cards are not loaded), "" when it can. */
  unavailable?: string;
  onToggle(): void;
}

/** Stored text with the parts that match a search marked. Always text nodes. */
export function Marked({ text, terms }: { text: string; terms?: readonly string[] }) {
  if (!terms || terms.length === 0) return <>{text}</>;
  return (
    <>
      {highlight(text, terms).map((piece, i) => (piece.hit ? <mark key={i}>{piece.text}</mark> : piece.text))}
    </>
  );
}

const fmtTime = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** One saved question and its answer. Model and stored text are only ever text nodes. */
export function ThreadNote({
  thread,
  status,
  onRetry,
  onDelete,
  deleting,
  hideQuote,
  card,
  terms,
  extra,
}: {
  thread: Thread;
  status: string;
  onRetry?: () => void;
  /** Called with the note's element once the student has confirmed. */
  onDelete: (note: HTMLElement | null) => void;
  /** The delete is under way (it waits for a save that is still in flight). */
  deleting?: boolean;
  hideQuote?: boolean;
  /** Offers "Add to review" on the note. */
  card?: NoteCard;
  /** Search words to mark in the text. */
  terms?: readonly string[];
  /** More actions for the note, shown before Delete: a link back to its passage. */
  extra?: ReactNode;
}) {
  // Deleting asks once more, in place: the page cannot use a browser confirm box.
  const [confirming, setConfirming] = useState(false);
  return (
    <section className="note" aria-label="Saved question" tabIndex={-1} aria-busy={deleting || undefined} data-thread={thread.id} data-note-block={thread.blockId}>
      {thread.quote && !hideQuote && (
        <blockquote className="note-quote">
          <Marked text={thread.quote} terms={terms} />
        </blockquote>
      )}
      {thread.turns.map((turn, i) => (
        <div className={`turn turn-${turn.role}`} key={i}>
          <span className="turn-who">{turn.role === "student" ? "You" : "Professor"}</span>
          <p className="turn-text" data-select>
            <Marked text={turn.text} terms={terms} />
          </p>
        </div>
      ))}
      <p className="note-meta">
        {fmtTime(thread.createdAt)} · {status}
      </p>
      <div className="note-actions">
        {deleting && <span className="note-confirm">Deleting this note…</span>}
        {!deleting && onRetry && (
          <button type="button" className="btn btn-small" onClick={onRetry}>
            Try saving again
          </button>
        )}
        {!deleting && !confirming && extra}
        {!deleting && !confirming && card && (
          card.unavailable ? (
            <button type="button" className="btn btn-small note-card" disabled>
              {card.unavailable}
            </button>
          ) : (
            <button type="button" className="btn btn-small note-card" aria-pressed={card.inReview} onClick={card.onToggle}>
              {card.inReview ? "In review. Remove" : "Add to review"}
            </button>
          )
        )}
        {deleting ? null : confirming ? (
          <>
            <span className="note-confirm">Delete this note for good?</span>
            <button type="button" className="btn btn-small btn-danger" onClick={(e) => onDelete(e.currentTarget.closest<HTMLElement>(".note"))}>
              Delete
            </button>
            <button type="button" className="btn btn-small" onClick={() => setConfirming(false)}>
              Keep
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-small btn-quiet" onClick={() => setConfirming(true)}>
            Delete note
          </button>
        )}
      </div>
    </section>
  );
}

/** A question whose answer is still arriving. */
export function LiveTurn({ question, text }: { question: string; text: string }) {
  return (
    <section className="note note-live" aria-label="Question being answered">
      <div className="turn turn-student">
        <span className="turn-who">You</span>
        <p className="turn-text">{question}</p>
      </div>
      <div className="turn turn-professor">
        <span className="turn-who">Professor</span>
        <p className="turn-text">{text || "Thinking…"}</p>
      </div>
    </section>
  );
}
