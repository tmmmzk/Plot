export type TooltipPosition = {
  left: number;
  top: number;
};

const viewportMargin = 10;
const anchorGap = 8;

/**
 * Where a tooltip stands for what it points at: over its middle, below it when there is no room above, and kept
 * clear of the screen's edges. Both rectangles are on the screen, as `getBoundingClientRect` gives them.
 */
export function tooltipPosition(anchorRect: DOMRect, tooltipRect: DOMRect): TooltipPosition {
  const left = Math.min(
    window.innerWidth - tooltipRect.width - viewportMargin,
    Math.max(viewportMargin, anchorRect.left + (anchorRect.width - tooltipRect.width) / 2)
  );
  const topPosition = anchorRect.top - tooltipRect.height - anchorGap;
  const bottomPosition = anchorRect.bottom + anchorGap;
  const topFits = topPosition >= viewportMargin;
  const bottomFits = bottomPosition + tooltipRect.height <= window.innerHeight - viewportMargin;
  const top = topFits || !bottomFits
    ? topPosition
    : bottomPosition;
  return {
    left,
    top: Math.max(viewportMargin, Math.min(top, window.innerHeight - tooltipRect.height - viewportMargin))
  };
}
