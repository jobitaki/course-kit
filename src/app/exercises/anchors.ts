// Where on a page a question hangs when it is about one place inside an
// exercise: a line of a derivation, a step of a proof. No React.

type Path = readonly number[];

/**
 * The id a derivation node's "?" and its threads use: `<exerciseId>@s<stage>:<path>`,
 * with `root` for the bottom line. The stage is part of it because each stage
 * of a family is about another term: a question asked at premise 1 of stage 2
 * is not about premise 1 of stage 3. (In an older form the id had no
 * stage: `<exerciseId>@<path>`. Threads saved then are shown at the exercise
 * itself; see `anchorHome`.)
 */
export const nodeBlockId = (exerciseId: string, path: Path, stage?: number): string =>
  `${exerciseId}@${stage === undefined ? "" : `s${stage}:`}${path.length ? path.join(".") : "root"}`;

/** Reads the part of a node id after the "@": the stage, when it has one, and the path. Null for anything else. */
export function parseNodeKey(key: string): { stage?: number; path: number[] } | null {
  const m = /^(?:s(\d{1,2}):)?(root|\d{1,2}(?:\.\d{1,2}){0,39})$/.exec(key);
  if (!m) return null;
  const path = m[2] === "root" ? [] : m[2]!.split(".").map(Number);
  return m[1] === undefined ? { path } : { stage: Number(m[1]), path };
}

/**
 * Where a saved thread is shown and counted. A thread asked at a derivation
 * node before stages were part of the id cannot be tied to a stage any more,
 * so it belongs to the exercise as a whole. Everything else stays where it is.
 */
export function anchorHome(blockId: string): string {
  const at = blockId.indexOf("@");
  if (at < 0) return blockId;
  const key = parseNodeKey(blockId.slice(at + 1));
  return key && key.stage === undefined ? blockId.slice(0, at) : blockId;
}
