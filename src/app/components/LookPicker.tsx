import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { LOOKS, type Look } from "../look";

/** What a theme looks like, in little: its own background, ink and accent (the tokens of `data-look` hold for this element alone). */
function Swatch({ look }: { look: Look }) {
  return (
    <span className="swatch" aria-hidden="true">
      {(look === "auto" ? (["paper", "night"] as const) : [look]).map((l) => (
        <span key={l} className="swatch-part" data-look={l} />
      ))}
    </span>
  );
}

/**
 * The button for the color theme and its list. The list stays open while
 * themes are tried; a tap elsewhere, Escape or the button closes it.
 */
export function LookPicker({ look, choose }: { look: Look; choose: (look: Look) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus({ preventScroll: true });
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") {
      // Only the list: a question box that is open on the page stays.
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      setOpen(false);
      button.current?.focus();
      return;
    }
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? (at < 0 ? -1 : at - 1) : e.key === "Home" ? 0 : e.key === "End" ? -1 : null;
    if (to === null) return;
    e.preventDefault();
    all.at(to % all.length)?.focus();
  };

  const name = LOOKS.find((l) => l.id === look)!.name;
  return (
    <div className="look" ref={box} onKeyDown={onKeyDown}>
      <button ref={button} type="button" className="look-button" aria-haspopup="menu" aria-expanded={open} aria-label={`Color theme: ${name}`} title="Color theme" onClick={() => setOpen(!open)}>
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="7.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10 2.25a7.75 7.75 0 0 1 0 15.5z" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="look-list" role="menu" aria-label="Color theme">
          {LOOKS.map((l) => (
            <button key={l.id} type="button" role="menuitemradio" aria-checked={l.id === look} tabIndex={l.id === look ? 0 : -1} className="look-item" data-choose={l.id} onClick={() => choose(l.id)}>
              <Swatch look={l.id} />
              <span>
                <span className="look-name">{l.name}</span> <span className="look-about">{l.about}</span>
              </span>
              {l.id === look && (
                <span className="look-tick" aria-hidden="true">
                  ✓
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
