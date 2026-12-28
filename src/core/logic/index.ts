export { alphaEq, exactEq, freeVars, freshName, same, subst, substAll, type Formula, type Tm } from "./ast";
export { findProof } from "./auto";
export {
  applyMove,
  checkProof,
  movesThatFit,
  node,
  openProblem,
  pinNames,
  SIMILAR,
  SIMILAR_MOVE,
  wellScoped,
  type Problem,
  type ProblemSpec,
  type ProofNode,
  type ProofReport,
  type Step,
  type StepProblem,
} from "./check";
export { checkCounterexample, describeWorld, findCounterexample, findWorldAgainst, printValue, smallWorlds, World, type Counterexample, type CounterexampleVerdict, type Value } from "./model";
export { MOVES, symbolsToSpellOut, variables, type Field, type FieldKind, type Move, type MoveGroup, type Works } from "./moves";
export type { Notation } from "./notation";
export { badName, parseStatement, parseTerm, type Scope } from "./parse";
export { englishStatement, printStatement, printTerm, showStatement } from "./print";
export { easierLetters } from "./letters";
export { claimInWords, proofParagraphs, proofText, type Paragraph } from "./prose";
export { Work, type Given, type MoveArgs, type Origin, type ProofState } from "./state";
export { slots, type Slot } from "./slots";
export * from "./lambda";
export * from "./theories";
export { whyNotIn } from "./transfer";
export { createTheory, isBuilt, lazyTheory, TheoryError, type Theory, type TheorySpec } from "./theory";
