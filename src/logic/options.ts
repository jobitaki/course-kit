// What a course tells the logic plug-in: the theories its exercises are in.
import type { Theory } from "../core/logic";
import { pluginOptions } from "../course/current";

export interface LogicOptions {
  /** Every theory that an exercise or a result names, by its id. */
  theories: Readonly<Record<string, Theory>>;
}
/** The plug-in's name among those of a course. */
export const LOGIC = "logic";
const all = (): LogicOptions["theories"] => pluginOptions<LogicOptions>(LOGIC)?.theories ?? {};
export const theories = (): Theory[] => Object.values(all());
export const theoryOf = (id: string): Theory | null => (Object.hasOwn(all(), id) ? all()[id]! : null);
