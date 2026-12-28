import katex from "katex";
import { useMemo } from "react";

/**
 * Renders trusted, page-authored TeX. Never pass model or stored text here.
 * `strict: "ignore"`: terms are set with \texttt and hold Unicode (λ, →), which KaTeX draws but would warn about on every render.
 */
export function Tex({ tex, block }: { tex: string; block?: boolean }) {
  const html = useMemo(
    () => katex.renderToString(tex, { displayMode: !!block, throwOnError: false, strict: "ignore" }),
    [tex, block],
  );
  return <span className={block ? "tex-block" : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
}
