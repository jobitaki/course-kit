// The parts of the artifact runtime this page uses. Hand-written from the
// runtime contract (0.2.111); widen it when the page needs more.

export interface SampleMessage {
  role: "user" | "assistant";
  content: string;
}
export interface SampleOptions {
  onText?: (u: { text: string; delta: string }) => void;
  signal?: AbortSignal;
  modelTier?: "default" | "complex" | "quick";
  cache?: boolean;
}
export interface SampleResult {
  text: string;
  truncated: boolean;
}
export interface SampleError {
  code: string;
  message: string;
  text?: string;
}
export type Sample = (input: string | SampleMessage[], options?: SampleOptions) => Promise<SampleResult>;

export interface DocSnap {
  id: string;
  exists: boolean;
  data(): Record<string, unknown> | undefined;
  metadata?: { fromCache: boolean; hasPendingWrites: boolean };
}
export interface QuerySnap {
  docs: DocSnap[];
  metadata?: { fromCache: boolean; hasPendingWrites: boolean };
}
export interface DocRef {
  id: string;
  get(): Promise<DocSnap>;
  set(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
  collection(path: string): CollectionRef;
}
export interface CollectionRef {
  doc(id?: string): DocRef;
  get(): Promise<QuerySnap>;
}
export interface Db {
  doc(path: string): DocRef;
  collection(path: string): CollectionRef;
}
export interface User {
  id(): Promise<string | null>;
}

interface CapabilityMap {
  sample: Sample;
  db: Db;
  user: User;
}
export interface ClaudeRuntime {
  use<K extends keyof CapabilityMap>(name: K): Promise<CapabilityMap[K] | null>;
  hot?: {
    snapshot(fn: () => unknown): void;
    ready?(fn: (data: Record<string, unknown>) => void): void;
    data?: Record<string, unknown>;
  };
}

declare global {
  interface Window {
    claude?: ClaudeRuntime;
  }
}
