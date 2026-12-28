import { useEffect, useState } from "react";
import type { Db, Sample } from "./claude";

export type CapState = "pending" | "ready" | "absent";

export interface Capabilities {
  sample: Sample | null;
  db: Db | null;
  uid: string | null;
  state: { sample: CapState; db: CapState; user: CapState };
}

const initial: Capabilities = {
  sample: null,
  db: null,
  uid: null,
  state: { sample: "pending", db: "pending", user: "pending" },
};

/**
 * Resolves the three capabilities independently. Each may resolve null (and may
 * take a minute to do so); the page renders without them and lights features up
 * as they arrive.
 */
export function useCapabilities(): Capabilities {
  const [caps, setCaps] = useState<Capabilities>(initial);

  useEffect(() => {
    let live = true;
    const claude = window.claude;
    const patch = (f: (c: Capabilities) => Capabilities) => live && setCaps(f);
    if (!claude?.use) {
      setCaps({ ...initial, state: { sample: "absent", db: "absent", user: "absent" } });
      return;
    }
    const safe = <T,>(p: Promise<T | null>) => p.catch(() => null);

    void safe(claude.use("sample")).then((sample) =>
      patch((c) => ({ ...c, sample, state: { ...c.state, sample: sample ? "ready" : "absent" } })),
    );
    void safe(claude.use("db")).then((db) =>
      patch((c) => ({ ...c, db, state: { ...c.state, db: db ? "ready" : "absent" } })),
    );
    void safe(claude.use("user"))
      .then((user) => (user ? safe(user.id()) : null))
      .then((uid) => patch((c) => ({ ...c, uid, state: { ...c.state, user: uid ? "ready" : "absent" } })));

    return () => {
      live = false;
    };
  }, []);

  return caps;
}
