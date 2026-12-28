// The prompt of a proof in stages on a review card, where only one stage is asked.
import { describe, expect, it } from "vitest";
import { forOneCard } from "../src/logic/prompts";

describe("the prompt for one stage", () => {
  const cases: [string, string][] = [
    ["Prove it.", "Prove it."],
    ["Each stage proves that it holds. The last stage says the same of the other one.", "Prove that it holds."],
    ["Swap them. In the first stage it is the same two things. The later stages are new statements.", "Swap them. Here it is the same two things."],
    ["In every stage here you want a letter.", "Here you want a letter."],
    ["At each stage, what you want is there. Find it.", "What you want is there. Find it."],
    ["Show one of the two: A in the first stages, B in the last. Take it apart.", "Show one of the two: A. Take it apart."],
    ["The path has two edges in the first stages and three in the last.", "The path has two edges."],
    ["Each stage is a statement about sums.", "This is a statement about sums."],
    ["They keep their distance, and each stage proves that for one pair. \"Arithmetic\" is not on offer.", "They keep their distance, and this proof proves that for one pair. \"Arithmetic\" is not on offer."],
    // A word of the course that is between backticks is code and stays.
    ["A graph is `source` or `stage g`. Each stage is about one.", "A graph is `source` or `stage g`. This is about one."],
    ["The first three stages prove that it holds. There the result of the first three stages is given.", "Here you prove that it holds."],
    ["Every stage is a statement of this kind.", "Prove this statement."],
  ];
  it.each(cases)("%s", (prompt, one) => expect(forOneCard(prompt, false)).toBe(one));
  it("is the statement alone for a stage that has one of its own", () => expect(forOneCard("Each stage proves something about sums.", true)).toBe("Prove this statement."));
});
