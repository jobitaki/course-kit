import { useEffect, useRef, useState } from "react";
import { useCourse } from "../../course/current";
import { blockKind } from "../../course/kinds";
import { toolMoveTitle, toolWhen, toolWorks } from "../../course/toolkit";
import type { Block, CoreBlock, Tool } from "../../course/types";
import { GraphPicture } from "./GraphPicture";
import { Prose } from "./Prose";
import { Tex } from "./Tex";
import { WorksTag } from "./WorksTag";

export { blockNames } from "../blockNames";

/**
 * Math that may be wider than its place. It scrolls sideways, and whenever it
 * really is too wide (at any screen size) it says so and can be reached and
 * scrolled from the keyboard.
 */
export function WideMath({ className, label, tex }: { className: string; label: string; tex: string }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWide(el.scrollWidth > el.clientWidth + 1);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    if (el.firstElementChild) seen.observe(el.firstElementChild);
    return () => seen.disconnect();
  }, [tex]);
  return (
    <>
      <div ref={box} className={`${className} wide-math`} data-wide={wide || undefined} tabIndex={wide ? 0 : undefined} role="group" aria-label={wide ? `${label} Wider than the screen: scroll sideways to see all of it.` : label}>
        <Tex tex={tex} block />
      </div>
      {wide && <p className="wide-hint">This is wider than the screen. Slide it sideways to see the rest.</p>}
    </>
  );
}

/**
 * A technique: when to reach for it, what it leaves you with, and the
 * move of the proof builder that does it, under the title the builder gives.
 * `title` is the card's heading where cards stand in a list of their own.
 */
export function ToolCard({ tool }: { tool: Tool }) {
  return (
    <div className="tool" data-tool={tool.id}>
      <div className="tool-head">
        <span className="tool-tag">Tool</span>
        <p className="tool-name">
          <Prose text={tool.name} />
        </p>
        <WorksTag on={toolWorks(tool)} />
      </div>
      <ToolFacts tool={tool} />
    </div>
  );
}
/** What a card says under its name. */
export function ToolFacts({ tool }: { tool: Tool }) {
  const move = toolMoveTitle(tool);
  return (
    <dl className="tool-facts">
      <div>
        <dt>Use it when</dt>
        <dd>
          <Prose text={`${toolWhen(tool)}. ${tool.when}`} />
        </dd>
      </div>
      <div>
        <dt>It gives you</dt>
        <dd>
          <Prose text={tool.gives} />
        </dd>
      </div>
      {move && (
        <div>
          <dt>In the builder</dt>
          <dd>
            the move <strong className="tool-move">“<Prose text={move} />”</strong>
          </dd>
        </div>
      )}
      {tool.books && (
        <div>
          <dt>In books</dt>
          <dd>
            <Prose text={tool.books} />
          </dd>
        </div>
      )}
    </dl>
  );
}

/** What the plug-ins draw under the text of an example. */
function ExampleExtras({ block }: { block: Extract<CoreBlock, { kind: "example" }> }) {
  return useCourse().plugins.map(({ id, ExampleExtra }) => ExampleExtra && <ExampleExtra key={id} block={block} />);
}

/** One block of a lesson. */
export function BlockView({ block: any }: { block: Block }) {
  const own = blockKind(any.kind);
  if (own) return <own.View block={any as never} />;
  const block = any as CoreBlock;
  if (block.kind === "p")
    return (
      <p>
        <Prose text={block.text} />
      </p>
    );
  if (block.kind === "h")
    return (
      <h2 className="block-heading">
        <Prose text={block.text} />
      </h2>
    );
  if (block.kind === "list") {
    const items = block.items.map((x, i) => (
      <li key={i}>
        <Prose text={x} />
      </li>
    ));
    return block.numbered ? <ol className="block-list">{items}</ol> : <ul className="block-list">{items}</ul>;
  }
  if (block.kind === "example")
    return (
      <div className="example">
        <p>
          <span className="example-tag">Example</span>
          <Prose text={block.text} />
        </p>
        <ExampleExtras block={block} />
      </div>
    );
  if (block.kind === "graph")
    return (
      <figure className="graph">
        <GraphPicture nodes={block.nodes} edges={block.edges} highlight={block.highlight} label={block.caption.replace(/`/g, "")} />
        <figcaption>
          <Prose text={block.caption} />
        </figcaption>
      </figure>
    );
  return <ToolCard tool={block.tool} />;
}
