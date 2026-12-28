// The React side of the pinned bar: whether it is pinned, put on the page.
import { useCallback, useLayoutEffect } from "react";
import type { Capabilities } from "../platform/capabilities";
import { applyStrip, chooseStrip, keepStripCopy, NO_STRIP_CHOICE, readStripCopy, STRIP_DOC_ID, stripKey, STRIP_SPEC, type StripChoice } from "./strip";
import { useChoice, type ChoiceKind } from "./useChoice";

const KIND: ChoiceKind<StripChoice> = { spec: STRIP_SPEC, docId: STRIP_DOC_ID, key: stripKey, none: NO_STRIP_CHOICE, readCopy: () => readStripCopy(), keepCopy: (c) => keepStripCopy(c) };

export interface StripState {
  pinned: boolean;
  pin(pinned: boolean): void;
  saveFailed: boolean;
  retry(): void;
}

export function useStrip(caps: Capabilities): StripState {
  const { now, choose, saveFailed, retry } = useChoice(caps, KIND);
  useLayoutEffect(() => applyStrip(now.pinned), [now.pinned]);
  const pin = useCallback((pinned: boolean) => choose((before) => chooseStrip(pinned, Date.now(), before)), [choose]);
  return { pinned: now.pinned, pin, saveFailed, retry };
}
