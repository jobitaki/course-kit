// The prompt of a proof in stages, where only one of them is asked: in an exam
// and on a review card. Pure functions, no React.

const TO_DO: Record<string, string> = { proves: "Prove", shows: "Show", closes: "Close", builds: "Build" };
/** The prompt of a family of stages, for the one question that an exam makes of it: no word about stages, nor that a result which is given comes from "the last exercise", which in an exam is another one. The words of a pipeline that are called `stage` are code and stay. */
export function forOneQuestion(prompt: string): string {
  return prompt
    .replace(/ ?On the first stage [^.]*\./g, "")
    .replace(/On the last stage you can/g, "You can")
    .replace(/Each stage (proves|shows|closes|builds)/g, (_, verb: string) => TO_DO[verb]!)
    .replace(/every stage proves it/g, "you prove it here")
    .replace(/\bThe result of the last (exercise|lesson)/g, "An earlier result")
    .replace(/\bthe result of the last (exercise|lesson)/g, "an earlier result")
    .replace(/,? (of|from) the last (exercise|lesson)\b/g, "")
    .replace(/, the last exercise,/g, ",")
    .trim();
}

/** The word of a sentence that speaks of the stages of an exercise. A `stage` between backticks is code. */
const OF_STAGES = /\b(?:this|its|each|every|the|which|on|in|at|no|all|first|last|two|second|third|earlier|later|other)(?: \w+)? stages?\b/i;
const upper = (s: string): string => s.slice(0, 1).toUpperCase() + s.slice(1);

/**
 * The prompt for a card about one stage of a proof. A stage with a statement of its own (`own`) is not the one that the prompt is about, so the
 * card asks for its statement, as an exam does. For any other the prompt is that of the first stages: what it says of them is said of this proof,
 * and what it says of the later ones is left out, since it would send the student looking for them.
 */
export function forOneCard(prompt: string, own: boolean): string {
  if (own) return "Prove this statement.";
  return forOneQuestion(prompt)
    .replace(/(,|:) ([^,.:]+) in the first stages?,(?: and)? [^,.:]+ in the last(?: stages?| one)?(?=[.,])/g, "$1 $2")
    .replace(/ in the first stages?,? and [^,.:]+ in the last(?: stages?| one)?(?=[.,])/g, "")
    .replace(/\bIn the first stages?(?=[ :])/g, "Here")
    .replace(/\bThe first (?:\w+ )?stages? (prove|show)s? that /g, "Here you $1 that ")
    .replace(/, and later it is [^.]*(?=\.)/g, "")
    .replace(/\bAt each stage, (\w)/g, (_, c: string) => upper(c))
    .replace(/\bIn (?:each|every) stage(?: here)?,? /g, "Here ")
    .replace(/\bEach stage asks you to prove /g, "Prove ")
    .replace(/\b(Each|Every) stage is a statement of this kind[^.]*\. ?/g, "")
    .replace(/\b(?:Each|Every) stage is /g, "This is ")
    .replace(/\b(?:Each|Every) stage /g, "This proof ")
    .replace(/\b(?:each|every) stage /g, "this proof ")
    // A sentence ends before a space and a capital letter, a quotation mark or code.
    .split(/(?<=[.!?]["”]?) (?=[A-Z`"“])/)
    .filter((s) => !OF_STAGES.test(s.replace(/`[^`]*`/g, "``")))
    .join(" ")
    .trim() || "Prove this statement.";
}
