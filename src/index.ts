// The kit's front door. What a course needs to say what it is, and to put it
// on a page. The plug-ins have entry points of their own (`/logic`,
// `/calculi`), and so do the tools for tests (`/testing`, `/harness`, `/vite`).
export { mountCourse } from "./mount";
export { defineCourse } from "./course/definition";
export type { CourseDefinition, CourseWords, DesignClaim, PracticeWords, ProfessorWords, ToolkitWords, Track } from "./course/definition";
export type { ChangedStatement, MovedData, Moves, Splits } from "./course/moved";
export type * from "./course/types";

// For a course or a plug-in with a kind of exercise or block of its own.
export { defineBlock, defineKind } from "./course/plugin";
export type { AnswerOf, BlockKind, ExamAnswers, ExamItemProps, ExamSupport, ExerciseKind, ItemGrade, ProfessorSupport, SubjectPlugin, ToolSupport } from "./course/plugin";
export { course, installCourse, useCourse } from "./course/current";
export { useWork, type ExerciseEnv } from "./app/components/exercises/useWork";
export { Choices, HintButton, HintList, SymbolBar, useAskSource, VerdictLine } from "./app/components/exercises/parts";
export { decodeSession, encodeSession, lastCheck, stillRight, type LastCheck } from "./app/exercises/session";
export { outcomeOf, verdictText, type Graded } from "./app/exercises/verdict";
export { draftKeys } from "./app/drafts";
export { Prose } from "./app/components/Prose";
export { Tex } from "./app/components/Tex";
export type { ExerciseContext } from "./professor/prompt";
