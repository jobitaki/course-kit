// The course as plain data. No JSX here: lessons are text, and the views decide
// how to show them. Text between backticks is shown as code.
//
// Ids are stable forever. Saved threads and progress refer to section, block
// and question ids, so an id may be retired but never reused or renamed.

/** What a tool works on: what you want, something you know, or either. */
export type Works = "want" | "know" | "either";
/** What a tool may be needed for, as far as the choice of one goes. A plug-in that has tools declares its shapes here. */
export interface Shapes {}
export type Shape = Extract<keyof Shapes, string>;

/**
 * A technique as a named tool: what the student reaches for when what
 * they want, or a fact they know, has a certain shape. A lesson shows it as a
 * card (the `tool` block) and the Toolkit page collects every one of them.
 */
export interface Tool {
  /** Stable, unique in the course: "poke-test". The Toolkit page's address of the card. */
  id: string;
  /** Its name on the card. Where the tool is one move of the proof builder, the move's own title or a shorter form of it. */
  name: string;
  /** Whether the tool starts from what you want, from a fact you know, or from neither (a habit, such as planning). */
  side: "want" | "know" | "any";
  /** The shape that calls for it, to go after "you want" or "you know": "two things at once: `A ∧ B`". */
  shape: string;
  /**
   * The same for the program: the places of a proof at which the Tools panel offers the card first, by what is wanted there and
   * by what is known. Never shown. Left out for a habit, which no shape calls for. See `Shape`.
   */
  on?: {
    readonly want?: readonly Shape[];
    readonly know?: readonly Shape[];
    /** Only in a theory of parties that step or wait, or only in one that has names of variables. */
    readonly within?: "parties" | "names";
  };
  /**
   * True for a card to look things up on, that is no help with the next step: in the proofs of its own lesson the Tools panel
   * lists it after the tools for the place, so that it takes no room from them, unless the result it is about is among the earlier
   * results at hand. In the lesson and the Toolkit it is a card like any other.
   */
  reference?: true;
  /** The rest of "Use it when …", one sentence. */
  when: string;
  /** The rest of "It gives you …", one sentence. */
  gives: string;
  /** The id of the matching move of the proof builder, when there is one. The card shows the move's title as the builder does. */
  move?: string;
  /** What books call it, when they have a name for it: "proof by cases". */
  books?: string;
}

/** What a plug-in may add to an example (declared there): a picture under its text, or claims for a test to confirm. */
export interface ExampleExtras {}
/** What a plug-in may add to a recall question. */
export interface QuestionExtras {}
/** Further kinds of blocks, by their `kind`. A plug-in declares its own and draws them (`BlockKind` in course/plugin.ts). */
export interface BlockKinds {}
export type BlockKindId = keyof BlockKinds;

export type Block = CoreBlock | BlockKinds[keyof BlockKinds];
/** The blocks every course has. */
export type CoreBlock =
  | { id: string; kind: "p"; text: string }
  /** A heading inside a lesson. It stands over the blocks after it. */
  | { id: string; kind: "h"; text: string }
  /** A list of short items in the notation of a paragraph, with numbers when `numbered`. */
  | { id: string; kind: "list"; items: string[]; numbered?: true }
  /** A tool card. Its words go to the professor as text, and to the Toolkit page. */
  | { id: string; kind: "tool"; tool: Tool }
  /**
   * A small picture of a relation: a dot for each node and an arrow for each
   * edge, from the first name of the pair to the second. A pair with the same
   * name twice is a loop. `caption` is shown under the picture and is also its
   * text alternative, so it must say everything the picture shows. `highlight`
   * names nodes to draw with emphasis (a path, the reachable states, an output).
   */
  | { id: string; kind: "graph"; nodes: string[]; edges: [string, string][]; caption: string; highlight?: string[] }
  | ({ id: string; kind: "example"; text: string } & ExampleExtras);

export interface RetrievalQuestion extends QuestionExtras {
  id: string;
  prompt: string;
  /** The model answer, one to three sentences. */
  answer: string;
}

/** The three hints of an exercise, weakest first: what to look at, the rule or idea to use, nearly the next move. */
export type Hints = readonly [string, string, string];

