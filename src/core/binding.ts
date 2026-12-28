// Variables and the constructs that bind them, written once for every
// calculus: free variables, capture-avoiding substitution, and equality up to
// renaming of bound variables.
//
// A calculus describes its terms through `Syntax<T>`. Each construct lists its
// immediate subterms as parts; a part may bind one variable, whose scope is
// that part. `λx. t` has one part, `t`, binding x. A construct added later
// (`let x = t1 in t2`: two parts, the second binding x) needs no new code here.

export interface Part<T> {
  term: T;
  /** The variable this construct binds in `term`, if any. */
  binds?: string;
}

export interface Syntax<T> {
  /** The name of `t` if it is a variable, else null. */
  name(t: T): string | null;
  variable(name: string): T;
  /** Immediate subterms, left to right. Empty for a variable or constant. */
  parts(t: T): Part<T>[];
  /** The construct `t` with its parts replaced (same number, same order). */
  build(t: T, parts: Part<T>[]): T;
  /**
   * Whether two non-variable terms are the same construct with the same
   * non-term data (a type annotation, say). Names of bound variables and the
   * parts themselves are not compared.
   */
  same(a: T, b: T): boolean;
}

function fresh(base: string, avoid: Set<string>): string {
  let name = base;
  while (avoid.has(name)) name += "'";
  return name;
}

export function binding<T>(s: Syntax<T>) {
  function freeVars(t: T, bound: string[] = [], out = new Set<string>()): Set<string> {
    const x = s.name(t);
    if (x !== null) {
      if (!bound.includes(x)) out.add(x);
    } else {
      for (const p of s.parts(t)) freeVars(p.term, p.binds === undefined ? bound : [...bound, p.binds], out);
    }
    return out;
  }

  /**
   * Capture-avoiding substitution [x ↦ r]t (§5.3). A binder that would capture
   * a free variable of r is renamed first by adding primes.
   */
  function subst(x: string, r: T, t: T): T {
    const fvR = freeVars(r);
    const go = (t: T): T => {
      const name = s.name(t);
      if (name !== null) return name === x ? r : t;
      const parts = s.parts(t);
      if (parts.length === 0) return t;
      let changed = false;
      const next = parts.map((p): Part<T> => {
        if (p.binds === undefined) {
          changed = true;
          return { term: go(p.term) };
        }
        // x is rebound here, or does not occur: nothing to do in this part.
        if (p.binds === x) return p;
        const fvBody = freeVars(p.term);
        if (!fvBody.has(x)) return p;
        changed = true;
        if (!fvR.has(p.binds)) return { term: go(p.term), binds: p.binds };
        const renamed = fresh(p.binds, new Set([...fvR, ...fvBody, x]));
        return { term: go(subst(p.binds, s.variable(renamed), p.term)), binds: renamed };
      });
      return changed ? s.build(t, next) : t;
    };
    return go(t);
  }

  /** Equality up to renaming of bound variables (§5.3: terms are identified up to this). */
  function alphaEq(a: T, b: T, ea: string[] = [], eb: string[] = []): boolean {
    const na = s.name(a);
    const nb = s.name(b);
    if (na !== null || nb !== null) {
      if (na === null || nb === null) return false;
      const ia = ea.lastIndexOf(na);
      const ib = eb.lastIndexOf(nb);
      return ia === -1 && ib === -1 ? na === nb : ia === ib;
    }
    if (!s.same(a, b)) return false;
    const pa = s.parts(a);
    const pb = s.parts(b);
    return (
      pa.length === pb.length &&
      pa.every((p, i) => {
        const o = pb[i]!;
        if ((p.binds === undefined) !== (o.binds === undefined)) return false;
        return p.binds === undefined ? alphaEq(p.term, o.term, ea, eb) : alphaEq(p.term, o.term, [...ea, p.binds], [...eb, o.binds!]);
      })
    );
  }

  /** Exact structural equality: bound names must match too. */
  function termEq(a: T, b: T): boolean {
    const na = s.name(a);
    const nb = s.name(b);
    if (na !== null || nb !== null) return na === nb;
    if (!s.same(a, b)) return false;
    const pa = s.parts(a);
    const pb = s.parts(b);
    return pa.length === pb.length && pa.every((p, i) => p.binds === pb[i]!.binds && termEq(p.term, pb[i]!.term));
  }

  /** Number of constructors. Written as a loop so that no term is too deep for it. */
  function size(t: T): number {
    let n = 0;
    const todo = [t];
    while (todo.length) {
      n++;
      for (const p of s.parts(todo.pop()!)) todo.push(p.term);
    }
    return n;
  }

  /** How many constructs are nested inside one another at the deepest point (a loop, like `size`). */
  function depth(t: T): number {
    let max = 0;
    const todo: [T, number][] = [[t, 1]];
    while (todo.length) {
      const [x, d] = todo.pop()!;
      if (d > max) max = d;
      for (const p of s.parts(x)) todo.push([p.term, d + 1]);
    }
    return max;
  }

  return { freeVars, subst, alphaEq, termEq, size, depth };
}
