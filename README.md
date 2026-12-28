# course-kit

A framework for **self-paced course pages that are one HTML file each**, made to be published as [claude.ai](https://claude.ai) artifacts.
You write the lessons as data and say what your course is called; the kit is everything else:

- **Lessons** of short parts, each with recall questions to answer from memory, and a course map with progress.
- **Exercises** with a checker behind them, three hints each, and a practice page for each chapter.
- **Spaced review** of whatever the student missed (boxes of 1, 3, 7 and 16 days), with a **share for each day** and an end to it. As a
  **short quiz**: Claude writes up to five new questions from the day's cards, multiple choice or a sentence of writing. Or card by card,
  with the real exercises and their checker. And a ten-question **exam** for each unit.
- **What to do now**, for a student who comes back at no fixed times: the course map recommends to review first or to study next, with the
  reason, and welcomes back who has been away for long with a small share.
- **Ask the professor**: the student selects a sentence or taps a "?", and Claude answers beside the text, told about the passage, the
  state of the exercise and the checker's verdict, and told not to give answers away. Answers stay as margin notes. **Office hours** collect
  them and take free questions.
- Seven **color themes**, a focus **timer**, a pinned progress strip, a **contents** panel, saved work on every device. Made for tablet,
  phone and desktop, for touch and for screen readers.
- Optional **plug-ins**: building and writing proofs that are checked move by move (`logic`), and derivations, evaluation steps and types in
  small formal languages (`calculi`). A course that does not register one does not ship it.

It uses three capabilities of the artifact runtime: `sample` (the professor, and the review quiz), `db` (saved work) and `user` (whose work
it is). Without them, in a plain browser for instance, the page still works: nothing is saved, the professor cannot be asked and review is
the cards themselves, and it says so.

React and TypeScript, read as source: the kit has no build step, and your course's Vite builds both. Version 0.x: see
[Limits](#limits) and [Updates](#updates).

## Quick start

You need Node 22.12 or later. In an empty folder (your course's repository):

```sh
npm init -y
npm pkg set type=module scripts.dev=vite scripts.typecheck="tsc --noEmit" scripts.test="vitest run" scripts.build="tsc --noEmit && vite build"
npm install "github:jobitaki/course-kit#$(git ls-remote https://github.com/jobitaki/course-kit refs/heads/main | cut -f1)" react react-dom
npm install --save-dev typescript vite vitest @vitejs/plugin-react vite-plugin-singlefile @types/react @types/react-dom
```

The third line takes the newest commit of the kit and writes that commit into `package.json`, so nothing changes until you want it to
([Updates](#updates)). Then seven files.

`index.html` (the script sets the theme chosen last before anything is drawn; `bread-look` is your `storageKey` and `-look`):

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <script>
      try {
        var kept = JSON.parse(localStorage.getItem("bread-look"));
        if (kept && /^(paper|night|parchment|forest|sky|dusk)$/.test(kept.look)) document.documentElement.setAttribute("data-look", kept.look);
      } catch (e) {}
    </script>
    <title>Bread, step by step</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`src/main.tsx`:

```tsx
import { mountCourse } from "@jobitaki/course-kit";
import { course } from "./course";

mountCourse(course);
```

`src/course.tsx`:

```tsx
import type { CourseDefinition } from "@jobitaki/course-kit";

export const course: CourseDefinition = {
  title: "Bread, step by step",
  storageKey: "bread", // saved work goes under data/users/<uid>/bread. Never change it.
  units: [
    {
      id: "bake",
      number: 1,
      title: "Flour",
      chapters: [
        {
          id: "bake.flour",
          number: 1,
          title: "Grain",
          planned: [],
          sections: [
            {
              id: "bake.flour.what",
              slug: "flour",
              title: "What flour is",
              ref: "Handbook, page 12",
              blocks: [{ id: "grain", kind: "p", text: "Flour is ground grain. What matters is *gluten*: strands that hold gas." }],
              questions: [{ id: "q-strands", prompt: "What do the strands hold?", answer: "The gas that makes it rise." }],
              exercises: [
                {
                  id: "x-own-words",
                  kind: "explain",
                  title: "In your own words",
                  prompt: "Why is cake flour a poor choice for bread?",
                  answer: "It has little gluten, so the gas escapes.",
                  hints: ["Look at the first paragraph.", "Think of the gas.", "Little gluten means that the gas …"],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  words: {
    lede: "A short course on bread.",
    practice: { lesson: "Now use it. Every exercise has three hints.", checks: "each answer" },
  },
  professor: {
    persona: ["You are a baker who answers a student's questions.", "Follow these rules on every answer."],
    citeBook: ["1. Name the page of the handbook that the answer rests on."],
    citeLesson: ["1. This lesson is not in the handbook: name the lesson, and no page."],
    isBookRef: (ref) => ref.startsWith("Handbook"),
    student: ["6. The student has never baked. Use everyday words."],
    signs: "(½ °C)",
    course: ["The student's progress:"],
  },
};
```

`vite.config.ts`:

```ts
import { courseConfig } from "@jobitaki/course-kit/vite";
import { defineConfig } from "vitest/config";

export default defineConfig(courseConfig({ test: { include: ["tests/**/*.test.ts"], setupFiles: ["tests/setup.ts"] } }));
```

`tsconfig.json` (the kit's sources are checked along with yours, so these settings are needed; stricter ones may complain about the kit):

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noUnusedLocals": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "skipLibCheck": true,
    "isolatedModules": true,
    "types": ["vite/client"]
  },
  "include": ["src", "tests", "vite.config.ts"]
}
```

`tests/setup.ts` (what `mountCourse` does on a page, for the tests):

```ts
import { installCourse } from "@jobitaki/course-kit";
import { course } from "../src/course";

installCourse(course);
```

`tests/contract.test.ts` (what the kit needs of any course, checked on yours):

```ts
import { courseContract } from "@jobitaki/course-kit/testing";
import { course } from "../src/course";

courseContract(course);
```

Then:

```sh
npm run dev    # the page while you write
npm test       # the contract tests
npm run build  # typecheck, then one file: dist/index.html
```

Add a `.gitignore` with `node_modules` and `dist`, and commit `package-lock.json`: it pins the exact version of everything.

### Publishing

`dist/index.html` is the whole page, about 1 MB, fonts included; it asks the network for nothing. Give that file to Claude with a request such as:

> Publish `dist/index.html` as an artifact, and declare the capabilities `sample`, `db` and `user` for it.

The declaration is `{ "sample": {}, "db": {}, "user": {} }`. No rules are needed for the database: everything is saved under
`data/users/<uid>/<storageKey>/`, which the runtime keeps private to each reader. A question to the professor counts towards the usage of
the reader who asks it. To update the page, build again and publish the new file **to the same artifact**: a new artifact has an empty
database.

## Writing a course

Everything the kit is told is one `CourseDefinition`; [`src/course/definition.ts`](src/course/definition.ts) and
[`src/course/types.ts`](src/course/types.ts) say what each field means. [`fixture/course.tsx`](fixture/course.tsx) is a small complete course.

### Lessons

A unit has chapters, a chapter has sections, and a section is a lesson: `blocks` (paragraphs, headings, lists, examples, tool cards, small
graphs), `questions` and `exercises`. Text is plain, with `` `code` `` and `*a term*` in italics (an asterisk that stands alone stays one). For a long course keep each lesson in a
file of its own and collect them in `units`.

- **Ids are for ever.** Saved work, review cards and questions refer to them. An exercise that goes to another lesson is named in `moved`.
- `planned` lists lessons still to come; the map shows them.
- `examOnly` holds questions that only an exam asks. A unit has an exam once it can fill ten questions.
- `tracks` split the map into parts; `toolkit` adds a page that collects the `tool` cards of all lessons.

### Review

Nothing has to be said about review. What a course may set, all of it optional, with the defaults:

```ts
review: {
  dailyLimit: 10,    // points a day, until the student chooses: a card is one, a heavy one two; null for no limit
  minutes: {},       // minutes a card takes, by kind of exercise, and for "question", "thread" and "quiz" (one question)
  awayDays: 7,       // away this long: review is recommended before the next lesson
  welcomeDays: 14,   // away this long: "Welcome back", with a small share
  welcomeLimit: 5,   // and how small it is
}
```

- **The day's share** is the cards that are due for longest, up to the limit, with one heavy card at most for every five points. It only
  selects: no card and no date changes with it, and the rest comes up on later days. [`src/app/share.ts`](src/app/share.ts) has the rules.
- **The recommendation** is worked out from saved data alone, in [`src/app/advice.ts`](src/app/advice.ts): review first when at least half the
  limit is left for today, when a card is overdue by more than twice its interval, or after `awayDays`; the lesson first when no more than
  a quarter is left; either in between.
- **Minutes** go by the student's own times once a kind has been timed three times.
- **A right answer in a quiz** moves its card up a box. A wrong one costs nothing, since Claude wrote the question: the card stays due, and is
  met again as itself. A question can be skipped or said to be wrong, which leaves the card as it was.

### Kinds of exercise

The kit has one kind of its own, `explain` (write an answer, compare, rate yourself). Every other is a plug-in, and a course can bring its
own. [`fixture/pick.tsx`](fixture/pick.tsx), "pick one of several answers", is a complete example in one file, made from the front door alone:

1. Declare the data of an exercise, and the answer that an exam saves:

   ```ts
   declare module "@jobitaki/course-kit/types" {
     interface ExerciseKinds {
       pick: ExerciseBase & { kind: "pick"; prompt: string; options: readonly { text: string; why?: string }[]; hints: Hints };
     }
   }
   declare module "@jobitaki/course-kit/plugin" {
     interface ExamAnswers {
       pick: { kind: "pick"; at: string };
     }
   }
   ```
2. Write the checker: a pure function from an answer to `{ ok, message, pending? }`.
3. Write the component. `useWork` keeps the work, the tries, the hints and the misses. `useAskSource` tells the professor about the exercise:
   its state, the verdict, and the model answer once it is finished.
4. Say how an exam asks it (`exam`), or leave that out, and none does. A review quiz asks about what an exam can ask, in the same words. Say
   `quiz: false` where the answer is built and only the checker can judge it: such a card is always reviewed as itself. `heavy: true` is for a
   kind that takes long (a day of review has few of them), and `minutes` says how long one takes. A kind that comes in stages (`family`) is
   given the one stage that is due when a card shows it: its component gets an exercise with a single stage, and `env.once`.
5. Put it into a plug-in, `{ id: "pick", kinds: [defineKind({ … })] }`, and that into the course's `plugins`.

The rest follows: practice pages, review cards, exams, office hours, saved work. A plug-in may also bring kinds of blocks (`blocks`, declared in
`BlockKinds`), knowledge of tools, and rules for the professor: see [`src/course/plugin.ts`](src/course/plugin.ts).

### The two plug-ins

```tsx
import { calculi } from "@jobitaki/course-kit/calculi";
import { logic } from "@jobitaki/course-kit/logic";
import { THEORIES } from "@jobitaki/course-kit/logic/engine";

plugins: [calculi(), logic({ theories: THEORIES })],
```

`logic` brings `proof` (built move by move, in stages that fade from worked to blank), `counterexample` (true or false, with a case) and
`written` (in the student's own words, beside a checked proof). `createTheory` in `/logic/engine` makes theories of your own. `calculi`
brings `derivation`, `step`, `classify`, `type`, `break` (find what a changed rule breaks) and `short`, for arithmetic, the lambda calculus
and simple types with extensions and references. [`fixture/full.tsx`](fixture/full.tsx) has an exercise of each kind.

## Entry points

| Import | What it is |
| --- | --- |
| `@jobitaki/course-kit` | `mountCourse`, `installCourse`, the types of a course, and the parts a kind of exercise is made of |
| `…/types`, `…/plugin` | the modules to add to with `declare module` (what they export comes from the front door as well) |
| `…/logic`, `…/calculi` | the plug-ins |
| `…/logic/engine`, `…/calculi/engine` | their engines without a page: parsers, checkers, evaluators, theories |
| `…/testing` | the contract tests |
| `…/logic/testing`, `…/calculi/testing` | what they check besides, for a course with the plug-in |
| `…/harness` | browser checks |
| `…/vite` | the settings for Vite and Vitest |
| `…/testing/app`, `…/testing/logic`, `…/testing/calculi`, `…/testing/samples`, `…/testing/boundary` | the kit's insides, sample proofs, and the kit's files as text, for tests. **Not stable.** |

## Testing a course

**Contract tests** hold: ids and addresses that are unique and allowed, hints, answers that the professor would be shown too early, blank exam
answers that read back and count as wrong, exams that can be drawn, tools and claims that exist, moves that lead somewhere, and the
professor's rules. A course with a plug-in gives its validator along, which checks for example that every stored proof is one:

```ts
import { calculiValidator } from "@jobitaki/course-kit/calculi/testing";
import { logicValidator } from "@jobitaki/course-kit/logic/testing";

courseContract(course, [logicValidator, calculiValidator]);
```

**The browser harness** runs the built page in Chromium with a stand-in for the artifact runtime. It needs `npm install --save-dev playwright`
and `npx playwright install chromium`. This walks through every lesson, practice page, exam and review card at several widths, and fails on
anything that sticks out of its box and on any error of the page:

`scripts/e2e.mjs`:

```js
import { check, insideUnit, launch, loadCourse, servePage } from "@jobitaki/course-kit/harness";

const { url, close } = await servePage("dist");
const { browser, errors, open } = await launch({ url });
const { course, units, load, close: closeCourse } = await loadCourse(); // src/course.tsx, read by your own Vite
const { examPoolOf, examReady, examSlug, practiceSlug } = await load("@jobitaki/course-kit/testing/app");
for (const [i, unit] of units.entries()) {
  const examName = examReady(examPoolOf(unit), i) ? examSlug(unit) : null;
  await insideUnit({ open, check, unit, examName, practiceName: practiceSlug, storageKey: course.storageKey });
}
check(errors.length === 0, errors.join("\n"));
await browser.close();
await closeCourse();
close();
```

```sh
npm run build && node scripts/e2e.mjs
```

- `open(mode, options)` gives a page of its own. The modes try what a page may meet: `"ok"`, `"null"` (no capability), `"slow"`, `"fail"`, …
- `launch({ url, answers })` says what Claude answers: `usual` and `long` for the professor, and `quiz` (JSON text) for a review quiz. Without
  `quiz` a quiz cannot be written, and the page offers the cards themselves.
- `insideUnit` takes `work` and `fill` for kinds that need more than text in the fields and a press on Check.
- `loadSource()` reads TypeScript modules, yours or the kit's, without a course: Node by itself takes no TypeScript from `node_modules`.
- `runParts({ parts, script })` runs the parts of a long check side by side.

Three globals that nothing but a test sets: `__courseTestUnits` (more units), `__courseToday`, `__courseFault`.

## Updates

A course names one commit of the kit's `main`. When `main` moves on, a pull request in each course names the new commit, and says how the
course's own checks went on it. A small workflow opens it, which looks once a day and needs no key:

```sh
mkdir -p .github/workflows
cp node_modules/@jobitaki/course-kit/docs/follow-kit.yml .github/workflows/
```

[docs/updating-courses.md](docs/updating-courses.md) has the one setting it needs, and the rest: merging by itself, telling the courses at once,
tags. Publishing the updated page stays a separate step, by hand.

## Limits

- **English only.** "Unit", "Chapter", "Exam", "Toolkit" and "Office hours" are the kit's words. `Chapter.label` renames a chapter.
- **Exams have ten questions**, three of them from earlier units where there are any. **Every exercise has three hints.**
- **A review quiz is written by Claude and checked by no one.** Its questions rest on the card's own answer and its lesson, and a
  multiple-choice answer is judged by what Claude marked as right, so a question can be poorly put or, rarely, wrong. That is why a wrong answer costs
  nothing and each question can be reported. A card whose answer is built and checked (`quiz: false`) is never quizzed.
- **`calculi` follows one textbook**: its rules carry section and figure numbers of that book ("§3.5"), which lessons and the professor show.
  A course on another book cannot change them yet.
- **The engine of `logic` ships theories** about arithmetic expressions and the lambda calculus beside those on logic, numbers and sets.
- **The professor's rules on hints** speak of "derivation", "premise" and "side condition", words of a course on formal systems.
- **The Toolkit** sorts tools by what one wants and what one knows, which suits proofs best.
- **`logic` guesses what a theory is about** when it orders tools: one with states and steps, or with a predicate named `waitsfor`, counts as one
  about parties that run side by side.
- **The theme's storage key stands twice**: in the definition and in `index.html`.
- **`styles.css` is one file**, with the styles of both plug-ins in it, and every page carries them.
- **One page has one course.**
- **Some of the kit's code is tested only by a course that uses it**, on real content: parts of exams, review, office hours, the prompt, routing,
  the timer. This repository's own tests see less of these.
- **It rests on the artifact runtime** as it is today (`window.claude.use`), and on current major versions of React, Vite and TypeScript.

## Working on the kit

```sh
npm ci
npm run typecheck
npm test
npx playwright install chromium   # once
npm run e2e                       # both fixture courses, built and tried in a browser
npm run check                     # all three
```

Every push to `main` goes on to the courses. Before one: `npm run check`, and
[one real course on your copy](docs/updating-courses.md#before-you-push-to-main).

`src/app`, `src/course`, `src/professor` and `src/platform` are the centre, which knows no plug-in; `src/logic` and `src/calculi` are the
plug-ins; `src/core` holds their engines, without React. `tests/boundary.test.ts` holds that, and that the kit imports nothing but packages
and names no course. `tests/package.test.ts` holds that every entry point is shipped and that nothing private is in the files.

`package.json` has no `prepare` or `build` script on purpose: with one, npm would install all devDependencies in every course that installs
the kit from GitHub.

## Licence

[MIT](LICENSE). Nothing of others is copied into this repository. A built page contains [KaTeX](https://katex.org) (MIT) with its fonts, and the
typefaces [Literata](https://github.com/googlefonts/literata) and [Atkinson Hyperlegible Mono](https://www.brailleinstitute.org/freefont/)
(both SIL Open Font License 1.1), which come as
npm dependencies, and React (MIT).
