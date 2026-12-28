// Professor threads: one document per thread in the viewer's private subtree,
//   data/users/<uid>/<course>/threads/<threadId>
// `data/users/<uid>/<course>` is the root document for everything this page keeps
// about one student; review cards and progress will sit beside `threads`.
import { studentRoot } from "../course/current";
import { homeOfThread } from "../course/moved";
import type { Db, CollectionRef } from "../platform/claude";

export interface Turn {
  role: "student" | "professor";
  text: string;
  at: number;
}

export interface Thread {
  id: string;
  v: 1;
  /** Stable id of the passage, exercise or derivation node the thread hangs on. */
  passageId: string;
  /** e.g. "Rosen §1.4". */
  section: string;
  unit: number;
  /** The block of the passage the question was asked at; "" for the passage as a whole. */
  blockId: string;
  /** Text the student had selected inside the passage, if any. */
  quote: string;
  turns: Turn[];
  createdAt: number;
  updatedAt: number;
}

export function threadsCollection(db: Db, uid: string): CollectionRef {
  return db.doc(studentRoot(uid)).collection("threads");
}

export function newThreadId(now: number): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `t${now.toString(36)}${rand}`;
}

export function serializeThread(t: Thread): Record<string, unknown> {
  const { id: _id, ...body } = t;
  return JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
}

const isStr = (x: unknown): x is string => typeof x === "string";
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Stored data is untrusted: anything that is not a well-formed thread is dropped. A thread asked at something that has moved is read as being there. */
export function parseThread(id: string, data: unknown): Thread | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.v !== 1 || !isStr(d.passageId) || !isStr(d.section) || !isNum(d.unit)) return null;
  if (!isNum(d.createdAt) || !isNum(d.updatedAt) || !Array.isArray(d.turns)) return null;
  const turns: Turn[] = [];
  for (const raw of d.turns) {
    if (!raw || typeof raw !== "object") return null;
    const t = raw as Record<string, unknown>;
    if ((t.role !== "student" && t.role !== "professor") || !isStr(t.text) || !isNum(t.at)) return null;
    turns.push({ role: t.role, text: t.text, at: t.at });
  }
  if (turns.length === 0) return null;
  return {
    id,
    v: 1,
    ...homeOfThread({ passageId: d.passageId, blockId: isStr(d.blockId) ? d.blockId : "", createdAt: d.createdAt }),
    section: d.section,
    unit: d.unit,
    quote: isStr(d.quote) ? d.quote : "",
    turns,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

export async function saveThread(db: Db, uid: string, thread: Thread): Promise<void> {
  await threadsCollection(db, uid).doc(thread.id).set(serializeThread(thread));
}

export async function deleteThread(db: Db, uid: string, threadId: string): Promise<void> {
  await threadsCollection(db, uid).doc(threadId).delete();
}

export interface LoadedThreads {
  threads: Thread[];
  /** True when the store has not confirmed this view (a cached copy). */
  fromCache: boolean;
}

export async function loadThreads(db: Db, uid: string): Promise<LoadedThreads> {
  const snap = await threadsCollection(db, uid).get();
  const threads: Thread[] = [];
  for (const doc of snap.docs) {
    const t = parseThread(doc.id, doc.data());
    if (t) threads.push(t);
  }
  threads.sort((a, b) => a.createdAt - b.createdAt);
  return { threads, fromCache: snap.metadata?.fromCache ?? false };
}

export function threadsForPassage(threads: Thread[], passageId: string): Thread[] {
  return threads.filter((t) => t.passageId === passageId);
}
