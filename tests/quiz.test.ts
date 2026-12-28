// The review quiz: what Claude is sent about a card, and what of its reply is asked.
import { describe, expect, it } from "vitest";
import { findSection } from "../src/course/lookup.ts";
import { findExercise } from "../src/course/pool.ts";
import { parseQuiz, quizPrompt, quizSource, type QuizSource } from "../src/app/quiz.ts";
import { itemCardId, newCard, threadCardId, type Card } from "../src/app/review.ts";

const SECTION = "bake.flour.what";
const flour = findSection(SECTION)!.section;
const questionCard = (): Card => newCard(itemCardId("question", SECTION, "q-strands"), { kind: "question", unit: "bake", section: SECTION, questionId: "q-strands" }, 1000);
const exerciseCard = (id: string): Card => newCard(itemCardId("exercise", SECTION, id), { kind: "exercise", unit: "bake", section: SECTION, exerciseId: id }, 1000);
const where = "Unit 1 · What flour is";

const sources = (): QuizSource[] => [
  quizSource(questionCard(), { where, question: flour.questions[0]! })!,
  quizSource(exerciseCard("x-own-words"), { where, exercise: findExercise(SECTION, "x-own-words")!.exercise })!,
];
const reply = (questions: unknown[]) => JSON.stringify({ questions });
const choice = { item: "c1", type: "choice", question: "What do strands of gluten catch?", options: ["Gas", "Water", "Salt", "Heat"], answer: 0, why: "They hold the gas." };
const write = { item: "c2", type: "write", question: "What goes wrong with cake flour?", answer: "The gas escapes." };

describe("what a card gives a quiz", () => {
  it("is what the card asked and its right answer", () => {
    const [q, x] = sources();
    expect(q).toEqual({ cardId: "q-bake_flour_what--q-strands", where, sectionId: SECTION, asked: "What do the strands in a dough hold?", answer: "The gas that makes it rise." });
    expect(x!.asked).toBe("Why is cake flour a poor choice for bread?");
    expect(x!.answer).toContain("little gluten");
  });

  it("takes an exercise of a plug-in's kind in the words that kind has for an exam", () => {
    const pick = quizSource(exerciseCard("x-which-flour"), { where, exercise: findExercise(SECTION, "x-which-flour")!.exercise });
    expect(pick?.asked).toContain("Which flour holds more gas?");
    expect(pick?.answer).toContain("Strong flour");
  });

  it("takes a saved question to the professor: what was asked, and what the professor said", () => {
    const thread = { id: "t1", v: 1 as const, passageId: SECTION, section: "Handbook, page 12", unit: 1, blockId: "", quote: "long strands", turns: [{ role: "student" as const, text: "Why long?", at: 1 }, { role: "professor" as const, text: "Long strands make a net.", at: 2 }], createdAt: 1, updatedAt: 2 };
    const card = newCard(threadCardId("t1"), { kind: "thread", unit: "bake", section: SECTION, threadId: "t1" }, 1000);
    expect(quizSource(card, { where, thread })).toMatchObject({ asked: 'About the passage "long strands": Why long?', answer: "Long strands make a net." });
  });

  it("is nothing for a card without an answer in words", () => {
    expect(quizSource(questionCard(), { where })).toBeNull();
    const design = { ...findExercise(SECTION, "x-own-words")!.exercise, openDesign: true as const };
    expect(quizSource(exerciseCard("x-own-words"), { where, exercise: design })).toBeNull();
    expect(quizSource(questionCard(), { where, question: { id: "q", prompt: "  ", answer: "x" } })).toBeNull();
  });
});

describe("what Claude is asked", () => {
  it("has every item under a short name, its answer, and the lesson's notes once", () => {
    const prompt = quizPrompt("Bread", sources());
    expect(prompt).toContain('the course "Bread"');
    expect(prompt).toContain("[c1] From: Unit 1 · What flour is");
    expect(prompt).toContain("Right answer: The gas that makes it rise.");
    expect(prompt).toContain("[c2] ");
    expect(prompt.split(`[Notes ${SECTION}]`)).toHaveLength(2);
    expect(prompt).toContain("Flour is ground grain");
    // The card's own id is no business of the model's.
    expect(prompt).not.toContain("q-bake_flour_what");
  });
});

describe("what of the reply is asked", () => {
  it("is a question for each card, in the order of the cards", () => {
    const items = parseQuiz(reply([write, choice]), sources(), "seed");
    expect(items.map((i) => [i.cardId, i.kind])).toEqual([
      ["q-bake_flour_what--q-strands", "choice"],
      ["x-bake_flour_what--x-own-words", "write"],
    ]);
    expect(items[1]).toMatchObject({ prompt: "What goes wrong with cake flour?", model: "The gas escapes.", where });
  });

  it("shuffles the options and still knows the right one", () => {
    const places = new Set<number>();
    for (let seed = 0; seed < 40; seed++) {
      const [item] = parseQuiz(reply([choice]), sources(), String(seed));
      if (item?.kind !== "choice") throw new Error("not a choice");
      expect([...item.options].sort()).toEqual(["Gas", "Heat", "Salt", "Water"]);
      expect(item.options[item.answer]).toBe("Gas");
      places.add(item.answer);
    }
    expect(places.size).toBeGreaterThan(1);
    // The same seed, the same order.
    expect(parseQuiz(reply([choice]), sources(), "a")).toEqual(parseQuiz(reply([choice]), sources(), "a"));
  });

  it("reads JSON with words or a fence around it", () => {
    expect(parseQuiz("Here is the quiz:\n```json\n" + reply([choice]) + "\n```\nGood luck!", sources(), "s")).toHaveLength(1);
  });

  it("passes over what cannot be asked", () => {
    const bad = [
      { ...choice, item: "c9" }, // no such card
      { ...choice, options: ["Gas", "Water"] }, // too few
      { ...choice, options: ["Gas", "gas", "Salt", "Heat"] }, // the same twice
      { ...choice, options: ["Gas", "", "Salt", "Heat"] },
      { ...choice, answer: 4 },
      { ...choice, answer: "0" },
      { ...choice, question: "" },
      { ...write, item: "c1", answer: "" },
      { ...choice, type: "essay" },
      null,
      "c1",
    ];
    for (const one of bad) expect(parseQuiz(reply([one]), sources(), "s"), JSON.stringify(one)).toEqual([]);
    // The first usable question for a card is the one asked.
    expect(parseQuiz(reply([choice, { ...write, item: "c1" }]), sources(), "s").map((i) => i.kind)).toEqual(["choice"]);
  });

  it("is nothing for a reply that is not the JSON asked for", () => {
    for (const text of ["", "Yeast gives off a gas.", "{", '{"questions":"none"}', "[1,2]", '{"questions":[]}']) expect(parseQuiz(text, sources(), "s"), text).toEqual([]);
  });

  it("cuts what is too long", () => {
    const [item] = parseQuiz(reply([{ ...write, item: "c1", question: "q".repeat(5000), answer: "a".repeat(5000) }]), sources(), "s");
    expect(item!.prompt.length).toBeLessThan(700);
    expect(item!.kind === "write" && item!.model.length).toBeLessThan(1300);
  });
});
