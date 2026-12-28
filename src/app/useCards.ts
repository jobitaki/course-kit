// The review cards: the stored ones, the queue worked out from them and from
// the misses kept in progress, and the things a student can do to a card.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Capabilities } from "../platform/capabilities";
import type { Thread } from "../professor/threads";
import { today as todayNow, type Day } from "./clock";
import { allMisses, type LoadStatus, type UnitProgress } from "./progress";
import { addedAtOf, answerCard, CARD_SPEC, dueCards, dueNow, effectiveCards, readdCard, removeCard, sourceOfThread, threadCardId, type Card, type CardResult, type ThreadsKnown } from "./review";
import { useDocStore } from "./useDocs";
import type { Threads } from "./useThreads";

/** Today's date, kept current: it is looked at again when the page is shown again and once a minute. */
export function useToday(): Day {
  const [day, setDay] = useState<Day>(() => todayNow());
  useEffect(() => {
    const look = () => setDay(todayNow());
    const timer = setInterval(look, 60_000);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    window.addEventListener("hashchange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
      window.removeEventListener("hashchange", look);
    };
  }, []);
  return day;
}

export interface Cards {
  /** Every card there is now (stored, or made from a miss and not yet stored), by id order. */
  all: Card[];
  /** The cards due today, longest overdue first. */
  due: Card[];
  today: Day;
  load: LoadStatus;
  /**
   * Whether the cards are known: the stored cards and the saved progress
   * (which holds the misses cards are made from) have both been read. Until
   * then `all` and `due` are empty, nothing here says "no cards", and no
   * action does anything: a card acted on before the stored ones are known
   * would overwrite what is stored and bring back cards that were removed.
   */
  ready: "yes" | "loading" | "failed";
  /** Whether the saved threads are known, for cards made from them. */
  threads: ThreadsKnown & { state: "yes" | "loading" | "failed" };
  saveFailed: boolean;
  /** Records a review of a card. The card is stored from here on. */
  answer(card: Card, result: CardResult): void;
  /** Makes a card due today. */
  reviewNow(card: Card): void;
  remove(card: Card): void;
  /** True when a saved thread has a card. */
  hasThread(threadId: string): boolean;
  /** Makes a card from a saved thread, or removes the one it has. */
  toggleThread(thread: Thread): void;
  /** Removes the card of a thread that has been deleted, if it had one. */
  threadDeleted(threadId: string): void;
  retry(): void;
}

/** Whether cards can be shown and acted on, from the load of the stored cards and of the saved progress. */
export function cardsReady(capsPending: boolean, cards: LoadStatus, progress: LoadStatus): Cards["ready"] {
  if (cards === "failed" || progress === "failed") return "failed";
  const known = (l: LoadStatus) => l === "loaded" || l === "off";
  return !capsPending && known(cards) && known(progress) ? "yes" : "loading";
}

const NO_CARDS: Card[] = [];

export function useCards(caps: Capabilities, units: Readonly<Record<string, UnitProgress>>, progressLoad: LoadStatus, threads: Threads): Cards {
  const { store, snap } = useDocStore(CARD_SPEC, caps);
  const today = useToday();
  const ready = cardsReady(caps.state.db === "pending" || caps.state.user === "pending", snap.load, progressLoad);
  const misses = useMemo(() => Object.values(units).flatMap((u) => allMisses(u)), [units]);
  const confirmed = (threads.loadState === "loaded" && !threads.cachedOnly) || threads.loadState === "off";
  const threadIds = useMemo(() => new Set(threads.all.map((t) => t.id)), [threads.all]);
  const threadsKnown = useMemo(
    () => ({ ids: threadIds, confirmed, state: confirmed ? ("yes" as const) : threads.loadState === "failed" || threads.loadState === "loaded" ? ("failed" as const) : ("loading" as const) }),
    [threadIds, confirmed, threads.loadState],
  );
  const all = useMemo(() => (ready === "yes" ? effectiveCards(snap.items, misses, threadsKnown) : NO_CARDS), [ready, snap.items, misses, threadsKnown]);
  const due = useMemo(() => dueCards(all, today), [all, today]);
  const readyRef = useRef(ready);
  readyRef.current = ready;

  const actions = useMemo(() => {
    // Nothing is done to a card before the stored cards are known.
    const change = (id: string, f: (cur: Card | undefined, now: number) => Card | undefined) => {
      if (readyRef.current === "yes") store.change(id, f);
    };
    /** A change to a card as the student saw it. Nothing happens when the stored card has been removed since. */
    const act = (card: Card, f: (c: Card, now: number) => Card) =>
      change(card.id, (cur, now) => {
        const from = newer(cur, card);
        return from ? f(from, now) : undefined;
      });
    return {
      // Each change starts from the card as the student saw it, so a card made from a miss is stored whole the first time it is acted on.
      answer: (card: Card, result: CardResult) => act(card, (c, now) => answerCard(c, result, todayNow(), now)),
      reviewNow: (card: Card) => act(card, (c, now) => dueNow(c, todayNow(), now)),
      remove: (card: Card) => act(card, (c, now) => removeCard(c, now)),
      toggleThread: (thread: Thread) =>
        change(threadCardId(thread.id), (cur, now) => {
          if (cur && cur.removedAt === undefined) return removeCard(cur, now);
          return readdCard(threadCardId(thread.id), sourceOfThread(thread), cur, now);
        }),
      threadDeleted: (threadId: string) => change(threadCardId(threadId), (cur, now) => (cur ? removeCard(cur, now) : undefined)),
      retry: () => store.retry(),
    };
  }, [store]);
  const hasThread = (threadId: string) => {
    const id = threadCardId(threadId);
    return ready === "yes" && Object.hasOwn(snap.items, id) && snap.items[id]!.removedAt === undefined;
  };
  return { all, due, today, load: snap.load, ready, threads: threadsKnown, saveFailed: snap.saveFailed, hasThread, ...actions };
}

/**
 * The card a change starts from: the stored one when it has changed since the
 * student's view of it was worked out, else that view. Undefined when the
 * stored card was removed and the view is not of a card started afresh since
 * (a later miss): the removal stands.
 */
export function newer(stored: Card | undefined, seen: Card): Card | undefined {
  if (!stored) return seen;
  if (stored.removedAt !== undefined) return addedAtOf(seen) > stored.removedAt ? seen : undefined;
  return stored.updatedAt > seen.updatedAt ? stored : seen;
}
