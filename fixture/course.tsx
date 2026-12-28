// A small course about baking bread: what a course has to give the kit, and
// proof that the kit needs no other. Two units, the kit's own kind of
// exercise and one that the course brings, a tool, and an exam.
import type { CourseDefinition, Exercise, Hints, Section } from "../src/index";
import { pick } from "./pick";

const hints: Hints = ["Look at the lesson's first paragraph.", "Think of what the yeast eats.", "It is the answer that names a gas or the time."];
/** Ten small questions, so that the second unit has an exam. */
const doughs: readonly [id: string, prompt: string, right: string, wrong: string, why: string][] = [
  ["x-gas", "What makes a dough rise?", "A gas from the yeast", "The salt", "Salt slows the yeast down."],
  ["x-food", "What does yeast live on?", "Sugars from the flour", "Water alone", "Water wakes it up, and does not feed it."],
  ["x-warm", "What does a warm room do?", "The dough rises faster", "The dough rises slower", "Yeast works faster when it is warm."],
  ["x-cold", "What does a night in the fridge do?", "The dough rises slowly", "The yeast dies", "Cold only slows it down."],
  ["x-salt", "What is salt for, beside the taste?", "It slows the yeast", "It feeds the yeast", "Yeast eats sugars."],
  ["x-knead", "What does kneading build?", "Strands of gluten", "Bubbles of gas", "The yeast makes the bubbles."],
  ["x-rest", "Why does a dough rest?", "The gluten relaxes", "The salt melts", "The salt is gone into the water at once."],
  ["x-heat", "What happens first in the oven?", "The bubbles grow", "The crust burns", "That takes far longer."],
  ["x-steam", "What does steam keep soft?", "The crust", "The crumb", "The crumb is wet by itself."],
  ["x-done", "How does a done loaf sound?", "Hollow", "Dull", "A dull sound means that it is wet inside."],
];
const picks: Exercise[] = doughs.map(([id, prompt, right, wrong, why], i) => ({
  id,
  kind: "pick",
  title: `Question ${i + 1}`,
  prompt,
  options: i % 2 ? [{ text: wrong, why }, { text: right }] : [{ text: right }, { text: wrong, why }],
  hints,
}));

const flour: Section = {
  id: "bake.flour.what",
  slug: "flour",
  title: "What flour is",
  ref: "Handbook, page 12",
  blocks: [
    { id: "grain", kind: "p", text: "Flour is ground grain. The part that matters for bread is *gluten*: long strands that hold gas." },
    { id: "kinds", kind: "list", items: ["Strong flour has much gluten.", "Cake flour has little."] },
    { id: "ex-loaf", kind: "example", text: "A loaf of `500 g` flour takes about `350 g` water: $350 / 500 = 0.7$." },
  ],
  questions: [{ id: "q-strands", prompt: "What do the strands in a dough hold?", answer: "The gas that makes it rise." }],
  exercises: [
    { id: "x-own-words", kind: "explain", title: "In your own words", prompt: "Why is cake flour a poor choice for bread?", answer: "It has little gluten, so the gas escapes and the loaf stays flat.", hints },
    { id: "x-which-flour", kind: "pick", title: "Which flour", prompt: "Which flour holds more gas?", options: [{ text: "Strong flour" }, { text: "Cake flour", why: "It has little gluten." }], hints },
  ],
};
const dough: Section = {
  id: "rise.dough.why",
  slug: "why-it-rises",
  title: "Why dough rises",
  ref: "Kitchen notes",
  blocks: [
    { id: "yeast", kind: "p", text: "Yeast eats sugars and gives off a gas. The strands of gluten catch it." },
    { id: "chain", kind: "graph", nodes: ["sugar", "yeast", "gas"], edges: [["sugar", "yeast"], ["yeast", "gas"]], caption: "Sugar goes to the yeast, and gas comes from the yeast." },
    {
      id: "poke",
      kind: "tool",
      tool: { id: "poke-test", name: "The poke test", side: "know", shape: "a dough that has rested", when: "You want to know whether it can go into the oven.", gives: "an answer: the dent comes back slowly when it is ready." },
    },
  ],
  questions: [{ id: "q-dent", prompt: "What does a dent that stays tell you?", answer: "The dough has risen for too long." }],
  exercises: picks.slice(0, 7),
};

export const bread: CourseDefinition = {
  title: "Bread, step by step",
  storageKey: "bread",
  units: [
    { id: "bake", number: 1, title: "Flour", chapters: [{ id: "bake.flour", number: 1, title: "Grain", sections: [flour], planned: [] }] },
    { id: "rise", number: 2, title: "Rising", about: "What happens while you wait.", chapters: [{ id: "rise.dough", number: 2, title: "Yeast", sections: [dough], planned: [{ title: "Sourdough", ref: "Handbook, page 40" }] }] },
  ],
  examOnly: { "rise.dough.why": picks.slice(7) },
  plugins: [pick],
  words: {
    lede: <>A short course on bread, for anyone with an oven.</>,
    practice: { lesson: "Now use it. The page checks each answer and says why when it is wrong. Every exercise has three hints.", checks: "each answer" },
  },
  professor: {
    persona: ["You are a baker who answers the questions of a student of a course on bread.", "Follow these rules on every answer."],
    citeBook: ["1. Name the page of the handbook that the answer rests on."],
    citeLesson: ["1. This lesson is not in the handbook: name the lesson, and no page."],
    isBookRef: (ref) => ref.startsWith("Handbook"),
    student: ["6. The student has never baked. Use everyday words."],
    signs: "(½ °C)",
    course: ["The course has a unit on flour and one on rising. The student's progress:"],
  },
  toolkit: { tag: "Kitchen", lede: "Every trick of the course in one place.", onMap: "The tricks from the lessons you have opened" },
};
