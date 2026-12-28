// The React side of the color themes: the choice in force, put on the page.
import { useCallback, useLayoutEffect } from "react";
import type { Capabilities } from "../platform/capabilities";
import { applyLook, choose as chosen, keepCopy, LOOK_DOC_ID, lookKey, LOOK_SPEC, NO_CHOICE, readCopy, type Look, type LookChoice } from "./look";
import { useChoice, type ChoiceKind } from "./useChoice";

const KIND: ChoiceKind<LookChoice> = { spec: LOOK_SPEC, docId: LOOK_DOC_ID, key: lookKey, none: NO_CHOICE, readCopy: () => readCopy(), keepCopy: (c) => keepCopy(c) };

export interface LookState {
  look: Look;
  choose(look: Look): void;
  saveFailed: boolean;
  retry(): void;
}

export function useLook(caps: Capabilities): LookState {
  const { now, choose: set, saveFailed, retry } = useChoice(caps, KIND);
  // Before the browser paints. At the start the script in index.html has done the same already.
  useLayoutEffect(() => applyLook(now.look), [now.look]);
  const choose = useCallback((look: Look) => set((before) => (look === before.look && look === now.look ? null : chosen(look, Date.now(), before))), [set, now.look]);
  return { look: now.look, choose, saveFailed, retry };
}
