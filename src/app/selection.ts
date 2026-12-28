// Reading and marking the text a student selects in a lesson.

/**
 * The selected lesson text, with each formula given as its TeX source. A plain
 * toString() of a selection over KaTeX yields every symbol twice, one per line.
 */
export function selectionText(range: Range): string {
  const frag = range.cloneContents();
  frag.querySelectorAll(".katex").forEach((k) => {
    const tex = k.querySelector("annotation")?.textContent;
    k.replaceWith(` ${tex ?? k.querySelector(".katex-html")?.textContent ?? ""} `);
  });
  frag.querySelectorAll(".katex-mathml").forEach((m) => m.remove());
  frag.querySelectorAll("p, div").forEach((el) => el.append(" "));
  return (frag.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
}

/**
 * Keeps the asked-about text marked while the bubble is open, even though
 * typing in the bubble clears the browser's own selection. Null removes the mark.
 */
export function markRange(range: Range | null): void {
  try {
    if (range && "highlights" in CSS && typeof Highlight === "function") CSS.highlights.set("asked", new Highlight(range));
    else if ("highlights" in CSS) CSS.highlights.delete("asked");
  } catch {
    /* a visual extra only */
  }
}
