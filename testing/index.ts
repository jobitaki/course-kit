// Contract tests: what the kit needs of any course, run by a course over its
// own content. One test file of the course is enough:
//   import { courseContract } from "@jobitaki/course-kit/testing";
//   import { course } from "../src/course";
//   courseContract(course);
// `courseProblems` is the same as a list of sentences, without a test runner.
import { describe, expect, it } from "vitest";
import { answerNow, blankAnswer, EXAM_SIZE, examReady, gradeItem, isAnswered, parseAnswer, selectExam } from "../src/app/exams";
import { blockNames } from "../src/app/blockNames";
import { isValidHashName, viewNames } from "../src/app/routing";
import { installCourse } from "../src/course/current";
import type { CourseDefinition } from "../src/course/definition";
import { exerciseKinds, isFamily, kindOf } from "../src/course/kinds";
import { allSections, blockPlainText, findSection, practiceChapters, practiceSlug, sectionPlainText } from "../src/course/lookup";
import { moved } from "../src/course/moved";
import { examPool, examPoolOf } from "../src/course/pool";
import { toolsOf } from "../src/course/toolkit";
import type { Exercise, Section } from "../src/course/types";
import { buildFreeInput, buildProfessorInput } from "../src/professor/prompt";

/** What a plug-in, or the course itself, can say is wrong with a piece of content: a sentence each, nothing for one that is well made. */
export interface Validator {
  exercise?(ex: Exercise): string[];
  section?(section: Section): string[];
}

const twice = (xs: readonly string[]): string[] => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];
const isText = (x: unknown): x is string => typeof x === "string" && x.trim() !== "";
const ID = /^[a-z0-9][a-z0-9.-]*$/;
type Say = (problem: string) => void;

function unitProblems(course: CourseDefinition, say: Say): void {
  const { units, tracks = {} } = course;
  for (const id of twice([...units.map((u) => u.id), ...units.flatMap((u) => u.chapters.map((c) => c.id)), ...allSections().map((l) => l.section.id)])) say(`The id ${id} is used twice.`);
  for (const n of twice(units.map((u) => String(u.number)))) say(`Two units have the number ${n}.`);
  units.forEach((u, i) => {
    if (!ID.test(u.id)) say(`Unit ${u.id}: an id has small letters, digits, dots and dashes.`);
    if (u.track !== undefined && !Object.hasOwn(tracks, u.track)) say(`Unit ${u.id}: there is no track ${u.track}.`);
    if (u.track !== units[i - 1]?.track && units.slice(0, i).some((x) => x.track === u.track)) say(`Unit ${u.id}: the units of one part of the course have to stand together.`);
    for (const from of u.examFrom ?? []) if (!units.slice(0, i).some((x) => x.id === from)) say(`Unit ${u.id}: \`examFrom\` names ${from}, which is no earlier unit.`);
  });
  const names = [...allSections().map((l) => l.section.slug), ...practiceChapters().map((c) => practiceSlug(c.chapter))];
  for (const name of twice(names)) say(`The address #${name} is used twice.`);
  for (const name of names) if (!isValidHashName(name) || name !== name.toLowerCase() || viewNames().has(name)) say(`The address #${name} cannot be used.`);
}

function sectionProblems(s: Section, say: Say): void {
  if (!isText(s.title) || !isText(s.ref)) say("The title or the reference is blank.");
  if (!s.blocks.length || !s.questions.length) say("A lesson has text and questions.");
  // A question hangs on a block, a recall question or an exercise by its id alone.
  const ids = [...s.blocks.map((b) => b.id), ...s.questions.map((q) => q.id), ...s.exercises.map((e) => e.id)];
  for (const id of twice(ids)) say(`The id ${id} is used twice.`);
  for (const q of s.questions) {
    if (!/^q-[a-z0-9-]+$/.test(q.id)) say(`The id ${q.id}: a question's begins with "q-".`);
    if (!isText(q.prompt) || !isText(q.answer)) say(`${q.id}: the question or its answer is blank.`);
  }
  for (const b of s.blocks) if (!isText(blockPlainText(b))) say(`${b.id} has nothing to say as text: is its kind (${b.kind}) in a plug-in of the course?`);
  for (const name of twice(blockNames(s.blocks))) say(`Two parts are both called "${name}" on their buttons.`);
  const text = [sectionPlainText({ ...s, blocks: s.blocks.filter((b) => ["p", "h", "list", "example", "tool", "graph"].includes(b.kind)) }), ...s.questions.flatMap((q) => [q.prompt, q.answer])];
  for (const t of text) if (t.split("`").length % 2 !== 1) say("The backticks do not pair up.");
  for (const q of s.questions) if (sectionPlainText(s).includes(q.answer)) say(`${q.id}: its answer stands in the lesson word for word, so the professor would be told it.`);
}

