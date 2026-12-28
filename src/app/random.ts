// Small seeded randomness, so that an order or a selection is the same every
// time for the same seed (a day's review session, one exam attempt). No React.

/** A number from a string, the same every time (FNV-1a). */
export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A generator of numbers in [0, 1) that depends only on the seed (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy (Fisher-Yates). */
export function shuffled<T>(items: readonly T[], rand: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Puts items in an order where two neighbours come from different groups
 * wherever that is possible. Each turn takes from the group with the most
 * items left that is not the group just used; ties go to a group that also
 * differs in `also` (a second thing to vary, such as the kind of card), then
 * to the seeded order. When one group holds more than half of the items some
 * neighbours must share it: there are then exactly `2 * largest - n - 1` such
 * pairs, the fewest any order can have.
 */
export function interleave<T>(items: readonly T[], groupOf: (item: T) => string, rand: () => number, also?: (item: T) => string): T[] {
  const groups = new Map<string, T[]>();
  for (const item of shuffled(items, rand)) {
    const g = groupOf(item);
    groups.set(g, [...(groups.get(g) ?? []), item]);
  }
  const order = [...groups.keys()];
  const out: T[] = [];
  let last: string | null = null;
  let lastAlso: string | null = null;
  while (out.length < items.length) {
    let best: string | null = null;
    let bestScore = -1;
    for (const g of order) {
      const left = groups.get(g)!;
      if (left.length === 0 || g === last) continue;
      const differs: number = also && lastAlso !== null && also(left[0]!) !== lastAlso ? 1 : 0;
      const score: number = left.length * 2 + differs;
      if (score > bestScore) [best, bestScore] = [g, score];
    }
    // Only the group just used has anything left.
    if (best === null) best = last!;
    const item: T = groups.get(best)!.shift()!;
    out.push(item);
    last = best;
    lastAlso = also ? also(item) : null;
  }
  return out;
}

/**
 * A seeded random order in which no two neighbours share a group, whenever
 * such an order exists: any item may land at any place (`interleave`, which is
 * greedy, always starts with the largest groups). Shuffles are tried until
 * one has no such neighbours; when a group holds more than half of the items,
 * or no try works out, the answer is `interleave`'s, which has the fewest
 * such neighbours any order can have.
 */
export function mixed<T>(items: readonly T[], groupOf: (item: T) => string, rand: () => number, tries = 200): T[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(groupOf(item), (counts.get(groupOf(item)) ?? 0) + 1);
  const largest = Math.max(0, ...counts.values());
  if (2 * largest - items.length - 1 <= 0) {
    for (let i = 0; i < tries; i++) {
      const order = shuffled(items, rand);
      if (adjacentSame(order, groupOf) === 0) return order;
    }
  }
  return interleave(items, groupOf, rand);
}

/** How many neighbours in a list share a group. */
export function adjacentSame<T>(items: readonly T[], groupOf: (item: T) => string): number {
  let n = 0;
  for (let i = 1; i < items.length; i++) if (groupOf(items[i]!) === groupOf(items[i - 1]!)) n += 1;
  return n;
}
