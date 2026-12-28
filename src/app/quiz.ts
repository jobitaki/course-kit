// A short quiz in place of a sitting of review cards. The page asks Claude
// (the `sample` capability) for one new question on each of a few due cards:
// multiple choice, or a sentence or two of writing. What the student gets
// right or wrong counts for the card exactly as a review of the card itself
// would (review.ts), so the boxes and their days stay as they are; only what
// is asked is new each time.
//
// Decisions:
//   - Claude is sent the card's own content: what it asked, its right answer,
//     and the start of its lesson. A card with no answer in words (an
//     exercise that only its checker can judge, work on the student's own
//     design) is not quizzed: it stays for a review of the cards themselves.
//   - The reply is JSON, and is trusted with nothing: every field is checked
//     and cut to length, a question that does not fit is dropped, and a reply
//     with no usable question is a failure the page says.
//   - Which option is right is decided here, not by where Claude put it: the
//     options are shuffled with a seed.
// Pure functions, no React.
import { kindOf } from "../course/kinds";
import { findSection } from "../course/lookup";
import type { Exercise, RetrievalQuestion } from "../course/types";
import { passageContext } from "../professor/passage";
import type { Thread } from "../professor/threads";
import { hashSeed, rng, shuffled } from "./random";
import type { Card } from "./review";

/** How many questions a quiz has at most. */
export const QUIZ_SIZE = 5;
const MAX_ASKED = 1500;
const MAX_ANSWER = 1500;
const MAX_NOTES = 1200;
const MAX_PROMPT = 600;
const MAX_OPTION = 300;
const MAX_WHY = 600;
const MAX_MODEL = 1200;

const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n).trimEnd() + "…" : s);

/** What a card is about, as text for Claude. */
export interface QuizSource {
  cardId: string;
  /** Where it comes from, in words: "Unit 1 · What flour is". */
  where: string;
  /** The lesson it belongs to, when there is one: its notes are sent once for all its cards. */
  sectionId?: string;
  /** What the card asked. */
  asked: string;
  /** The right answer to it. */
  answer: string;
}

/** What a card was made from, as the review page has found it. */
export interface CardParts {
  where: string;
  exercise?: Exercise;
  question?: RetrievalQuestion;
  thread?: Thread;
}

/** The text of a card, or null for one that has no question and answer in words. */
export function quizSource(card: Card, parts: CardParts): QuizSource | null {
  const sectionId = findSection(card.source.section) ? card.source.section : undefined;
  const make = (asked: string, answer: string): QuizSource | null => {
    if (!asked.trim() || !answer.trim()) return null;
    return { cardId: card.id, where: parts.where, ...(sectionId ? { sectionId } : {}), asked: clip(asked.trim(), MAX_ASKED), answer: clip(answer.trim(), MAX_ANSWER) };
  };
  if (parts.question) return make(parts.question.prompt, parts.question.answer);
  if (parts.thread) {
    const said = (role: "student" | "professor") =>
      parts
        .thread!.turns.filter((t) => t.role === role)
        .map((t) => t.text)
        .join("\n");
    return make((parts.thread.quote ? `About the passage "${clip(parts.thread.quote, 300)}": ` : "") + said("student"), said("professor"));
  }
  const ex = parts.exercise;
  if (!ex) return null;
  if (ex.kind === "explain") return ex.openDesign ? null : make(ex.prompt, ex.answer);
  // Any other kind says what it asks and what is right in the words it has for an exam.
  const exam = kindOf(ex).exam;
  if (!exam || exam.eligible?.(ex) === false) return null;
  try {
    return make([exam.prompt(ex), exam.subject?.(ex) ?? "", ...(exam.givens?.(ex) ?? [])].filter(Boolean).join("\n"), exam.model(ex));
  } catch {
    return null;
  }
}

/** The name an item goes by in the prompt and in the reply: short, and not the card's id. */
const alias = (i: number) => `c${i + 1}`;

