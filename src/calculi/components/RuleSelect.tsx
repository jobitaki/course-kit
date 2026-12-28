import { ruleGroups, type AnyRules } from "../lang";

/** The rule picker: every rule of the table, grouped as the rule table groups them. A native menu, which every device does well. */
export function RuleSelect({
  id,
  rules,
  value,
  onChange,
  label,
  describedBy,
  invalid,
}: {
  id?: string;
  rules: AnyRules;
  value: string;
  onChange: (rule: string) => void;
  label?: string;
  describedBy?: string;
  invalid?: boolean;
}) {
  const groups = ruleGroups(rules);
  return (
    <select id={id} className="rule-select" value={value} aria-label={label} aria-describedby={describedBy} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a rule…</option>
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.rules.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
