import { useMemo } from "react";

import { useLeavingItems } from "../../lib/leavingItems";
import type { SmartListRules } from "../../types/lists";
import { describeSmartListCondition, isSmartListConditionFilled, isSmartListRangeValid } from "./smartListRules";

export function SmartListRuleSummary({ rules }: { rules: SmartListRules }) {
  const applied = useMemo(() => rules.conditions.filter((condition) => (
    isSmartListConditionFilled(condition) && ("values" in condition || isSmartListRangeValid(condition))
  )), [rules.conditions]);
  // Keyed by field: adding or removing a condition animates, editing its values only updates the text.
  const [entries, finishLeaving] = useLeavingItems(applied, (condition) => condition.field);
  if (!entries.length) return null;
  return <ul aria-label="스마트 리스트 조건" className="smartRuleSummary">
    {entries.map(({ item, leaving }) => (
      <li
        aria-hidden={leaving || undefined}
        className={leaving ? "isLeaving" : undefined}
        key={item.field}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget && leaving) finishLeaving(item.field);
        }}
      >
        <span>{describeSmartListCondition(item)}</span>
      </li>
    ))}
  </ul>;
}
