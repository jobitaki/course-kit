// Type-directed random generation, driven by a list of numbers that fast-check
// supplies and shrinks. A generator asks `pick(n)` for a choice below n; when
// the numbers run out every choice is 0, which generators reserve for "stop
// here with the smallest term", so generation always ends and shrinking a
// failing case moves towards small terms.
import * as fc from "fast-check";

export class Choices {
  private i = 0;
  constructor(private nums: readonly number[]) {}
  pick(n: number): number {
    return (this.nums[this.i++] ?? 0) % n;
  }
  of<T>(options: readonly T[]): T {
    return options[this.pick(options.length)]!;
  }
}

export const choicesArb: fc.Arbitrary<number[]> = fc.array(fc.nat(999), { maxLength: 150 });

export const prop = <T,>(arb: fc.Arbitrary<T>, f: (x: T) => unknown, numRuns = 500) =>
  fc.assert(fc.property(arb, (x) => void f(x)), { numRuns });
