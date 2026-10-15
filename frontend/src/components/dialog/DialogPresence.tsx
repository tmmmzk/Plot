import { Fragment, isValidElement, type MutableRefObject, type ReactElement, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { type DialogLeaveMode, DialogPresenceContext, useDialogBodyLock } from "./dialogPresenceContext";
import { cx } from "../../lib/cx";
import styles from "./dialog.module.css";

/** Match the closing backdrop and `.panel.swapOut` in dialog.module.css. */
const CLOSE_MS = 180;
const SWAP_MS = 100;

type Leaving = { element: ReactElement; mode: DialogLeaveMode; mountId: number };

/** A dialog stays the same while its component and key do; anything else is another dialog. */
function sameDialog(left: ReactElement, right: ReactElement) {
  return left.type === right.type && left.key === right.key;
}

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
 * backdrop so switching to another dialog does not flash the page. A different component or key
 * replaces the current dialog once it has left. A dialog opened again after a close, even one
 * still leaving, always mounts fresh. The child must be the dialog element itself: a wrapper such
 * as `Suspense` hides which dialog is inside, so put wrappers outside the presence.
 */
export function DialogPresence({ children }: { children?: ReactNode }) {
  const child = isValidElement(children) ? children : null;
  const [previous, setPrevious] = useState(child);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  // Wraps the shown dialog, so a new id remounts it even when the parent reuses its key.
  const [mountId, setMountId] = useState(0);
  if (child !== previous) {
    setPrevious(child);
    if (leaving) {
      // Whatever arrives while a dialog leaves waits for it; only the backdrop's fate changes.
      const mode = child ? "swap" : "close";
      if (leaving.mode !== mode) setLeaving({ ...leaving, mode });
    } else if (previous && (!child || !sameDialog(child, previous))) {
      setLeaving({ element: previous, mode: child ? "swap" : "close", mountId });
    } else if (!previous && child) {
      setMountId(mountId + 1);
    }
  }

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => {
      setLeaving(null);
      setMountId((id) => id + 1);
    }, leaving.mode === "close" ? CLOSE_MS : SWAP_MS);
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
  // The dialog on screen names its backdrop variant; a closing dialog keeps it for its exit motion.
  const [backdropClassName, setBackdropClassName] = useState("");
  const leaveMode = leaving?.mode ?? null;
  const context = useMemo(
    () => ({ leaving: leaveMode, setBackdropClassName, setBackdropRequest }),
    [leaveMode, setBackdropRequest]
  );

  const visible = leaving ? <Fragment key={leaving.mountId}>{leaving.element}</Fragment>
    : child && <Fragment key={mountId}>{child}</Fragment>;
  useDialogBodyLock(visible !== null);
  if (!visible) return null;

  return createPortal(
    <div
      className={cx(styles.backdrop, backdropClassName, closing && styles.closing)}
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
