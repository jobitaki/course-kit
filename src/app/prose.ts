// The notation of page-authored text, without React: text between backticks is code, and *a term* between asterisks is set
// in italics. An asterisk that does not open or close a term (as in "2 * 3", or "a*b") stays as it is.

export type ProsePart = { kind: "text" | "code" | "em"; text: string };

/** A term in asterisks: it begins after a blank or a sign, has no blank just inside the asterisks, and ends before a blank or a sign. */
const EMPHASIS = /(^|[^\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g;

function emphasis(text: string): ProsePart[] {
  const out: ProsePart[] = [];
  let from = 0;
  for (const m of text.matchAll(EMPHASIS)) {
    const at = m.index + m[1]!.length;
    if (at > from) out.push({ kind: "text", text: text.slice(from, at) });
    out.push({ kind: "em", text: m[2]! });
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push({ kind: "text", text: text.slice(from) });
  return out;
}

/** A text in its parts, in order. Nothing inside code is read as emphasis. */
export const proseParts = (text: string): ProsePart[] => text.split("`").flatMap((part, i): ProsePart[] => (i % 2 ? [{ kind: "code", text: part }] : emphasis(part)));

/** The words alone, for what is spoken or counted: no backticks, and no asterisks around a term. */
export const plainProse = (text: string): string => proseParts(text).map((p) => p.text).join("");
