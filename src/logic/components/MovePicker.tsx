// The moves on offer at a place: first the few that the shape of what is
// wanted calls for, then, behind a button, all others, grouped by what they
// are for. Each has one plain line on what it does.
import { useState } from "react";
import type { Offer } from "../form";
import { GROUP_TITLE, GROUPS, moveSummary, moveTitle, type Showing } from "../words";
import { moveWorks } from "../tools";
import { Prose } from "../../app/components/Prose";
import { WorksTag } from "../../app/components/WorksTag";

function MoveButton({ id, at, unfit, onPick }: { id: string; at: Showing; unfit?: boolean; onPick: (move: string) => void }) {
  return (
    <button type="button" className="move" data-move={id} data-fits={unfit ? "no" : undefined} onClick={() => onPick(id)}>
      <span className="move-title">{moveTitle(id, at)}</span> <WorksTag on={moveWorks(id)} compact />
      <span className="move-summary">
        <Prose text={moveSummary(id, at)} />
        {unfit && " (Nothing here has the shape it needs.)"}
      </span>
    </button>
  );
}
function Groups({ offers, at, onPick }: { offers: readonly Offer[]; at: Showing; onPick: (move: string) => void }) {
  return GROUPS.map((g) => {
    const mine = offers.filter((o) => o.group === g);
    if (!mine.length) return null;
    return (
      <section className="picker-group" key={g} data-group={g}>
        <h6>{GROUP_TITLE[g]}</h6>
        <ul className="moves">
          {mine.map((o) => (
            <li key={o.id}>
              <MoveButton id={o.id} at={at} onPick={onPick} />
            </li>
          ))}
        </ul>
      </section>
    );
  });
}

export function MovePicker({ offers, first, at, onPick, plain }: { offers: readonly Offer[]; /** What stands at the place: its shape changes what some moves are called. */ at: Showing; /** The moves to show before all others. */ first: readonly string[]; onPick: (move: string) => void; plain?: boolean }) {
  const [all, setAll] = useState(false);
  const title = (
    <h5 className="picker-title" data-picker-title="" tabIndex={-1}>
      What is your next step?
    </h5>
  );
  // In an exam nothing says which moves have the right shape.
  if (plain)
    return (
      <div className="picker">
        {title}
        <Groups offers={offers} at={at} onPick={onPick} />
      </div>
    );
  const rest = offers.filter((o) => !first.includes(o.id));
  const [fit, unfit] = [rest.filter((o) => o.fits), rest.filter((o) => !o.fits)];
  return (
    <div className="picker">
      {title}
      {first.length === 0 && <p className="symbol-help">No move fits here. An earlier step may have given something away.</p>}
      {first.length > 0 && (
        <ul className="moves" data-suggested="">
          {first.map((id) => (
            <li key={id}>
              <MoveButton id={id} at={at} onPick={onPick} />
            </li>
          ))}
        </ul>
      )}
      {rest.length > 0 && (
        <button type="button" className="btn picker-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Hide the other moves" : `Other moves (${rest.length})`}
        </button>
      )}
      {all && (
        <>
          <Groups offers={fit} at={at} onPick={onPick} />
          {unfit.length > 0 && (
            <section className="picker-group" data-group="unfit">
              <h6>These have nothing to work on here</h6>
              <ul className="moves">
                {unfit.map((o) => (
                  <li key={o.id}>
                    <MoveButton id={o.id} at={at} unfit onPick={onPick} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** What can be done with one fact, right under it. */
export function FactMoves({ name, at, offers, note, onPick, plain }: { name: string; /** With the one fact. */ at: Showing; offers: readonly Offer[]; /** What to do before anything else can be done with it. */ note: string; onPick: (move: string) => void; plain?: boolean }) {
  const shown = plain ? offers : offers.filter((o) => o.fits);
  return (
    <div className="fact-moves" role="group" aria-label={`What you can do with ${name}`} data-fact-moves={name}>
      {note && !plain && (
        <p className="symbol-help">
          <Prose text={note} />
        </p>
      )}
      {shown.length === 0 && <p className="symbol-help">No move takes this one apart. It may still be of use inside another move.</p>}
      {shown.length > 0 && (
        <ul className="moves">
          {shown.map((o) => (
            <li key={o.id}>
              <button type="button" className="move" data-move={o.id} onClick={() => onPick(o.id)}>
                <span className="move-title">{moveTitle(o.id, at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
