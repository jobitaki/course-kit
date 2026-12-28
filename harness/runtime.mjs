// The stand-in for the artifact runtime, put into the page before it starts. It keeps its store in localStorage under "fake-db". Everything
// in the function has to be in the function: it runs in the browser.
//   mode: "ok", "null" (no capability), "late-db", "slow", "slow-save", "fail", "stop", "stop-dom", "long" (a long answer), "hot" (with `drafts`
//   from the version before)
export const fakeRuntime = ({ mode, answers, drafts }) => {
  const KEY = "fake-db";
  const read = () => JSON.parse(localStorage.getItem(KEY) || "{}");
  // A test can make reads slow or failing while the page runs: "fake-cfg" holds { delay: { pathPart: ms }, fail: [pathPart] }.
  const gate = async (path) => {
    const cfg = JSON.parse(localStorage.getItem("fake-cfg") || "{}");
    for (const [part, ms] of Object.entries(cfg.delay || {})) if (path.includes(part)) await new Promise((r) => setTimeout(r, ms));
    for (const part of cfg.fail || []) if (path.includes(part)) throw new Error("the read failed (test)");
  };
  // Writes: { failWrite: [pathPart] } fail at once, { hangWrite: [pathPart] } never answer.
  const gateWrite = async (path) => {
    const cfg = JSON.parse(localStorage.getItem("fake-cfg") || "{}");
    for (const part of cfg.failWrite || []) if (path.includes(part)) throw new Error("the write failed (test)");
    for (const part of cfg.hangWrite || []) if (path.includes(part)) await new Promise(() => {});
  };
  const doc = (path) => ({
    id: path.split("/").pop(),
    get: async () => (await gate(path), { id: path.split("/").pop(), exists: path in read(), data: () => read()[path] }),
    set: async (data) => {
      window.__writes = [...(window.__writes || []), path];
      await gateWrite(path);
      if (mode === "slow-save" && path.includes("/threads/")) await new Promise((r) => setTimeout(r, 1500));
      localStorage.setItem(KEY, JSON.stringify({ ...read(), [path]: data }));
    },
    delete: async () => {
      await gateWrite(path);
      const { [path]: _gone, ...rest } = read();
      localStorage.setItem(KEY, JSON.stringify(rest));
    },
    collection: (n) => collection(path + "/" + n),
  });
  const collection = (path) => ({
    doc: (id) => doc(path + "/" + id),
    get: async () => (await gate(path), {
      docs: Object.entries(read())
        .filter(([k]) => k.startsWith(path + "/"))
        .map(([k, v]) => ({ id: k.split("/").pop(), exists: true, data: () => v })),
      metadata: { fromCache: false },
    }),
  });
  const sample = (input, opts) => {
    window.__sampleCalls = [...(window.__sampleCalls || []), { input, modelTier: opts.modelTier, cache: opts.cache }];
    if (mode === "stop")
      // Never answers; rejects synchronously inside the abort listener.
      return new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject({ code: "cancelled", message: "" })));
    if (mode === "stop-dom")
      // A runtime that reports a stopped question its own way, not with the documented code.
      return new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError"))));
    if (mode === "fail") return Promise.reject({ code: "rate_limited", message: "" });
    if (mode === "slow")
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(answer(opts, input)), 1500);
        opts.signal.addEventListener("abort", () => (clearTimeout(timer), (window.__aborted = (window.__aborted || 0) + 1), reject({ code: "cancelled", message: "" })));
      });
    return answer(opts, input);
  };
  const answer = async (opts, input) => {
    // A review quiz is asked for in one message, not in turns, and wants JSON back: `answers.quiz`, when a test gives one.
    const text = typeof input === "string" && answers.quiz ? answers.quiz : mode === "long" ? answers.long : answers.usual;
    opts.onText?.({ text, delta: text });
    return { text, truncated: false };
  };
  const caps = mode === "null" ? {} : { sample, db: { doc, collection }, user: { id: async () => "u_test" } };
  const delay = mode === "late-db" ? { db: 1500, user: 1500 } : {};
  window.claude = {
    use: (name) => new Promise((r) => setTimeout(() => r(caps[name] ?? null), delay[name] ?? 0)),
    hot: {
      snapshot: (fn) => (window.__snapshot = fn),
      // A test may hand over the data of its own "last version" in window.__hotData.
      data: window.__hotData ??
        (mode === "hot" ? { drafts } : undefined),
    },
  };
};
