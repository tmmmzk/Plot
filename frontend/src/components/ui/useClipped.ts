import { useCallback, useEffect, useLayoutEffect, useState } from "react";

/** Whether an element's text is cut off now: past its width on one line, or past its height when clamped to several. */
export function isClipped(element: HTMLElement | null, lines = 1) {
  if (!element) return false;
  return lines > 1 ? element.scrollHeight > element.clientHeight + 1 : element.scrollWidth > element.clientWidth + 1;
}

/**
 * Whether an element's text is cut off, kept as state for a screen that draws something by it, such as a fade and a
 * "more" button. It is measured on every render it is shown in, so a tooltip that only needs it when it opens asks
 * `isClipped` then instead. It is measured again when the content or the element's size changes.
 */
export function useClipped<T extends HTMLElement = HTMLElement>(content: unknown, lines = 1) {
  const [element, setElement] = useState<T | null>(null);
  const [clipped, setClipped] = useState(false);
  const measure = useCallback(() => {
    if (element) setClipped(isClipped(element, lines));
  }, [element, lines]);

  useLayoutEffect(measure, [content, measure]);

  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, measure]);

  return [setElement, clipped] as const;
}