/** What the kit needs of an exercise, whatever its kind. */
function exerciseProblems(ex: Exercise, say: Say): void {
  if (!/^x-[a-z0-9-]+$/.test(ex.id)) say('An id begins with "x-" and has small letters, digits and dashes.');
  if (!isText(ex.title)) say("The title is blank.");
  const hints = isFamily(ex) ? [] : [(ex as { hints?: readonly string[] }).hints];
  for (const h of hints) if (!h || h.length !== 3 || !h.every(isText)) say("It needs three hints.");
  if (isFamily(ex) && !ex.stages.length) say("It has no stages.");
  const how = kindOf(ex).exam;
  if (!how) return;
  const blank = blankAnswer(ex);
  if (blank.kind !== ex.kind) say("Its blank answer in an exam is of another kind.");
  if (isAnswered(blank, ex)) say("Its blank answer in an exam counts as an answer.");
  const text = JSON.stringify(blank);
  if (JSON.stringify(parseAnswer(ex, JSON.parse(text))) !== text) say("Its blank answer does not read back as it was saved.");
  for (const odd of [null, 7, "x", {}, { kind: ex.kind }, { kind: "?" }]) if (JSON.stringify(parseAnswer(ex, odd)) !== text) say(`A saved answer that is not one (${JSON.stringify(odd)}) has to read as a blank one.`);
  if (answerNow(ex, text, Date.now()) !== text) say("An answer saved now is changed when it is read.");
  const g = gradeItem(ex, blank);
  if (g.ok !== false) say("A blank answer in an exam has to count as wrong.");
}

function examProblems(course: CourseDefinition, say: Say): void {
  for (const [id, list] of Object.entries(course.examOnly ?? {})) {
    if (!findSection(id)) say(`The exam-only questions of ${id} belong to no lesson.`);
    for (const ex of list) if (kindOf(ex).exam === undefined) say(`${ex.id} is for exams only, and no exam asks for its kind.`);
  }
  const pool = examPool();
  for (const { exercise: ex } of pool) {
    const how = kindOf(ex).exam!;
    if (!isText(how.prompt(ex))) say(`${ex.id} asks nothing in an exam.`);
    if (!isText(how.model(ex))) say(`${ex.id} has no right answer to show after an exam.`);
  }
  course.units.forEach((u, i) => {
    const own = examPoolOf(u, pool);
    if (!examReady(own, i)) return;
    for (let seed = 1; seed <= 20; seed++) {
      const got = selectExam(own, i, seed);
      if (got.length !== EXAM_SIZE) say(`Exam ${u.id}, seed ${seed}, has ${got.length} questions.`);
      if (twice(got.map((p) => `${p.section}/${p.exercise.id}`)).length) say(`Exam ${u.id}, seed ${seed}, asks a question twice.`);
    }
  });
}

function toolProblems(course: CourseDefinition, say: Say): void {
  const tools = toolsOf(course.units);
  for (const id of twice(tools.map((t) => t.tool.id))) say(`Two tools have the id ${id}.`);
  for (const { tool: t } of tools) if (![t.name, t.shape, t.when, t.gives].every(isText)) say(`The tool ${t.id} has a blank line.`);
  if (tools.length && !course.toolkit) say("There are tools, and no Toolkit page (`toolkit`) to collect them.");
  for (const row of course.toolkit?.claims?.rows ?? []) for (const id of row.tools) if (!tools.some((t) => t.tool.id === id)) say(`The claim ${row.id} names the tool ${id}, which there is not.`);
}

