import { type TransitionEvent, useCallback, useEffect, useRef, useState } from "react";

// Longer than the panels' slide, so a closing panel is unmounted even when its transition never ends.
const closeFallbackMs = 380;

/**
 * A panel that slides in over the page. It is mounted closed and opened on the next frame so it can slide in,
 * then focus moves to `focusTarget()`. Closing slides it out and unmounts it, and focus goes back to where it
 * was before the panel opened.
 */
export function useOverlayPanel(focusTarget: () => HTMLElement | null | undefined) {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const latestFocusTarget = useRef(focusTarget);
  latestFocusTarget.current = focusTarget;

  const clearCloseTimer = useCallback(() => {
    if (closeTimer.current === null) return;
    window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }, []);

  const show = useCallback(() => {
    clearCloseTimer();
    if (mounted) {
      setOpen(true);
      return;
    }
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMounted(true);
  }, [clearCloseTimer, mounted]);

  /** With `restoreFocus: false` focus stays where it is, as when another panel takes over. */
  const hide = useCallback(({ restoreFocus = true }: { restoreFocus?: boolean } = {}) => {
    if (!restoreFocus) returnFocus.current = null;
    if (!mounted) return;
    clearCloseTimer();
    setOpen(false);
    closeTimer.current = window.setTimeout(() => {
      setMounted(false);
      closeTimer.current = null;
    }, closeFallbackMs);
  }, [clearCloseTimer, mounted]);

  /** The panel's own transitionend: once it has slid out, unmount it without waiting for the fallback. */
  const onTransitionEnd = (event: TransitionEvent<HTMLElement>) => {
    if (!open && event.currentTarget === event.target && event.propertyName === "transform") {
      clearCloseTimer();
      setMounted(false);
    }
  };

  useEffect(() => {
    if (!mounted) return;
    const frame = window.requestAnimationFrame(() => {
      setOpen(true);
      latestFocusTarget.current()?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mounted]);

  useEffect(() => {
    if (mounted) return;
    const target = returnFocus.current;
    returnFocus.current = null;
    if (!target?.isConnected) return;
    const frame = window.requestAnimationFrame(() => target.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [mounted]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  return { hide, mounted, onTransitionEnd, open, show };
}
