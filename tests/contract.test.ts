// The contract tests hold for the fixture courses, and they notice what is wrong with a course.
import { describe, expect, it } from "vitest";
import { bread } from "../fixture/course";
import { full } from "../fixture/full";
import { calculiValidator } from "../src/calculi/check";
import type { CourseDefinition, Section } from "../src/index";
import { logicValidator } from "../src/logic/validate";
import { courseContract, courseProblems } from "../testing";

courseContract(bread);
courseContract(full, [logicValidator, calculiValidator]);

/** The course with its first lesson changed. */
const spoiled = (change: Partial<Section>): CourseDefinition => {
  const [unit, ...units] = structuredClone(bread.units) as [CourseDefinition["units"][number], ...CourseDefinition["units"][number][]];
  Object.assign(unit.chapters[0]!.sections[0]!, change);
  return { ...bread, units: [unit, ...units] };
};
const all = (c: CourseDefinition) => Object.values(courseProblems(c)).flat().join("\n");

describe("the contract tests notice", () => {
  it("an address, an id and a hint that cannot be", () => {
    expect(all(spoiled({ slug: "review" }))).toContain("#review cannot be used");
    expect(all(spoiled({ slug: "why-it-rises" }))).toContain("#why-it-rises is used twice");
    expect(all(spoiled({ questions: [{ id: "x-own-words", prompt: "?", answer: "!" }] }))).toContain("x-own-words is used twice");
    expect(all(spoiled({ exercises: [{ id: "x-a", kind: "explain", title: "A", prompt: "?", answer: "!", hints: ["", "b", "c"] }] }))).toContain("three hints");
  });
  it("a kind that no plug-in has", () => {
    expect(all({ ...full, plugins: bread.plugins })).toContain("No plug-in of the course has the kind proof");
  });
  it("a tool without a page, a claim without its tool, and a move to nowhere", () => {
    expect(all({ ...bread, toolkit: undefined })).toContain("no Toolkit page");
    expect(all({ ...bread, toolkit: { ...bread.toolkit!, claims: { title: "?", rows: [{ id: "r", says: "s", tools: ["nothing"] }] } } })).toContain("names the tool nothing");
    expect(all({ ...bread, moved: { exercises: { "x-gone": { from: "bake.flour.what", to: "rise.dough.why" } } } })).toContain("x-gone is said to be in");
  });
});
