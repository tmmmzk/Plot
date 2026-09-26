import { isValidElement, type MutableRefObject, type ReactElement, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { type DialogLeaveMode, DialogPresenceContext, useDialogBodyLock } from "./dialogPresenceContext";

/** Match the closing backdrop and `.dialogPanel.dialogSwapOut` in dialogs.css. */
const CLOSE_MS = 180;
const SWAP_MS = 100;

type Leaving = { element: ReactElement; mode: DialogLeaveMode };

function ReturnFocusCapture({ layerRef, targetRef }: {
  layerRef: MutableRefObject<HTMLElement | null>;
  targetRef: MutableRefObject<HTMLElement | null>;
}) {
  // Rendered before the dialog, so this runs before the dialog moves focus inside. StrictMode
  // runs it again after that, so focus already inside the layer is not the opener.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !layerRef.current?.contains(active)) targetRef.current = active;
  }, [layerRef, targetRef]);
  return null;
}

/**
 * Keeps a dialog on screen for its exit motion after the parent stops rendering it, and owns the
 * backdrop so switching to another dialog does not flash the page. The child needs a key that
 * changes every time a dialog opens; a new key replaces the current dialog once it has left.
 */
export function DialogPresence({ children }: { children?: ReactNode }) {
  const child = isValidElement(children) ? children : null;
  const [previous, setPrevious] = useState(child);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  if (child !== previous) {
    setPrevious(child);
    if (leaving) {
      // Whatever arrives while a dialog leaves waits for it; only the backdrop's fate changes.
      const mode = child ? "swap" : "close";
      if (leaving.mode !== mode) setLeaving({ ...leaving, mode });
    } else if (previous && (!child || child.key !== previous.key)) {
      setLeaving({ element: previous, mode: child ? "swap" : "close" });
    }
  }

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(null), leaving.mode === "close" ? CLOSE_MS : SWAP_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const layerRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const closing = leaving?.mode === "close";
  useLayoutEffect(() => {
    if (!closing) return;
    const target = returnFocusRef.current;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }, [closing]);

  const backdropRequestRef = useRef<(() => void) | null>(null);
  const setBackdropRequest = useCallback((request: (() => void) | null) => {
    backdropRequestRef.current = request;
  }, []);
  const leaveMode = leaving?.mode ?? null;
  const context = useMemo(() => ({ leaving: leaveMode, setBackdropRequest }), [leaveMode, setBackdropRequest]);

  const visible = leaving?.element ?? child;
  useDialogBodyLock(visible !== null);
  if (!visible) return null;

  return createPortal(
    <div
      className={`modalBackdrop${closing ? " closing" : ""}`}
      ref={layerRef}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        // Focus stays in the dialog when the click opens a question instead of closing.
        event.preventDefault();
        backdropRequestRef.current?.();
      }}
    >
      <DialogPresenceContext.Provider value={context}>
        <ReturnFocusCapture layerRef={layerRef} targetRef={returnFocusRef} />
        {visible}
      </DialogPresenceContext.Provider>
    </div>,
    document.body
  );
}
