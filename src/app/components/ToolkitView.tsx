import { useState } from "react";
import { flushSync } from "react-dom";
import { byUnit, canWorkOn, currentToolUnit, filterTools, claimTable, toolkit, toolTable, toolWorks, WORKS_WORDS, type ToolkitEntry } from "../../course/toolkit";
import type { Works } from "../../course/types";
import { useCourse } from "../../course/current";
import { findSection } from "../../course/lookup";
import { arriveAtBlock } from "../arrive";
import { placeLeft } from "../leaving";
import { homeHref, lessonHref, parseHash, toolkitHref } from "../routing";
import { Prose } from "./Prose";
import { ToolFilter, ToolRow } from "./ToolRows";
import { WorksTag } from "./WorksTag";

/** The page's address names the view, so a jump inside the page is a button and not a link. */
function jumpTo(id: string) {
  const el = [...document.querySelectorAll<HTMLElement>("[data-entry]")].find((x) => x.dataset.entry === id);
  const card = el?.querySelector("details");
  if (card) card.open = true;
  el?.scrollIntoView({ block: "start" });
  el?.focus({ preventScroll: true });
}
function Cell({ entries, onJump }: { entries: readonly ToolkitEntry[]; onJump: (id: string) => void }) {
  return (
    <td>
      {entries.map((e) => (
        <button key={e.tool.id} type="button" className={`tool-jump${e.unlocked ? "" : " tool-jump-locked"}`} data-jump={e.tool.id} onClick={() => onJump(e.tool.id)}>
          <span>
            <Prose text={e.tool.name} />
          </span>
          <WorksTag on={toolWorks(e.tool)} compact />
          {!e.unlocked && <span className="tool-not-yet">not open yet</span>}
        </button>
      ))}
      {entries.length === 0 && <span aria-label="no tool yet">–</span>}
    </td>
  );
}

function Entry({ entry }: { entry: ToolkitEntry }) {
  const { tool, unit, section, unlocked, blockId } = entry;
  if (!unlocked)
    return (
      <li className="tool-locked" data-locked={tool.id} data-entry={tool.id} tabIndex={-1}>
        <div className="tool-line">
          <h4 className="tool-name">
            <Prose text={tool.name} />
          </h4>
          <WorksTag on={toolWorks(tool)} />
        </div>
        <p className="tool-from">
          <span>Opens with the lesson</span>{" "}
          <a href={lessonHref(section.slug)}>
            Unit {unit.number}: {section.title}
          </a>
        </p>
      </li>
    );
  return (
    <li data-entry={tool.id} tabIndex={-1}>
      <ToolRow tool={tool}>
        <p className="tool-from">
          <span>From the lesson</span>{" "}
          <a href={lessonHref(section.slug)} onClick={() => arriveAtBlock(section.id, blockId)}>
            Unit {unit.number}: {section.title}
          </a>
        </p>
      </ToolRow>
    </li>
  );
}

/**
 * Every technique of the course on one page, to look things up while working
 * on an exercise: a table by shape, and then every tool under the unit
 * that teaches it, with a filter. The units are folded, except the one the
 * student is in. What is open follows from the lessons opened; nothing of
 * its own is stored.
 */
