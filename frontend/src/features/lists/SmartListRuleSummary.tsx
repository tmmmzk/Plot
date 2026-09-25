import { type AnimationEvent, useLayoutEffect, useMemo, useRef } from "react";

import { useLeavingItems } from "../../lib/leavingItems";
import type { SmartListRules } from "../../types/lists";
import { describeSmartListCondition, isSmartListConditionFilled, isSmartListRangeValid } from "./smartListRules";

const widthTiming = { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" } as const;

/** Grows or shrinks to its new width when its label changes, so neighbouring badges slide along. */
function RuleBadge({ entering, label, leaving, onLeft }: {
  entering: boolean;
  label: string;
  leaving: boolean;
  onLeft: () => void;
}) {
  const badgeRef = useRef<HTMLLIElement>(null);
  const widthRef = useRef<number>();
  useLayoutEffect(() => {
    const badge = badgeRef.current;
    if (!badge) return;
    const previous = widthRef.current;
    const next = badge.getBoundingClientRect().width;
    widthRef.current = next;
    if (previous === undefined || Math.abs(previous - next) < 1) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    badge.animate([{ width: `${previous}px` }, { width: `${next}px` }], widthTiming);
  }, [label]);
  const handleAnimationEnd = (event: AnimationEvent<HTMLLIElement>) => {
    if (event.target === event.currentTarget && leaving) onLeft();
  };

  return (
    <li
      aria-hidden={leaving || undefined}
      className={leaving ? "isLeaving" : entering ? "isEntering" : undefined}
      onAnimationEnd={handleAnimationEnd}
      ref={badgeRef}
    >
      <span>{label}</span>
    </li>
  );
}

export function SmartListRuleSummary({ rules }: { rules: SmartListRules }) {
  const applied = useMemo(() => rules.conditions.filter((condition) => (
    isSmartListConditionFilled(condition) && ("values" in condition || isSmartListRangeValid(condition))
  )), [rules.conditions]);
  // Keyed by field: adding or removing a condition animates it in or out, editing its values resizes it.
  const [entries, finishLeaving] = useLeavingItems(applied, (condition) => condition.field);
  if (!entries.length) return null;
  return <ul aria-label="스마트 리스트 조건" className="smartRuleSummary">
    {entries.map(({ entering, item, leaving }) => (
      <RuleBadge
        entering={entering}
        key={item.field}
        label={describeSmartListCondition(item)}
        leaving={leaving}
        onLeft={() => finishLeaving(item.field)}
      />
    ))}
  </ul>;
}
