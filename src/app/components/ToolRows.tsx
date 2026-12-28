// A tool as one line of a list: its name and when to use it. A tap opens the
// rest of the card in place. The Tools panel and the Toolkit page are lists
// of these, with a filter above them.
import { useId, type ReactNode } from "react";
import type { Tool } from "../../course/types";
import { toolWhen, toolWorks } from "../../course/toolkit";
import { ToolFacts } from "./BlockView";
import { Prose } from "./Prose";
import { WorksTag } from "./WorksTag";

export function ToolRow({ tool, children }: { tool: Tool; /** Under the card when it is open. */ children?: ReactNode }) {
  const when = toolWhen(tool);
  return (
    <details className="tool tool-row" data-tool={tool.id}>
      <summary>
        <div className="tool-line">
          <h4 className="tool-name">
            <Prose text={tool.name} />
          </h4>
          <WorksTag on={toolWorks(tool)} />
        </div>
        <p className="tool-short">
          <Prose text={when.charAt(0).toUpperCase() + when.slice(1)} />
        </p>
      </summary>
      <ToolFacts tool={tool} />
      {children}
    </details>
  );
}

/** What is typed is found in any part of a card, also in one that is closed. */
export function ToolFilter({ value, onChange, found, narrowed, children }: { value: string; onChange: (text: string) => void; /** How many tools are left, once something is typed or chosen. */ found: number; /** Whether something else leaves tools out as well. */ narrowed?: boolean; /** Other ways to choose, under the box. */ children?: ReactNode }) {
  const id = useId();
  return (
    <div className="tool-filter" role="search">
      <label className="field-label" htmlFor={id}>
        Find a tool by a word or a sign
      </label>
      <input id={id} className="search-field" type="search" value={value} autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="search" data-tool-filter="" onChange={(e) => onChange(e.target.value)} />
      {children}
      <p className="symbol-help" role="status" data-found="">
        {(value.trim() || narrowed) && (found === 0 ? "No tool has these words. Try fewer, or a sign such as ∀." : `${found} ${found === 1 ? "tool" : "tools"}`)}
      </p>
    </div>
  );
}
