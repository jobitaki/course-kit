// The insides of the calculi plug-in, for tests. See app.ts: not a stable interface.
export { runCheck } from "../src/calculi/check";
export { breakContext, classifyContext, derivationContext, nodeQuote, shortContext, stepContext, typeContext } from "../src/calculi/context";
export { derivationPicture } from "../src/calculi/derivationTex";
export { exploreTerm } from "../src/calculi/explore";
export { type DerivationExercise, blankCount, blanksOf, fillFromSolution, getSolution, hintTarget, hintsFor, maxBlanks, solutionOf, stageHints, stageSolution, stageTree, workedNotes } from "../src/calculi/fading";
export { type StepState, exerciseLang, gradeBreak, gradeClassify, gradeShort, gradeStep, gradeType, parseForVariant, ruleComparison, runText, shortAnswer, stepChoices, withStore } from "../src/calculi/grade";
export { type LangOps, judgmentOps, langOps } from "../src/calculi/lang";
export { lessonLang, ruleInfo } from "../src/calculi/rules";
export { FRESH_STEP, type StepWork, checkStep, classifyView, freshClassify, parseClassifyWork, pickClass, replay, stepCheckView, stepSymbols, stepWords } from "../src/calculi/runs";
export { type EditNode, allPaths, checkTree, countNodes, fitsStage, getNode, isPending, setRule, setText, stackWords, treeOutcome, treePicture } from "../src/calculi/tree";
export { type Check } from "../src/calculi/types";