export function ToolkitView({ isOpen: isUnlocked }: { isOpen: (unitId: string, sectionId: string, blockId: string) => boolean }) {
  const { units, toolkit: words } = useCourse();
  const { groups, unlocked, total } = toolkit(units, isUnlocked);
  const [typed, setTyped] = useState("");
  const all = groups.flatMap((g) => g.entries);
  const table = toolTable(all);
  const claims = claimTable(words?.claims?.rows ?? [], all);
  const [on, setOn] = useState<Works | null>(null);
  const found = filterTools(all, typed).filter((e) => !on || canWorkOn(e.tool, on));
  const left = placeLeft();
  // Coming back to the Toolkit itself, there is nowhere else to go back to.
  const back = left === toolkitHref ? null : left;
  const from = back ? parseHash(back) : null;
  const current = currentToolUnit(groups, from?.view === "lesson" ? (findSection(from.sectionId)?.unit.id ?? null) : null);
  // What the student folded or unfolded. While the filter is in use every unit that is left is open, whatever was done before.
  const [folds, setFolds] = useState<Readonly<Record<string, boolean>>>({});
  const filtering = typed.trim() !== "" || on !== null;
  const isOpen = (unit: string) => filtering || (folds[unit] ?? unit === current);
  const jump = (id: string) => {
    // The filter may hide the card that the table leads to, and so may a folded unit.
    const unit = all.find((e) => e.tool.id === id)?.unit.id;
    flushSync(() => {
      setTyped("");
      setOn(null);
      if (unit) setFolds((f) => ({ ...f, [unit]: true }));
    });
    jumpTo(id);
  };
  return (
    <div className="map toolkit">
      <header className="map-head">
        <p className="section-tag">{words?.tag}</p>
        <h1 tabIndex={-1}>Toolkit</h1>
        <p className="lede">
          {words?.lede}
        </p>
        <p className="practice-sum" data-toolkit-count="">
          <strong>
            {unlocked} of {total} {total === 1 ? "tool" : "tools"} open
          </strong>
        </p>
        {back && (
          <p>
            <a className="btn" href={back} data-back="">
              Back to where you were
            </a>
          </p>
        )}
      </header>
      {claims.length > 0 && (
        <section className="unit" aria-labelledby="tools-claims">
          <h2 id="tools-claims">{words?.claims?.title}</h2>
          <table className="tool-table claim-table">
            <thead>
              <tr>
                <th scope="col">You want to say</th>
                <th scope="col">Tools to try, in this order</th>
              </tr>
            </thead>
            <tbody>
              {claims.map((r) => (
                <tr key={r.claim.id} data-claim={r.claim.id}>
                  <th scope="row">
                    <Prose text={r.claim.says} />
                  </th>
                  <Cell entries={r.tools} onJump={jump} />
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {table.length > 0 && (
        <section className="unit" aria-labelledby="tools-table">
          <h2 id="tools-table">Which tool for which shape</h2>
          <table className="tool-table">
            <thead>
              <tr>
                <th scope="col">Shape</th>
                <th scope="col">You want it</th>
                <th scope="col">You know it</th>
              </tr>
            </thead>
            <tbody>
              {table.map((r) => (
                <tr key={r.shape}>
                  <th scope="row">
                    {r.name} <code>{r.sign}</code>
                  </th>
                  <Cell entries={r.want} onJump={jump} />
                  <Cell entries={r.know} onJump={jump} />
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <section className="unit" aria-labelledby="tools-all">
        <h2 id="tools-all">Every tool</h2>
        <p className="symbol-help">Tap a unit to see its tools, and a tool to open its card.</p>
        <ToolFilter value={typed} onChange={setTyped} found={found.length} narrowed={on !== null}>
          <div className="works-filter" role="group" aria-labelledby="works-filter">
            <p className="field-label" id="works-filter">
              Show the tools you can use
            </p>
            {(["want", "know", "either"] as const).map((x) => (
              <button key={x} type="button" className="btn btn-small" aria-pressed={on === x} data-works-filter={x} onClick={() => setOn(on === x ? null : x)}>
                {WORKS_WORDS[x]}
              </button>
            ))}
            <p className="symbol-help">A tool for either is under all three. One without a tag is a way of working, or brings in something new.</p>
          </div>
        </ToolFilter>
        {byUnit(found).map((g) => (
          <section key={g.unit.id} className="tool-unit" data-unit={g.unit.id} aria-labelledby={`tools-${g.unit.id}`}>
            <h3 id={`tools-${g.unit.id}`}>
              <button type="button" className="tool-unit-fold" aria-expanded={isOpen(g.unit.id)} disabled={filtering} onClick={() => setFolds((f) => ({ ...f, [g.unit.id]: !isOpen(g.unit.id) }))}>
                <span>
                  Unit {g.unit.number}: {g.unit.title}
                </span>
                <span className="tool-unit-count">
                  {g.entries.filter((e) => e.unlocked).length} of {g.entries.length} open
                </span>
              </button>
            </h3>
            <ul className="tool-list" hidden={!isOpen(g.unit.id)}>
              {g.entries.map((e) => (
                <Entry key={e.tool.id} entry={e} />
              ))}
            </ul>
          </section>
        ))}
      </section>
      <nav className="pager" aria-label="Other pages">
        <a className="pager-link" href={homeHref}>
          <span className="pager-dir">Back to</span>
          <span className="pager-title">Course map</span>
        </a>
      </nav>
    </div>
  );
}
