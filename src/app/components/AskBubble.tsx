import { Children, type ReactNode, type Ref } from "react";
import { useDraft } from "../drafts";
import type { Professor } from "../useProfessor";
import { AskButton, askHint } from "./AskControls";

export const BUBBLE_WIDTH = 440;

/** Where a question is being asked: at a block or question of the lesson. */
export interface Anchor {
  blockId: string;
  /** The selected text, or the whole block when its button was used. */
  quote: string;
  /** True when the quote is a selection the student made (shown in the bubble). */
  selected: boolean;
  /** Set when the selection was made inside a saved note: the question follows up on that note's thread. */
  noteId?: string;
  /** Position inside the lesson card, in CSS pixels. */
  top: number;
  left: number;
}

/**
 * The question box that opens right at the text being asked about. Its head
 * (with Close) and its foot (the box and Ask) always stay in view; earlier
 * questions scroll between them.
 */
export function AskBubble({
  anchor,
  draftKey,
  professor,
  notice,
  mine,
  boxRef,
  onAsk,
  onClose,
  children,
}: {
  anchor: Anchor;
  /** Where this bubble's unsent question is kept: one per place, so it does not follow the student around. */
  draftKey: string;
  professor: Professor;
  /** A problem with the last question asked here, or "". */
  notice: string;
  /** True when the question being answered was asked from this bubble. */
  mine: boolean;
  boxRef: Ref<HTMLTextAreaElement>;
  onAsk: (question: string) => void;
  onClose: () => void;
  /** Earlier questions at this place, and the answer now arriving. */
  children: ReactNode;
}) {
  const [draft, setDraft] = useDraft(draftKey);
  const gone = professor.state === "absent";
  const hint = askHint(professor, mine);
  const hasThread = Children.toArray(children).length > 0 || anchor.selected;
  return (
    <form
      className="bubble"
      style={{ top: anchor.top, left: anchor.left, width: `min(${BUBBLE_WIDTH}px, calc(100% - 24px))` }}
      aria-label="Ask the professor about this part"
      onSubmit={(e) => {
        e.preventDefault();
        onAsk(draft);
      }}
    >
      <div className="bubble-head">
        <label htmlFor="bubble-box">Ask about this part</label>
        <button type="button" className="btn btn-small" onClick={onClose}>
          Close
        </button>
      </div>
      {hasThread && (
        <div className="bubble-thread" tabIndex={0} role="group" aria-label="The part you selected and earlier questions here">
          {anchor.selected && <blockquote className="note-quote bubble-quote">{anchor.quote}</blockquote>}
          {children}
        </div>
      )}
      <div className="bubble-foot">
        <textarea
          id="bubble-box"
          ref={boxRef}
          rows={2}
          value={draft}
          disabled={gone}
          placeholder={gone ? "The professor is not available in this view." : "Your question"}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="ask-row">
          <span className="ask-hint">{gone ? "" : hint}</span>
          <AskButton professor={professor} mine={mine} text={draft} />
        </div>
        {notice && <p className="notice">{notice}</p>}
      </div>
    </form>
  );
}
