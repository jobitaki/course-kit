// Runs the parts of a browser check side by side, each as a process of its own with E2E_ONLY set to its name.
// A part that fails only because it ran out of time is tried once more, alone, when the others are done, and the summary says so in capitals.
// Any other failure stands. How many run at a time: E2E_POOL=6
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";

// One and a half to a core, since a part often waits: on 4 cores a run took 304 s with 4 at a time, 264 s with 5, about 255 s with 6, and hardly less with 8.
const POOL = Number(process.env.E2E_POOL) || Math.max(1, Math.round(availableParallelism() * 1.5));

const seconds = (from) => (Date.now() - from) / 1000;
/** Playwright ran out of time, and nothing else is wrong: no check failed, no page threw an error. */
const onlyTimedOut = (out) => /^(?:TimeoutError: )?(?:[\w$]+\.)+[\w$]+: Timeout \d+ms exceeded/m.test(out) && !out.includes("page errors before the failure:");

/** `parts`: every part with the seconds it takes in a full run; the slowest start first, so that none is left running by itself at the end. Ends the process with 1 if any fails. */
export async function runParts({ parts, script, args = process.argv.slice(2) }) {
  const run = (part) =>
    new Promise((done) => {
      const started = Date.now();
      const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, E2E_ONLY: part } });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("close", (code) => done({ ok: code === 0, time: seconds(started), out: out.trimEnd(), timedOut: code !== 0 && onlyTimedOut(out) }));
    });
  const say = (part, r, note = "") => console.log(`[${part}] ${r.ok ? "ok" : r.timedOut ? "TIMED OUT" : "FAILED"} after ${r.time.toFixed(1)} s${note}${r.ok ? "" : `\n${r.out}`}`);

  const started = Date.now();
  const queue = Object.keys(parts).sort((a, b) => parts[b] - parts[a]);
  const first = new Map();
  const worker = async () => {
    for (let part = queue.shift(); part; part = queue.shift()) {
      const r = await run(part);
      first.set(part, r);
      say(part, r);
    }
  };
  await Promise.all(Array.from({ length: POOL }, worker));

  const again = new Map();
  for (const [part, r] of first)
    if (r.timedOut) {
      console.log(`[${part}] ran out of time: trying it once more, alone`);
      again.set(part, await run(part));
      say(part, again.get(part), " (second try)");
    }

  const failed = [...first].filter(([part, r]) => !(again.get(part) ?? r).ok).map(([part]) => part);
  const flaky = [...again].filter(([, r]) => r.ok).map(([part]) => part);
  console.log(`\ne2e: ${first.size} parts in ${seconds(started).toFixed(0)} s, ${POOL} at a time; the seconds of each:`);
  for (const [part, r] of [...first].sort(([, a], [, b]) => b.time - a.time)) {
    const second = again.get(part);
    console.log(`  ${r.time.toFixed(1).padStart(6)}  ${part}${second ? `  TIMED OUT, then ${second.ok ? "passed" : "FAILED"} on a second try (${second.time.toFixed(1)} s)` : r.ok ? "" : "  FAILED"}`);
  }
  if (flaky.length) console.log(`\n!!! FLAKY: ${flaky.join(", ")} ran out of time and passed only on a second try. Look at why: it is not a clean run.`);
  if (failed.length) {
    console.log(`\ne2e: FAILED: ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log(flaky.length ? `e2e: every part passed, ${flaky.length} only on a second try` : "e2e: every part passed");
}
