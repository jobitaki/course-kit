// Confirms a lesson's claim about a term against the core. Used by the content
// tests so that no lesson can say something the calculi do not do.
import * as arith from "../core/arith";
import * as lambda from "../core/lambda";
import * as simple from "../core/simple";
import type { Feature } from "../core/simple/features";
import * as tyarith from "../core/tyarith";
import type { Classification, Deriv } from "../core/derivation";
import type { Validator } from "../../testing";
import type { Calculus, Check } from "./types";

/** One calculus seen through the few operations the checks need. */
interface Lang<T> {
  parse(src: string): { ok: true; value: T } | { ok: false; message: string };
  print(t: T): string;
  same(a: T, b: T): boolean;
  step(t: T): Deriv<{ from: T; to: T; storeTo?: unknown }> | null;
  classify(t: T): Classification;
  evaluate(t: T, fuel: number): { steps: unknown[]; final: T; outcome: string; store?: unknown };
  /** Typed languages only. */
  typed?: Typed<T>;
  /** Languages with a store only: null when the store `got` is the one written as `want`, otherwise `got` as text. */
  storeDiffers?(got: unknown, want: string): string | null;
}

/** What a typing derivation looks like to a check: its rule and the derivations above it. */
interface RuleTree {
  rule: string;
  premises: RuleTree[];
}

/** The typing side of a typed language. Types are compared and shown as text the core has parsed and printed. */
interface Typed<T> {
  /** The type as the core prints it, or why the text is not a type. */
  readType(src: string): { ok: true; value: string } | { ok: false; message: string };
  typeOf(t: T, ctx: string | undefined): { ok: true; type: string; deriv: RuleTree } | { ok: false; rule: string; at: string; message: string };
}

const tyarithLang: Lang<arith.Term> = {
  parse: arith.parse,
  print: arith.print,
  same: arith.termEq,
  step: (t) => tyarith.step(t),
  classify: (t) => tyarith.classify(t),
  evaluate: (t, fuel) => tyarith.evaluate(t, fuel),
  typed: {
    readType(src) {
      const r = tyarith.parseType(src);
      return r.ok ? { ok: true, value: tyarith.printType(r.value) } : r;
    },
    typeOf(t, ctx) {
      if (ctx !== undefined && ctx.trim() !== "") return { ok: false, rule: "", at: "", message: "typed arithmetic has no contexts" };
      const r = tyarith.typeOf(t);
      return r.ok ? { ok: true, type: tyarith.printType(r.type), deriv: r.deriv } : { ok: false, rule: r.rule, at: arith.print(r.term), message: r.message };
    },
  },
};

/**
 * `simple` with a feature set. A claim is about a program as written, so
 * locations are not read and the store starts empty, unless the claim gives a
 * store or a store typing (`at`): then it is about a running program.
 */
function simpleLang(features: readonly Feature[] | undefined, at: { store?: string; sigma?: string } = {}): Lang<simple.Term> {
  const opts = { features };
  const running = at.store !== undefined || at.sigma !== undefined;
  const readStore = (src: string): simple.Store => {
    const r = simple.parseStore(src, opts);
    if (!r.ok) throw new Wrong(`the store \`${src}\` does not parse: ${r.message}`);
    return r.value;
  };
  const store = () => (at.store !== undefined ? readStore(at.store) : undefined);
  return {
    parse: (src) => simple.parse(src, running ? { ...opts, locations: true } : opts),
    print: (t) => simple.print(t),
    same: simple.alphaEq,
    step: (t) => simple.step(t, { store: store() }),
    classify: (t) => simple.classify(t, { store: store() }),
    evaluate: (t, fuel) => simple.evaluate(t, fuel, undefined, { store: store() }),
    storeDiffers(got, want) {
      const g = (got ?? []) as simple.Store;
      return simple.storeEq(g, readStore(want)) ? null : simple.printStore(g);
    },
    typed: {
      readType(src) {
        const r = simple.parseType(src, opts);
        return r.ok ? { ok: true, value: simple.printType(r.value) } : r;
      },
      typeOf(t, ctx) {
        const c = simple.parseContext(ctx ?? "", opts);
        if (!c.ok) return { ok: false, rule: "", at: "", message: `the context \`${ctx}\` does not parse: ${c.message}` };
        const sigma = at.sigma !== undefined ? simple.parseStoreTyping(at.sigma, opts) : null;
        if (sigma && !sigma.ok) return { ok: false, rule: "", at: "", message: `the store typing \`${at.sigma}\` does not parse: ${sigma.message}` };
        const r = simple.typeOf(c.value, t, sigma ? { storeTyping: sigma.value } : {});
        return r.ok ? { ok: true, type: simple.printType(r.type), deriv: r.deriv } : { ok: false, rule: r.rule, at: simple.print(r.term), message: r.message };
      },
    },
  };
}