/** What Claude is asked: `sample` has no system prompt, so the rules and the items go in one message. */
export function quizPrompt(courseTitle: string, sources: readonly QuizSource[]): string {
  const sections = [...new Set(sources.flatMap((s) => (s.sectionId ? [s.sectionId] : [])))];
  const notes = sections.flatMap((id) => {
    const at = findSection(id);
    return at ? [`[Notes ${id}]\n${passageContext(at.section, "", MAX_NOTES)}`] : [];
  });
  const items = sources.map((s, i) => [`[${alias(i)}] From: ${s.where}${s.sectionId ? ` (notes ${s.sectionId})` : ""}`, `Asked: ${s.asked}`, `Right answer: ${s.answer}`].join("\n"));
  return [
    `You are writing a short review quiz for a student of the course "${courseTitle}". Each item below is something the student got wrong or asked about earlier, with its right answer. Write exactly one new question for each item, to check that the student knows it now.`,
    [
      "Rules:",
      '1. Test the same idea as the item, in other words than its "Asked" and where you can from another side: a case to apply it to, a contrast, a cause, a consequence. Do not copy the item.',
      "2. A question must be answerable from its item and the lesson notes. Bring in nothing that they do not cover.",
      "3. Make about two of every three questions multiple choice, with exactly four options of which one is right. The wrong options are believable and plainly wrong, and all four are about as long as each other. The other questions are answered in one or two written sentences.",
      "4. Keep it short: a question of at most two sentences, an option of at most fifteen words.",
      "5. Plain text only. Put code and formal terms between backticks. No Markdown and no LaTeX.",
      '6. For multiple choice, "why" says in one sentence why the right option is right. For a written question, "answer" is a model answer of one or two sentences.',
    ].join("\n"),
    [
      "Answer with JSON only, in exactly this shape, one object for each item, in the order of the items:",
      '{"questions":[{"item":"c1","type":"choice","question":"…","options":["…","…","…","…"],"answer":0,"why":"…"},{"item":"c2","type":"write","question":"…","answer":"…"}]}',
      'The "answer" of a multiple-choice question is the place of the right option, counted from 0.',
    ].join("\n"),
    ...(notes.length ? ["Lesson notes:", ...notes] : []),
    "The items:",
    ...items,
  ].join("\n\n");
}

interface QuizItemBase {
  cardId: string;
  where: string;
  prompt: string;
}
export type QuizItem = (QuizItemBase & { kind: "choice"; options: string[]; answer: number; why: string }) | (QuizItemBase & { kind: "write"; model: string });

const text = (x: unknown, max: number): string => (typeof x === "string" ? clip(x.trim(), max) : "");

/**
 * The questions in Claude's reply that can be asked, in the order of the cards, one for each card at most. Anything else in the reply is
 * passed over: text around the JSON, an item that names no card, a multiple-choice question without one right option among three to five
 * different ones. `seed` decides the order the options are shown in.
 */
export function parseQuiz(reply: string, sources: readonly QuizSource[], seed: string): QuizItem[] {
  const [from, to] = [reply.indexOf("{"), reply.lastIndexOf("}")];
  if (from < 0 || to <= from) return [];
  let data: unknown;
  try {
    data = JSON.parse(reply.slice(from, to + 1));
  } catch {
    return [];
  }
  const list = (data as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(list)) return [];
  const found = new Map<number, QuizItem>();
  for (const raw of list.slice(0, 50)) {
    if (!raw || typeof raw !== "object") continue;
    const q = raw as Record<string, unknown>;
    const at = sources.findIndex((_, i) => alias(i) === q.item);
    if (at < 0 || found.has(at)) continue;
    const base = { cardId: sources[at]!.cardId, where: sources[at]!.where, prompt: text(q.question, MAX_PROMPT) };
    if (!base.prompt) continue;
    if (q.type === "write") {
      const model = text(q.answer, MAX_MODEL);
      if (model) found.set(at, { ...base, kind: "write", model });
      continue;
    }
    if (q.type !== "choice" || !Array.isArray(q.options) || typeof q.answer !== "number" || !Number.isInteger(q.answer)) continue;
    const options = q.options.map((o) => text(o, MAX_OPTION));
    if (options.length < 3 || options.length > 5 || options.some((o) => !o) || new Set(options.map((o) => o.toLowerCase())).size !== options.length) continue;
    if (q.answer < 0 || q.answer >= options.length) continue;
    const order = shuffled(
      options.map((_, i) => i),
      rng(hashSeed(`${seed}/${base.cardId}`)),
    );
    found.set(at, { ...base, kind: "choice", options: order.map((i) => options[i]!), answer: order.indexOf(q.answer), why: text(q.why, MAX_WHY) });
  }
  return [...found.entries()].sort(([a], [b]) => a - b).map(([, item]) => item);
}

/** What the student has done with one question. */
export interface QuizGiven {
  /** The option chosen. */
  picked?: number;
  /** The written answer. */
  text?: string;
  /** The model answer is showing. */
  shown?: boolean;
  result?: "right" | "wrong";
  /** The box the answer put the card in. Left out when the card was gone by then. */
  box?: number;
}

/** A quiz as far as it has got. */
export interface QuizAt {
  items: QuizItem[];
  index: number;
  given: Record<string, QuizGiven>;
}
