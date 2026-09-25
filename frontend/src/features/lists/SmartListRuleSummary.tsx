import { type TransitionEvent, useLayoutEffect, useMemo, useRef } from "react";

import { useLeavingItems } from "../../lib/leavingItems";
import type { SmartListRules } from "../../types/lists";
import { describeSmartListCondition, isSmartListConditionFilled, isSmartListRangeValid } from "./smartListRules";

/** Fractional layout width, unaffected by the badge's scale transform. */
function layoutWidth(element: HTMLElement) {
  return Number.parseFloat(window.getComputedStyle(element).width);
}

/**
 * Starts a CSS width transition from what is on screen to the target, the same way SegmentedControl
 * and the poster pile animate: script only sets the start and end, lists.css owns the timing.
 * A badge at rest has no inline width, so it keeps following its label naturally.
 */
function transitionBadge(badge: HTMLElement, restingWidth: number, target: "shown" | "gone", from?: number) {
  const label = badge.firstElementChild as HTMLElement;
  const start = from ?? (badge.style.width ? layoutWidth(badge) : restingWidth);
  badge.dataset.animating = "";
  const end = target === "gone" ? 0 : layoutWidth(label);
  if (target === "shown" && from === undefined && !badge.dataset.hidden && Math.abs(start - end) < 0.5) {
    // Nothing would transition, so no transitionend would arrive to put the badge back at rest.
    badge.style.width = "";
    delete badge.dataset.animating;
    return;
  }
  badge.style.width = `${start}px`;
  if (from === 0) badge.dataset.hidden = "";
  void badge.offsetWidth; // commit the start frame so the change below transitions
  badge.style.width = `${end}px`;
  if (target === "gone") badge.dataset.hidden = "";
  else delete badge.dataset.hidden;
}

function RuleBadge({ entering, label, leaving, onLeft }: {
  entering: boolean;
  label: string;
  leaving: boolean;
  onLeft: () => void;
}) {
  const badgeRef = useRef<HTMLLIElement>(null);
  const restingWidth = useRef(0);
  const previous = useRef<{ label: string; leaving: boolean } | null>(null);

  useLayoutEffect(() => {
    const badge = badgeRef.current;
    if (!badge) return;
    const before = previous.current;
    previous.current = { label, leaving };
    if (!before) {
      restingWidth.current = layoutWidth(badge);
      // Badges present on first render just appear; ones added later grow in from nothing.
      if (entering) transitionBadge(badge, restingWidth.current, "shown", 0);
    } else if (before.leaving !== leaving) {
      transitionBadge(badge, restingWidth.current, leaving ? "gone" : "shown");
    } else if (before.label !== label && !leaving) {
      transitionBadge(badge, restingWidth.current, "shown");
    }
  }, [entering, label, leaving]);

  const settle = (event: TransitionEvent<HTMLLIElement>) => {
    if (event.target !== event.currentTarget || event.propertyName !== "width") return;
    if (leaving) {
      onLeft();
      return;
    }
    const badge = event.currentTarget;
    badge.style.width = "";
    delete badge.dataset.animating;
    restingWidth.current = layoutWidth(badge);
  };

  return (
    <li aria-hidden={leaving || undefined} className={leaving ? "isLeaving" : undefined} onTransitionEnd={settle} ref={badgeRef}>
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
