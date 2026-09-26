import type { SmartListRules } from "../../types/lists";
import { describeSmartListCondition } from "./smartListRules";

export function SmartListRuleSummary({ rules }: { rules: SmartListRules }) {
  // Saved rules only hold filled, valid conditions (the server rejects anything else).
  if (!rules.conditions.length) return null;
  return <ul aria-label="스마트 리스트 조건" className="smartRuleSummary">
    {rules.conditions.map((condition) => <li key={condition.field}>{describeSmartListCondition(condition)}</li>)}
  </ul>;
}
