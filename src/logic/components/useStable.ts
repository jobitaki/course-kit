import { useRef } from "react";

/**
 * The same object for as long as the value reads the same. Work comes out of
 * the draft store anew at every keystroke; checking a proof (or a case) again
 * is only needed when that part of the work has changed.
 */
export function useStable<T>(value: T): T {
  const kept = useRef({ value, text: JSON.stringify(value) });
  const text = JSON.stringify(value);
  if (kept.current.text !== text) kept.current = { value, text };
  return kept.current.value;
}
