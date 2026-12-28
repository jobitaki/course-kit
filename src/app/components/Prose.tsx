/** Page-authored prose: text between backticks is shown as code. Also safe for stored text, which stays a text node. */
export function Prose({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) =>
        i % 2 ? (
          // A short term stays on one line; a long one may wrap rather than push the page sideways.
          <code key={i} className={part.length > 22 ? "code-long" : undefined}>
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}
