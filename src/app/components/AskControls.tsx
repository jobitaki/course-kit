import type { Professor } from "../useProfessor";

/**
 * The button of a question box: Ask, or Stop while this box's question is
 * being answered. Only one question is answered at a time.
 */
export function AskButton({ professor, mine, text }: { professor: Professor; mine: boolean; text: string }) {
  if (professor.asking && mine)
    return (
      <button type="button" key="stop" className="btn" onClick={professor.stop}>
        Stop
      </button>
    );
  return (
    <button type="submit" key="ask" className="btn btn-primary" disabled={professor.state !== "ready" || !!professor.asking || !!professor.paused || !text.trim()}>
      Ask
    </button>
  );
}

/** A few words under a question box about why asking is not possible right now, or "". */
export function askHint(professor: Professor, mine: boolean, otherwise = ""): string {
  if (professor.state === "absent") return "The professor is not available in this view.";
  if (professor.paused) return professor.paused;
  if (professor.state === "pending") return "Connecting to the professor…";
  if (professor.asking && !mine) return "The professor is still answering your last question.";
  return otherwise;
}
