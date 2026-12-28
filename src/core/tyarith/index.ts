// Typed arithmetic expressions (textbook, chapter 8): the terms and evaluation of
// chapter 3, unchanged, plus types and the typing relation.
export * from "../arith";
export { Bool, Nat, typeEq, printType, parseType, type Type } from "./types";
export { typeOf, typingRules, typingRulesFor, checkTyping, printTyping, type Typing, type TypingDeriv, type TypeOfResult, type TypingOptions } from "./typing";
// Evaluation as in chapter 3, with the option of a "break the rule" variant.
export { step, classify, evaluate, evalRulesFor, checkStep, checkClaimedStep, explainStuck, type EvalOptions, type Evaluation } from "./eval";
export { TYARITH_VARIANTS, type TyArithVariant } from "./variants";
