import { useCallback, useEffect, useLayoutEffect, useState } from "react";

/**
 * Whether an element's text is cut off: past its width on one line, or past its height when clamped to
 * several. It is measured again when the content or the element's size changes.
 */
export function useClipped<T extends HTMLElement = HTMLElement>(content: unknown, lines = 1) {
  const [element, setElement] = useState<T | null>(null);
  const [clipped, setClipped] = useState(false);
  const measure = useCallback(() => {
    if (!element) return;
    setClipped(lines > 1
      ? element.scrollHeight > element.clientHeight + 1
      : element.scrollWidth > element.clientWidth + 1);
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
