// The limits of what an exam keeps of an answer. No React.

/** The longest text one field of an answer may hold. The fields themselves stop at it, so nothing is ever cut without the student seeing it. */
export const MAX_ANSWER_TEXT = 2000;
/** A field of a saved answer read back: text, and never longer than that. */
export const answerText = (x: unknown, max = MAX_ANSWER_TEXT): string => (typeof x === "string" ? x.slice(0, max) : "");
