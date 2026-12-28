// The same exercise worked on in two tabs, or on two devices, in different
// ways: the page keeps what is on it and offers the other version.
import { useSyncExternalStore } from "react";
import { drafts, type DraftStore } from "../../drafts";
import { otherKey } from "../../workDrafts";

const END = otherKey("");

/** An other version that is kept: the key it is under, the key of the work it is a version of, and that work's key before it moved. */
export interface OtherVersion {
  other: string;
  key: string;
  old: string | null;
}
/**
 * The other versions there are of a piece of work. One that was saved before the work moved to this lesson is still under the old
 * lesson, where nothing on the page would show it: it is a version of the work as it is called now.
 */
export function otherVersions(all: Iterable<string>, base: string, before?: string): OtherVersion[] {
  const of = (b: string, k: string) => k === b + END || (k.startsWith(`${b}/`) && k.endsWith(END));
  return [...all]
    .sort()
    .flatMap((k): OtherVersion[] => (of(base, k) ? [{ other: k, key: k.slice(0, -END.length), old: null }] : before !== undefined && of(before, k) ? [{ other: k, key: base + k.slice(before.length, -END.length), old: k.slice(0, -END.length) }] : []));
}
/** Puts the other version on the page and keeps the one that was there in its place. */
export function swapVersions(store: Pick<DraftStore, "get" | "set">, { other, key, old }: OtherVersion): void {
  const [mine, theirs] = [store.get(key) || (old ? store.get(old) : ""), store.get(other)];
  store.set(other, mine);
  store.set(key, theirs);
  if (old) store.set(old, "");
}

/**
 * `base` is the key of a piece of work; the stages of a family have the stage's number after it. `before` is the key it had in the
 * lesson it was in before.
 */
export function OtherVersions({ base, before, announce }: { base: string; before?: string; announce?: (text: string) => void }) {
  const found = useSyncExternalStore(drafts.subscribe, () =>
    otherVersions(Object.keys(drafts.snapshot().drafts), base, before)
      .map((v) => v.other)
      .join("\n"),
  );
  if (!found) return null;
  return otherVersions(found.split("\n"), base, before).map((v) => {
    const { other, key } = v;
    const stage = key === base ? null : Number(key.slice(base.length + 1));
    return (
      <div className="notice other-version" key={other} data-other-version="">
        <p>
          {stage === null || Number.isNaN(stage) ? "This" : `Stage ${stage + 1} of this exercise`} was also worked on in another tab or on another device, in a different way. You see the version
          from this page. The other one is kept.
        </p>
        <div className="exercise-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              swapVersions(drafts, v);
              announce?.("Now you see the other version.");
            }}
          >
            Show the other version
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              drafts.set(other, "");
              announce?.("The other version is gone.");
            }}
          >
            Keep this one
          </button>
        </div>
      </div>
    );
  });
}
