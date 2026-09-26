import { useEffect, useLayoutEffect, useRef } from "react";

import { useLeavingItems } from "../../lib/leavingItems";
import type { SmartListRules } from "../../types/lists";
import { describeSmartListCondition } from "./smartListRules";

/** Fractional layout width, unaffected by the badge's scale transform. */
function layoutWidth(element: HTMLElement) {
  return Number.parseFloat(window.getComputedStyle(element).width);
}

/**
 * Whether a width transition is still running or waiting out its delay. Only reads what CSS started;
 * comparing widths instead would never settle a badge held narrower by max-width.
 */
function widthMoving(badge: HTMLElement) {
  return badge.getAnimations().some((animation) => animation instanceof CSSTransition && animation.transitionProperty === "width");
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
  badge.style.width = `${start}px`;
  if (from === 0) badge.dataset.hidden = "";
  void badge.offsetWidth; // commit the start frame so the change below transitions
  badge.style.width = `${end}px`;
  if (target === "gone") badge.dataset.hidden = "";
  else delete badge.dataset.hidden;
}

function RuleBadge({ added, label, leaving, onLeft }: {
  added: boolean;
  label: string;
  leaving: boolean;
  onLeft: () => void;
}) {
  const badgeRef = useRef<HTMLLIElement>(null);
  const restingWidth = useRef(0);
  const previous = useRef<{ label: string; leaving: boolean } | null>(null);
  const settleRef = useRef<() => void>(() => undefined);

  // Runs whenever a width transition may be over. Besides its end, that is right after starting one,
  // which may not move at all (same width, or transitions switched off while the theme changes), and
  // on a cancel, which is also sent when a newer transition takes over and then must be waited out.
  // Declared before the effect below so it already sees this render's props.
  useLayoutEffect(() => {
    settleRef.current = () => {
      const badge = badgeRef.current;
      if (!badge || widthMoving(badge)) return;
      if (leaving) {
        onLeft();
        return;
      }
      badge.style.width = "";
      delete badge.dataset.animating;
      restingWidth.current = layoutWidth(badge);
    };
  });

  useLayoutEffect(() => {
    const badge = badgeRef.current;
    if (!badge) return;
    const before = previous.current;
    previous.current = { label, leaving };
    if (!before) {
      restingWidth.current = layoutWidth(badge);
      // Badges present on first render just appear; ones added later grow in from nothing.
      if (!added) return;
      transitionBadge(badge, restingWidth.current, "shown", 0);
    } else if (before.leaving !== leaving) {
      transitionBadge(badge, restingWidth.current, leaving ? "gone" : "shown");
    } else if (before.label !== label && !leaving) {
      transitionBadge(badge, restingWidth.current, "shown");
    } else {
      return;
    }
    settleRef.current();
  }, [added, label, leaving]);

  useEffect(() => {
    const badge = badgeRef.current;
    if (!badge) return;
    // React 18 has no transitioncancel prop.
    const settle = (event: TransitionEvent) => {
      if (event.target === badge && event.propertyName === "width") settleRef.current();
    };
    badge.addEventListener("transitionend", settle);
    badge.addEventListener("transitioncancel", settle);
    return () => {
      badge.removeEventListener("transitionend", settle);
      badge.removeEventListener("transitioncancel", settle);
    };
  }, []);

  return (
    <li aria-hidden={leaving || undefined} className={leaving ? "isLeaving" : undefined} ref={badgeRef}>
      <span>{label}</span>
    </li>
  );
}

export function SmartListRuleSummary({ rules }: { rules: SmartListRules }) {
  // Saved rules only hold filled, valid conditions (the server rejects anything else).
  // Keyed by field: adding or removing a condition animates it in or out, editing its values resizes it.
  const [entries, finishLeaving] = useLeavingItems(rules.conditions, (condition) => condition.field);
  if (!entries.length) return null;
  return <ul aria-label="스마트 리스트 조건" className="smartRuleSummary">
    {entries.map(({ added, item, leaving }) => (
      <RuleBadge
        added={added}
        key={item.field}
        label={describeSmartListCondition(item)}
        leaving={leaving}
        onLeft={() => finishLeaving(item.field)}
      />
    ))}
  </ul>;
}
