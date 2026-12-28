// What a lesson can show of a calculus: a rule, from the core's own rule table, and the derivation of an example.
import { useMemo } from "react";
import { WideMath } from "../../app/components/BlockView";
import { Prose } from "../../app/components/Prose";
import { defineBlock } from "../../course/plugin";
import { derivationPicture } from "../derivationTex";
import { ruleInfo } from "../rules";
import type { DerivationRef } from "../types";
import type { BlockKinds } from "../../course/types";

function Derivation({ of }: { of: DerivationRef }) {
  const picture = useMemo(() => derivationPicture(of.calculus, of.term, of), [of]);
  if (!picture) return null;
  return <WideMath className="derivation" label={picture.words} tex={picture.tex} />;
}
/** The picture under an example that has one. */
export const ExampleDerivation = ({ block }: { block: { derivation?: DerivationRef } }) => block.derivation && <Derivation of={block.derivation} />;

function RuleBlock({ block }: { block: BlockKinds["rule"] }) {
  const info = ruleInfo(block.calculus, block.rule, block.features);
  if (!info) return <p>Rule {block.rule}</p>;
  return (
    <figure className="rule">
      <div className="rule-top">
        <div className="rule-math-wrap">
          <WideMath className="rule-math" label={`Rule ${info.name}.`} tex={info.tex} />
        </div>
        <span className="rule-name">{info.name}</span>
      </div>
      <figcaption className="rule-summary">
        <Prose text={info.summary} />
      </figcaption>
    </figure>
  );
}

export const ruleBlock = defineBlock({
  kind: "rule",
  View: RuleBlock,
  text(b) {
    const info = ruleInfo(b.calculus, b.rule, b.features);
    return info ? `Rule ${info.name} (${info.section}): ${info.summary} In TeX: ${info.tex}` : `Rule ${b.rule}`;
  },
  name: (block) => block.rule,
});