export interface ExerciseBase {
  /** Unique within its chapter, starts with "x-". Saved attempts and threads refer to it. */
  id: string;
  title: string;
  /** Exercises with the same `twin` ask nearly the same thing: an exam never has two of them. */
  twin?: string;
  /** `false` keeps a lesson exercise out of every exam: one that only shows how the builder works, say. */
  exam?: false;
  /** Extra practice: marked as such, and missing from no count until it is done. */
  extra?: true;
}

/**
 * Every kind of exercise the course can use, by its `kind`. The centre of the
 * kit has one, the self-explanation. A plug-in adds its own by declaring them
 * here (`declare module ".../course/types" { interface ExerciseKinds { … } }`)
 * and says how each is shown, judged and asked in its `ExerciseKind`
 * (course/plugin.ts).
 */
export interface ExerciseKinds {
  /** One sentence of the student's own, then a model answer and a self-rating. */
  explain: ExerciseBase & {
    kind: "explain";
    prompt: string;
    answer: string;
    hints: Hints;
    /**
     * Work on the student's own design, such as a worksheet. It has no answer to protect: `answer` says
     * only what a good one looks like. So the professor helps directly, a low rating is no miss, and no exam asks it.
     */
    openDesign?: true;
  };
}
export type Exercise = ExerciseKinds[keyof ExerciseKinds];
export type ExerciseOf<K extends keyof ExerciseKinds> = Extract<Exercise, { kind: K }>;
export type ExerciseKindId = keyof ExerciseKinds;

/**
 * The ideas that exercises lean on and that some lesson has to have taught
 * first. A section lists the ones it teaches; an exercise may only use what
 * its own section or an earlier section of its chapter has taught. Plug-ins
 * declare theirs here.
 */
export interface Concepts {}
export type Concept = Extract<keyof Concepts, string>;

export interface Section {
  /** Stable id, e.g. "unit-a.first.steps". Saved data refers to it. */
  id: string;
  /** The view's hash name: ASCII letters, digits and hyphens. */
  slug: string;
  title: string;
  /**
   * Where the section is in the course's book: "Rosen §1.4". A section that the book has
   * no section for says what it is instead: "Groundwork for chapter 2". The professor is
   * then told not to cite a section. Which is which, the course says (`professor.isBookRef`).
   */
  ref: string;
  blocks: Block[];
  questions: RetrievalQuestion[];
  /** The ideas this section teaches (see `Concept`). */
  teaches?: readonly Concept[];
  /** A lesson that no later one needs: marked as such on the course map and in the lesson, and passed over by "Continue". */
  optional?: true;
  /** The section's practice, shown after its questions and on the chapter's practice page. */
  exercises: Exercise[];
}

/** A section that is planned but not written yet. */
export interface PlannedSection {
  title: string;
  ref: string;
}

export interface Chapter {
  id: string;
  /**
   * The chapter's number in the book. A chapter that is not one of the book's
   * has a number of its own from 101 on, which is never
   * shown: it gives `label` and `practice` instead.
   */
  number: number;
  /** What the chapter is called in headings when it is not a chapter of the book: "Part A". "Chapter <number>" when left out. */
  label?: string;
  /** The hash name of its practice page when it is not a chapter of the book: "p1a-practice". "ch<number>-practice" when left out. */
  practice?: string;
  title: string;
  sections: Section[];
  planned: PlannedSection[];
}

export interface Unit {
  /** Stable id, also the name of the unit's progress document and of its exam document: "unit-a". */
  id: string;
  /** The number on the page and in the exam's address (`#unit4-exam`). */
  number: number;
  title: string;
  chapters: Chapter[];
  /** The part of the course map the unit stands under, a key of the course's `tracks`. The main line of a course has none. */
  track?: string;
  /** One or two sentences under the unit's heading on the course map: what it needs and why it matters. */
  about?: string;
  /**
   * The ids of the earlier units whose questions this unit's exam also draws
   * from. Left out: every earlier unit of the same track. `[]`: the unit's
   * own questions only.
   */
  examFrom?: readonly string[];
}
