import { createContext, useContext, useEffect } from "react";

import { acquireBodyScrollLock } from "../../lib/overlay";

export type DialogLeaveMode = "close" | "swap";

export type DialogPresenceState = {
  /** Set while the dialog plays its exit motion; it stays on screen but takes no input. */
  leaving: DialogLeaveMode | null;
  /** The dialog on screen sets the backdrop's variant class, such as a bottom sheet layout. */
  setBackdropClassName: (className: string) => void;
  /** The shared backdrop calls the registered request when it is clicked. */
  setBackdropRequest: (request: (() => void) | null) => void;
};

export const DialogPresenceContext = createContext<DialogPresenceState | null>(null);

export function useDialogPresence() {
  return useContext(DialogPresenceContext);
}

let openDialogCount = 0;

/** Locks page scroll and marks the body while a dialog layer is on screen. */
export function useDialogBodyLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    openDialogCount += 1;
    document.body.classList.add("dialogOpen");
    const releaseScrollLock = acquireBodyScrollLock();
    return () => {
      releaseScrollLock();
      openDialogCount = Math.max(0, openDialogCount - 1);
      if (openDialogCount === 0) document.body.classList.remove("dialogOpen");
    };
  }, [active]);
}
