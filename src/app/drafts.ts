// Text the student has typed but not sent: questions for the professor,
// answers to retrieval questions that are not revealed yet, and work in
// progress on exercises (as JSON; see components/exercises/useWork.ts). Kept outside React
// state so one snapshot can hand all of it to the next version of the page
// when it is republished while open.
import { useCallback, useSyncExternalStore } from "react";

/** At most this many drafts are kept. When there are more, the ones touched longest ago go first. */
export const MAX_DRAFTS = 400;
/** Typed text longer than this is cut. */
export const MAX_DRAFT_LENGTH = 8000;
/** Work on an exercise is JSON: cutting it would spoil it, so it has a larger limit and is dropped whole beyond it. */
export const MAX_WORK_LENGTH = 40000;

export const isWorkKey = (key: string): boolean => key.startsWith("ex:");

/** One draft as it may be kept, or null when it may not. */
function fit(key: string, text: unknown): string | null {
  if (typeof text !== "string" || !text || key.length > 200) return null;
  if (isWorkKey(key)) return text.length > MAX_WORK_LENGTH ? null : text;
  return text.slice(0, MAX_DRAFT_LENGTH);
}

/** The newest `max` of a set of drafts. Objects keep the order their keys were added in, and `DraftStore` adds a changed key again at the end. */
function newest(all: Record<string, string>, max = MAX_DRAFTS): Record<string, string> {
  const keys = Object.keys(all);
  if (keys.length <= max) return all;
  return Object.fromEntries(keys.slice(keys.length - max).map((k) => [k, all[k]!]));
}

/**
 * Reads a snapshot back. It crossed a page reload, so it is checked like any
 * stored data. When there are too many, the newest are the ones kept.
 */
export function parseDrafts(data: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!data || typeof data !== "object") return out;
  const drafts = (data as Record<string, unknown>).drafts;
  if (!drafts || typeof drafts !== "object" || Array.isArray(drafts)) return out;
  for (const [key, text] of Object.entries(drafts)) {
    const kept = fit(key, text);
    if (kept !== null) out[key] = kept;
  }
  return newest(out);
}

export class DraftStore {
  private drafts: Record<string, string> = {};
  private listeners = new Set<() => void>();
  private watchers = new Set<(key: string, text: string) => void>();

  get(key: string): string {
    return this.drafts[key] ?? "";
  }
  /** Sets a draft the student has just changed. The newest draft is never the one that is dropped for want of room. */
  set(key: string, text: string): void {
    if (this.get(key) === text) return;
    // Taken out and put back, so that the order of the keys is the order of last change.
    const { [key]: _old, ...rest } = this.drafts;
    this.drafts = text ? newest({ ...rest, [key]: text }) : rest;
    this.listeners.forEach((f) => f());
    this.watchers.forEach((f) => f(key, text));
  }
  /**
   * Fills in restored text without overwriting anything typed since the page
   * opened. Restored drafts count as older than the ones made on this page,
   * and are not reported to `watch`: restoring is not the student's doing.
   */
  restore(data: unknown): void {
    this.drafts = newest({ ...parseDrafts(data), ...this.drafts });
    this.listeners.forEach((f) => f());
  }
  /** Takes over a text that another tab or device has written since. Like `restore` it is not the student's doing on this page, and is not reported to `watch`. */
  adopt(key: string, text: string): void {
    if (this.get(key) === text) return;
    const { [key]: _old, ...rest } = this.drafts;
    this.drafts = text ? newest({ ...rest, [key]: text }) : rest;
    this.listeners.forEach((f) => f());
  }
  snapshot(): { drafts: Record<string, string> } {
    return { drafts: this.drafts };
  }
  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  /** Told of every change the student makes: the key and its new text ("" when it was cleared). */
  watch = (f: (key: string, text: string) => void): (() => void) => {
    this.watchers.add(f);
    return () => this.watchers.delete(f);
  };
}

export const drafts = new DraftStore();

/**
 * Other things that cross a republish with the drafts, each under a name:
 * the answers of an exam in progress (they reach storage only after a pause,
 * so the last seconds of typing would be lost), where a review session
 * stands, and what is in the office-hours search box. A part of the page
 * `provide`s what it would hand on and how it takes it back; what arrives
 * before its part exists is held until that part asks.
 */
export class HotExtras {
  private parts = new Map<string, { get: () => unknown; put: (data: unknown) => void }>();
  private held = new Map<string, unknown>();

  provide(name: string, get: () => unknown, put: (data: unknown) => void): () => void {
    const part = { get, put };
    this.parts.set(name, part);
    if (this.held.has(name)) {
      const data = this.held.get(name);
      this.held.delete(name);
      safely(() => put(data));
    }
    return () => {
      if (this.parts.get(name) === part) this.parts.delete(name);
    };
  }
  snapshot(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    // What was restored and never asked for is handed on again, so two republishes in a row lose nothing.
    for (const [name, data] of this.held) out[name] = data;
    for (const [name, part] of this.parts) {
      const data = safely(part.get);
      if (data !== undefined && data !== null) out[name] = data;
    }
    return out;
  }
  /** Takes what the last version left. It crossed a reload: every part checks its own data. */
  restore(data: unknown): void {
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    for (const [name, value] of Object.entries(data as Record<string, unknown>).slice(0, 20)) {
      const part = this.parts.get(name);
      if (part) safely(() => part.put(value));
      else this.held.set(name, value);
    }
  }
}

function safely<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined; // a convenience: never worth breaking the page for
  }
}

export const hotExtras = new HotExtras();

/** Registers the snapshot with the host and restores what the last version left. Call once. */
export function connectDraftsToHost(store: DraftStore = drafts, extras: HotExtras = hotExtras): void {
  const hot = window.claude?.hot;
  if (!hot) return;
  const restore = (data: unknown) => {
    store.restore(data);
    extras.restore(data && typeof data === "object" ? (data as Record<string, unknown>).extra : undefined);
  };
  try {
    hot.snapshot(() => ({ ...store.snapshot(), extra: extras.snapshot() }));
    if (hot.ready) hot.ready(restore);
    else restore(hot.data);
  } catch {
    /* drafts are a convenience */
  }
}

export const draftKeys = {
  /** One draft per place a bubble can open, so a question started at one part does not show up at another. */
  bubble: (sectionId: string, blockId: string) => `ask:${sectionId}/${blockId}`,
  lesson: (sectionId: string) => `ask:${sectionId}`,
  answer: (sectionId: string, questionId: string) => `answer:${sectionId}/${questionId}`,
  /** The office-hours search box. Not work: it crosses a republish with the drafts and is not written to storage. */
  officeSearch: "ui:office-search",
  /** Work in progress on an exercise; a derivation family keeps one per stage. */
  work: (sectionId: string, exerciseId: string, stage?: number) => `ex:${sectionId}/${exerciseId}${stage === undefined ? "" : `/${stage}`}`,
};

export function useDraft(key: string): [string, (text: string) => void] {
  const text = useSyncExternalStore(drafts.subscribe, () => drafts.get(key), () => drafts.get(key));
  const set = useCallback((next: string) => drafts.set(key, next), [key]);
  return [text, set];
}

/** Clears a draft once it has been used, unless the student has typed something else since. */
export function clearDraftIfUnchanged(key: string, sent: string): void {
  if (drafts.get(key).trim() === sent.trim()) drafts.set(key, "");
}