function movedProblems(say: Say): void {
  const m = moved();
  const has = (section: string, id: string, what: "exercises" | "questions") => findSection(section)?.section[what].some((x) => x.id === id) || course_examOnly(section, id);
  for (const what of ["exercises", "questions"] as const) for (const [id, { to }] of Object.entries(m[what])) if (!has(to, id, what)) say(`${id} is said to be in ${to} now, and is not.`);
  for (const to of Object.values(m.blocks)) if (!findSection(to)) say(`A part is said to be in ${to} now, which there is not.`);
  for (const [id, { from }] of Object.entries(m.splitLessons)) if (!findSection(id) || !findSection(from)) say(`The split of ${from} into ${id} names a lesson that there is not.`);
}
const course_examOnly = (section: string, id: string): boolean => examPool().some((p) => p.section === section && p.exercise.id === id);

/** Everything wrong with a course, a sentence each, by the part it is about. Installs the course. */
export function courseProblems(definition: CourseDefinition, validators: readonly Validator[] = []): Record<"units" | "lessons" | "exercises" | "exams" | "tools" | "moved" | "professor", string[]> {
  const course = installCourse(definition);
  const collect = (run: (say: Say) => void): string[] => {
    const out: string[] = [];
    run((x) => out.push(x));
    return out;
  };
  const strange = [...allSections().flatMap((l) => l.section.exercises), ...Object.values(course.examOnly ?? {}).flat()].filter((ex) => !exerciseKinds().some((k) => k.kind === ex.kind));
  // Nothing else can be said of a course some of whose kinds are not known.
  if (strange.length) return { units: [], lessons: [], exercises: strange.map((ex) => `${ex.id}: No plug-in of the course has the kind ${ex.kind}.`), exams: [], tools: [], moved: [], professor: [] };
  const extra = Object.entries(course.examOnly ?? {}).flatMap(([id, list]) => list.map((ex) => ({ id, ex })));
  const all = [...allSections().flatMap((l) => l.section.exercises.map((ex) => ({ id: l.section.id, ex }))), ...extra];
  return {
    units: collect((say) => unitProblems(course, say)),
    lessons: allSections().flatMap(({ section: s }) => [...collect((say) => sectionProblems(s, say)), ...validators.flatMap((v) => v.section?.(s) ?? [])].map((x) => `${s.id}: ${x}`)),
    exercises: [
      ...all.flatMap(({ id, ex }) => [...collect((say) => exerciseProblems(ex, say)), ...validators.flatMap((v) => v.exercise?.(ex) ?? [])].map((x) => `${id} / ${ex.id}: ${x}`)),
      ...course.units.flatMap((u) => u.chapters.flatMap((c) => twice(c.sections.flatMap((s) => [...s.exercises.map((e) => e.id), ...extra.filter((x) => x.id === s.id).map((x) => x.ex.id)])).map((id) => `${c.id}: two exercises have the id ${id}.`))),
    ],
    exams: collect((say) => examProblems(course, say)),
    tools: collect((say) => toolProblems(course, say)),
    moved: collect((say) => movedProblems(say)),
    professor: collect((say) => {
      const p = course.professor;
      if (!p.citeBook[0]?.startsWith("1. ") || !p.citeLesson[0]?.startsWith("1. ") || !p.student[0]?.startsWith("6. ")) say("The lines of the professor's rules 1 and 6 begin with their numbers.");
      const [free] = buildFreeInput({ about: "General", progress: "-", earlier: [], question: "?" });
      if (!free!.content.includes(p.persona[0] ?? "")) say("The professor is not told who they are.");
      for (const { section: s } of allSections()) {
        const [rules] = buildProfessorInput({ passage: { id: s.id, section: s.ref, text: sectionPlainText(s) }, earlier: [], question: "?" });
        if (!rules!.content.includes((p.isBookRef(s.ref) ? p.citeBook : p.citeLesson)[0]!)) say(`${s.id}: the professor is not told what to cite.`);
      }
    }),
  };
}

/** The same as tests for Vitest, one for each part of the course. */
export function courseContract(definition: CourseDefinition, validators: readonly Validator[] = []): void {
  describe(`the course "${definition.title}", as the kit needs it`, () => {
    let found: ReturnType<typeof courseProblems> | undefined;
    it.each(["units", "lessons", "exercises", "exams", "tools", "moved", "professor"] as const)("%s", (part) => {
      found ??= courseProblems(definition, validators);
      expect(found[part]).toEqual([]);
      // The first part checks the whole course, which is slow on a busy machine.
    }, 180_000);
  });
}
