// The office-hours conversation that is still open: the questions asked since
// the last "File it", shown right under the question box and not yet in the
// log. Each of them is saved the moment it is answered, like every other
// question; this says only where they are shown. The ids are kept for this
// tab, so that a reload finds the conversation where it was. No React.
import { browserKey } from "../course/current";
import { isDocId } from "./docStore";
import type { Thread } from "../professor/threads";

export const conversationKey = () => browserKey("office-open");
const MOST = 50;
type Box = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const tabBox = (): Box | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null; // Not allowed in this view: after a reload the questions are in the log.
  }
};

export class Conversation {
  private ids: readonly string[];
  private listeners = new Set<() => void>();
  constructor(private box: Box | null = tabBox()) {
    this.ids = read(box);
  }
  snapshot = (): readonly string[] => this.ids;
  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  add(id: string): void {
    if (!this.ids.includes(id)) this.put([...this.ids, id].slice(-MOST));
  }
  /** Files it: from now on its questions are in the log. */
  clear(): void {
    if (this.ids.length) this.put([]);
  }
  private put(ids: readonly string[]): void {
    this.ids = ids;
    try {
      if (ids.length) this.box?.setItem(conversationKey(), JSON.stringify(ids));
      else this.box?.removeItem(conversationKey());
    } catch {
      // It then lasts until the page is loaded again.
    }
    this.listeners.forEach((f) => f());
  }
}

function read(box: Box | null): readonly string[] {
  try {
    const ids: unknown = JSON.parse(box?.getItem(conversationKey()) ?? "null");
    return Array.isArray(ids) ? ids.filter(isDocId).slice(-MOST) : [];
  } catch {
    return [];
  }
}

/** The saved questions as the page shows them: those of the open conversation, the newest first, and those for the log. */
export function splitOpen(all: readonly Thread[], open: readonly string[]): { open: Thread[]; log: Thread[] } {
  const ids = new Set(open);
  return { open: all.filter((t) => ids.has(t.id)).sort((a, b) => b.createdAt - a.createdAt), log: all.filter((t) => !ids.has(t.id)) };
}