/** Every rule of a derivation, bottom first, premises left to right. */
function rulesOf(d: RuleTree): string[] {
  return [d.rule, ...d.premises.flatMap(rulesOf)];
}

const LANGS: { arith: Lang<arith.Term>; lambda: Lang<lambda.Term> } = {
  arith: { parse: arith.parse, print: arith.print, same: arith.termEq, step: arith.step, classify: arith.classify, evaluate: arith.evaluate },
  lambda: { parse: lambda.parse, print: lambda.print, same: lambda.alphaEq, step: lambda.step, classify: lambda.classify, evaluate: lambda.evaluate },
};

class Wrong extends Error {}

function checkIn<T>(lang: Lang<T>, c: Exclude<Check, { kind: "free" | "subst" | "store-typed" }>): void {
  const typed = (): Typed<T> => {
    if (!lang.typed) throw new Wrong(`${c.calculus} has no types`);
    return lang.typed;
  };
  const read = (src: string): T => {
    const r = lang.parse(src);
    if (!r.ok) throw new Wrong(`\`${src}\` does not parse: ${r.message}`);
    return r.value;
  };
  switch (c.kind) {
    case "term":
      read(c.term);
      return;
    case "step": {
      const d = lang.step(read(c.term));
      if (!d) throw new Wrong(`\`${c.term}\` takes no step`);
      if (!lang.same(d.conclusion.to, read(c.to))) throw new Wrong(`\`${c.term}\` steps to \`${lang.print(d.conclusion.to)}\`, not \`${c.to}\``);
      if (d.rule !== c.rule) throw new Wrong(`\`${c.term}\` steps by ${d.rule}, not ${c.rule}`);
      if (c.chain) {
        const chain: string[] = [];
        for (let n: typeof d | undefined = d; n; n = n.premises[0]) chain.push(n.rule);
        if (chain.join(" ") !== c.chain.join(" ")) throw new Wrong(`the derivation for \`${c.term}\` uses ${chain.join(", ")}, not ${c.chain.join(", ")}`);
      }
      if (c.storeTo !== undefined) {
        const got = lang.storeDiffers ? lang.storeDiffers(d.conclusion.storeTo, c.storeTo) : "no store";
        if (got !== null) throw new Wrong(`after the step of \`${c.term}\` the store is \`${got}\`, not \`${c.storeTo}\``);
      }
      return;
    }
    case "eval": {
      const e = lang.evaluate(read(c.term), 200);
      if (e.outcome !== c.outcome) throw new Wrong(`running \`${c.term}\` ends as ${e.outcome}, not ${c.outcome}`);
      if (!lang.same(e.final, read(c.result))) throw new Wrong(`running \`${c.term}\` ends at \`${lang.print(e.final)}\`, not \`${c.result}\``);
      if (c.steps !== undefined && e.steps.length !== c.steps) throw new Wrong(`running \`${c.term}\` takes ${e.steps.length} steps, not ${c.steps}`);
      if (c.storeResult !== undefined) {
        const got = lang.storeDiffers ? lang.storeDiffers(e.store, c.storeResult) : "no store";
        if (got !== null) throw new Wrong(`running \`${c.term}\` ends with the store \`${got}\`, not \`${c.storeResult}\``);
      }
      return;
    }
    case "classify": {
      const got = lang.classify(read(c.term));
      if (got !== c.is) throw new Wrong(`\`${c.term}\` is "${got}", not "${c.is}"`);
      return;
    }
    case "same":
    case "differs": {
      const same = lang.same(read(c.a), read(c.b));
      if (same !== (c.kind === "same")) throw new Wrong(`\`${c.a}\` and \`${c.b}\` are ${same ? "the same term" : "different terms"}`);
      return;
    }
    case "type": {
      const want = typed().readType(c.type);
      if (!want.ok) throw new Wrong(`\`${c.type}\` does not read as a type: ${want.message}`);
      const got = typed().typeOf(read(c.term), c.ctx);
      if (!got.ok) throw new Wrong(`\`${c.term}\` has no type: ${got.message}`);
      if (got.type !== want.value) throw new Wrong(`\`${c.term}\` has type \`${got.type}\`, not \`${c.type}\``);
      if (c.rule !== undefined && got.deriv.rule !== c.rule) throw new Wrong(`\`${c.term}\` is typed by ${got.deriv.rule}, not ${c.rule}`);
      if (c.rules && rulesOf(got.deriv).join(" ") !== c.rules.join(" ")) throw new Wrong(`the typing derivation of \`${c.term}\` uses ${rulesOf(got.deriv).join(", ")}, not ${c.rules.join(", ")}`);
      return;
    }
    case "untypable": {
      const got = typed().typeOf(read(c.term), c.ctx);
      if (got.ok) throw new Wrong(`\`${c.term}\` has the type \`${got.type}\``);
      if (c.rule !== undefined && got.rule !== c.rule) throw new Wrong(`typing \`${c.term}\` fails at ${got.rule || "no rule"}, not ${c.rule}`);
      if (c.at !== undefined && got.at !== lang.print(read(c.at))) throw new Wrong(`typing \`${c.term}\` fails at \`${got.at}\`, not \`${c.at}\``);
      return;
    }
    case "types": {
      const [a, b] = [typed().readType(c.a), typed().readType(c.b)];
      if (!a.ok || !b.ok) throw new Wrong(`\`${a.ok ? c.b : c.a}\` does not read as a type`);
      if ((a.value === b.value) !== c.same) throw new Wrong(`\`${c.a}\` and \`${c.b}\` are ${a.value === b.value ? "the same type" : "different types"}`);
      return;
    }
  }
}

