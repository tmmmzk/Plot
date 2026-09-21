type ScrollLockState = {
  count: number;
  overflow: string;
};

type TabKeyEvent = {
  key: string;
  shiftKey: boolean;
  preventDefault: () => void;
};

const scrollLocks = new WeakMap<Document, ScrollLockState>();
const focusableSelector = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled):not([type='hidden']):not([tabindex='-1'])",
  "select:not(:disabled):not([tabindex='-1'])",
  "textarea:not(:disabled):not([tabindex='-1'])",
  "[tabindex]:not([tabindex='-1'])"
].join(",");

export function acquireBodyScrollLock(ownerDocument: Document = document) {
  const current = scrollLocks.get(ownerDocument);
  if (current) {
    current.count += 1;
  } else {
    scrollLocks.set(ownerDocument, {
      count: 1,
      overflow: ownerDocument.body.style.overflow
    });
    ownerDocument.body.style.overflow = "hidden";
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const state = scrollLocks.get(ownerDocument);
    if (!state) return;
    state.count -= 1;
    if (state.count > 0) return;
    ownerDocument.body.style.overflow = state.overflow;
    scrollLocks.delete(ownerDocument);
  };
}

export function isVisibleOverlayElement(element: HTMLElement) {
  return element.getAttribute("aria-hidden") !== "true" && element.getClientRects().length > 0;
}

export function overlayFocusableElements(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(focusableSelector)).filter(isVisibleOverlayElement);
}

export function trapOverlayTab(container: HTMLElement, event: TabKeyEvent) {
  if (event.key !== "Tab") return;
  const focusable = overlayFocusableElements(container);
  if (!focusable.length) {
    event.preventDefault();
    container.focus({ preventScroll: true });
    return;
  }

  const activeIndex = focusable.indexOf(container.ownerDocument.activeElement as HTMLElement);
  if (event.shiftKey && activeIndex <= 0) {
    event.preventDefault();
    focusable[focusable.length - 1].focus({ preventScroll: true });
  } else if (!event.shiftKey && (activeIndex < 0 || activeIndex === focusable.length - 1)) {
    event.preventDefault();
    focusable[0].focus({ preventScroll: true });
  }
}
