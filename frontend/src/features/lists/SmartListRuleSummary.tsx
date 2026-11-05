import { useT } from "../../i18n";
import type { SmartListRules } from "../../types/lists";
import { describeSmartListCondition, describeSmartListLimit } from "./smartListRules";
import styles from "./lists.module.css";

export function SmartListRuleSummary({ rules }: { rules: SmartListRules }) {
  const t = useT();
  // Saved rules only hold filled, valid conditions (the server rejects anything else).
  if (!rules.conditions.length && !rules.limit) return null;
  return <ul aria-label="스마트 리스트 조건" className={styles.smartRuleSummary}>
    {rules.conditions.map((condition) => <li key={condition.field}>{describeSmartListCondition(t, condition)}</li>)}
    {rules.limit && <li key="limit">{describeSmartListLimit(rules.limit)}</li>}
  </ul>;
}