/** Whether a store fits a store typing, and whether a store typing can be read off the store alone. */
function storeTyped(c: Extract<Check, { kind: "store-typed" }>): string | null {
  const opts = { features: c.features };
  const [store, sigma] = [simple.parseStore(c.store, opts), simple.parseStoreTyping(c.sigma, opts)];
  if (!store.ok) return `the store \`${c.store}\` does not parse: ${store.message}`;
  if (!sigma.ok) return `the store typing \`${c.sigma}\` does not parse: ${sigma.message}`;
  const fits = simple.storeWellTyped([], sigma.value, store.value);
  if (fits.ok !== c.ok) return `the store \`${c.store}\` is ${fits.ok ? "" : "not "}well typed under \`${c.sigma}\`${fits.ok ? "" : `: ${fits.message}`}`;
  if (c.readable !== undefined) {
    const read = simple.inferStoreTyping(store.value);
    if (read.ok !== c.readable) return `a store typing ${read.ok ? "can" : "cannot"} be read off the store \`${c.store}\``;
  }
  return null;
}

/** Null when the core agrees with the claim; otherwise what it found instead. */
export function runCheck(c: Check): string | null {
  try {
    if (c.kind === "free") {
      const t = lambda.parse(c.term);
      if (!t.ok) return `\`${c.term}\` does not parse: ${t.message}`;
      const got = [...lambda.freeVars(t.value)].sort().join(", ");
      return got === [...c.vars].sort().join(", ") ? null : `the free variables of \`${c.term}\` are {${got}}`;
    }
    if (c.kind === "subst") {
      const [s, t, want] = [lambda.parse(c.s), lambda.parse(c.t), lambda.parse(c.result)];
      if (!s.ok || !t.ok || !want.ok) return `a term of the substitution [${c.x} ↦ ${c.s}] ${c.t} does not parse`;
      const got = lambda.subst(c.x, s.value, t.value);
      return lambda.alphaEq(got, want.value) ? null : `[${c.x} ↦ ${c.s}] ${c.t} is \`${lambda.print(got)}\`, not \`${c.result}\``;
    }
    if (c.kind === "store-typed") return storeTyped(c);
    const calculus: Calculus = c.calculus;
    if (calculus === "arith") checkIn(LANGS.arith, c);
    else if (calculus === "lambda") checkIn(LANGS.lambda, c);
    else if (calculus === "tyarith") checkIn(tyarithLang, c);
    else checkIn(simpleLang(c.features, c), c);
    return null;
  } catch (e) {
    if (e instanceof Wrong) return e.message;
    throw e;
  }
}

/** For the contract tests of a course with claims about terms: every claim of a lesson is held against the core. */
export const calculiValidator: Validator = {
  section: (s) =>
    [...s.blocks.map((b) => ({ id: b.id, checks: b.kind === "example" ? b.checks : undefined })), ...s.questions].flatMap(({ id, checks }) =>
      (checks ?? []).flatMap((c) => {
        const wrong = runCheck(c);
        return wrong === null ? [] : [`${id}: ${wrong}`];
      }),
    ),
};
