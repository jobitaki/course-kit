// The text being written for a recall question or a self-explanation. Text
// begun when the question was in another lesson is found under that lesson,
// until something is done to it here (as `useWork` does for other exercises).
import { useCallback } from "react";
import { oldHomeOf, movedQuestionsInto } from "../course/moved";
import { draftKeys, drafts, useDraft } from "./drafts";

/** The key of an answer that was begun when the question was in another lesson. */
export const oldAnswerKey = (sectionId: string, id: string): string | null => {
  const from = oldHomeOf(sectionId, id) ?? movedQuestionsInto(sectionId).find((q) => q.id === id)?.from;
  return from ? draftKeys.answer(from, id) : null;
};

export function answerDraft(sectionId: string, id: string, get: (key: string) => string = (key) => drafts.get(key)): string {
  const old = oldAnswerKey(sectionId, id);
  return get(draftKeys.answer(sectionId, id)) || (old ? get(old) : "");
}
export function setAnswerDraft(sectionId: string, id: string, text: string): void {
  const old = oldAnswerKey(sectionId, id);
  drafts.set(draftKeys.answer(sectionId, id), text);
  if (old) drafts.set(old, "");
}
/** Clears the draft once it has been used, unless the student has typed something else since. */
export function clearAnswerDraft(sectionId: string, id: string, used: string): void {
  if (answerDraft(sectionId, id).trim() === used.trim()) setAnswerDraft(sectionId, id, "");
}
export function useAnswerDraft(sectionId: string, id: string): [string, (text: string) => void] {
  const key = draftKeys.answer(sectionId, id);
  const [mine] = useDraft(key);
  const [before] = useDraft(oldAnswerKey(sectionId, id) ?? key);
  return [mine || before, useCallback((text: string) => setAnswerDraft(sectionId, id, text), [sectionId, id])];
}
