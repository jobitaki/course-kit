import { proseParts } from "../prose";

/** Page-authored prose: text between backticks is shown as code, *a term* between asterisks in italics. Also safe for stored text, which stays a text node. */
export function Prose({ text }: { text: string }) {
  return (
    <>
      {proseParts(text).map((part, i) =>
        part.kind === "code" ? (
          // A short term stays on one line; a long one may wrap rather than push the page sideways.
          <code key={i} className={part.text.length > 22 ? "code-long" : undefined}>
            {part.text}
          </code>
        ) : part.kind === "em" ? (
          <em key={i}>{part.text}</em>
        ) : (
          part.text
        ),
      )}
    </>
  );
}
