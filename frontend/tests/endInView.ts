import { act } from "@testing-library/react";
import { onTestFinished } from "vitest";

/**
 * Watches for a list's end coming into view, which the test setup never reports: the end is in view from the start, or
 * from when the test calls the function returned, which scrolls to it.
 */
export function endInView(fromStart = true) {
  let inView = fromStart;
  const watching = new Set<{ seen: IntersectionObserverCallback; target: Element }>();
  const Observer = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    private watched?: { seen: IntersectionObserverCallback; target: Element };
    constructor(private readonly seen: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.watched = { seen: this.seen, target };
      watching.add(this.watched);
      this.seen([{ isIntersecting: inView, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    disconnect() { if (this.watched) watching.delete(this.watched); }
  } as unknown as typeof IntersectionObserver;
  onTestFinished(() => { globalThis.IntersectionObserver = Observer; });
  return () => act(() => {
    inView = true;
    for (const { seen, target } of watching) seen([{ isIntersecting: true, target } as IntersectionObserverEntry], {} as IntersectionObserver);
  });
}
