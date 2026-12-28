// An in-memory stand-in for the artifact db, with the same path parity rules.
import type { CollectionRef, Db, DocRef, DocSnap } from "../../src/platform/claude.ts";

export function makeFakeDb(store = new Map<string, Record<string, unknown>>()): Db & { store: typeof store } {
  const segs = (p: string) => p.split("/").filter(Boolean);
  const doc = (path: string): DocRef => {
    if (segs(path).length % 2 !== 0) throw new TypeError(`document path needs an even segment count: ${path}`);
    const id = segs(path).at(-1)!;
    const snap = (): DocSnap => {
      const body = store.get(path);
      return { id, exists: body !== undefined, data: () => (body ? structuredClone(body) : undefined) };
    };
    return {
      id,
      get: async () => snap(),
      set: async (data) => void store.set(path, structuredClone(data)),
      delete: async () => void store.delete(path),
      collection: (name) => collection(`${path}/${name}`),
    };
  };
  const collection = (path: string): CollectionRef => {
    if (segs(path).length % 2 !== 1) throw new TypeError(`collection path needs an odd segment count: ${path}`);
    return {
      doc: (id = Math.random().toString(36).slice(2)) => doc(`${path}/${id}`),
      get: async () => ({
        docs: [...store.keys()]
          .filter((k) => k.startsWith(path + "/") && segs(k).length === segs(path).length + 1)
          .sort()
          .map((k) => ({ id: segs(k).at(-1)!, exists: true, data: () => structuredClone(store.get(k)) })),
        metadata: { fromCache: false, hasPendingWrites: false },
      }),
    };
  };
  return { doc, collection, store };
}
