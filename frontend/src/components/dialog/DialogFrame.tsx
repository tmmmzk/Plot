import { faArrowLeft, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { IconButton } from "../ui";
import { isVisibleOverlayElement, trapOverlayTab } from "../../lib/overlay";
import { DialogConfirm } from "./DialogConfirm";
import { useDialogBodyLock, useDialogPresence } from "./dialogPresenceContext";

/** Matches the closing backdrop animation in dialogs.css. */
const CONFIRM_LEAVE_MS = 180;

/** idle → confirming → (keep editing) leaving → idle, or (discard) discarded until the dialog is gone. */
type DiscardState = "idle" | "confirming" | "leaving" | "discarded";

function focusDialogStart(panel: HTMLElement) {
  const preferred = panel.querySelector<HTMLElement>("[data-dialog-initial-focus], [autofocus]");
  const firstField = panel.querySelector<HTMLElement>([
    "input:not(:disabled):not([type='hidden']):not([tabindex='-1']):not([aria-hidden='true'])",
    "select:not(:disabled):not([tabindex='-1']):not([aria-hidden='true'])",
    "textarea:not(:disabled):not([tabindex='-1']):not([aria-hidden='true'])"
  ].join(","));
  const target = preferred && isVisibleOverlayElement(preferred)
    ? preferred
    : firstField && isVisibleOverlayElement(firstField) ? firstField : panel;
  target.focus({ preventScroll: true });
}

/**
 * Inside a `DialogPresence`, `onClose` asks the parent to stop rendering the dialog and the
 * presence plays the exit motion. On its own, the frame plays the motion and then calls `onClose`.
 */
export function DialogFrame({
  backdropClassName = "",
  children,
  className,
  backLabel = "뒤로가기",
  closeDisabled = false,
  dirty = false,
  discardDescription = "변경 내용은 저장되지 않습니다.",
  onBack,
  onClose,
  title
}: {
  backdropClassName?: string;
  children: ReactNode;
  className: string;
  backLabel?: string;
  closeDisabled?: boolean;
  /** Closing now would lose input, so closing asks before discarding it. */
  dirty?: boolean;
  /** What closing would lose, shown in the discard question. */
  discardDescription?: ReactNode;
  onBack?: () => void;
  onClose: () => void;
  title: string;
}) {
  const presence = useDialogPresence();
  const titleId = useId();
  const [closing, setClosing] = useState(false);
  const [stageTransitioning, setStageTransitioning] = useState(false);
  const [discard, setDiscard] = useState<DiscardState>("idle");
  // Asking again while the last question is still leaving mounts a fresh one, which takes focus.
  const [discardQuestion, setDiscardQuestion] = useState(0);
  const closeTimerRef = useRef<number | null>(null);
  const closeRequestedRef = useRef(false);
  const panelRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const discardReturnFocusRef = useRef<HTMLElement | null>(null);
  const previousTitleRef = useRef(title);
  const leaving = presence ? presence.leaving !== null : closing;
  const blocked = leaving || discard === "confirming" || discard === "discarded";
  // A frame keeps the mode it mounted with; presence returns focus itself when the last dialog closes.
  const inPresenceRef = useRef(presence !== null);
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  const finishClose = useCallback(() => {
    if (!closeRequestedRef.current) return;
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
    onClose();
  }, [onClose]);

  const close = useCallback(() => {
    if (presence) {
      onClose();
      return;
    }
    if (closeRequestedRef.current) return;
    closeRequestedRef.current = true;
    setClosing(true);
    closeTimerRef.current = window.setTimeout(finishClose, 240);
  }, [finishClose, onClose, presence]);

  const requestClose = useCallback(() => {
    if (closeDisabled || blocked) return;
    if (dirty) {
      discardReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setDiscard("confirming");
      setDiscardQuestion((count) => count + 1);
      return;
    }
    close();
  }, [blocked, close, closeDisabled, dirty]);

  const requestBack = useCallback(() => {
    if (closeDisabled || blocked) return;
    onBack?.();
  }, [blocked, closeDisabled, onBack]);

  const discardAndClose = useCallback(() => {
    setDiscard("discarded");
    close();
  }, [close]);

  useEffect(() => {
    if (discard !== "leaving") return;
    const timer = window.setTimeout(() => setDiscard("idle"), CONFIRM_LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [discard]);

  useLayoutEffect(() => {
    if (presence && !leaving) presence.setBackdropClassName(backdropClassName);
  }, [backdropClassName, leaving, presence]);

  useEffect(() => {
    if (!presence || leaving) return;
    presence.setBackdropRequest(requestClose);
    return () => presence.setBackdropRequest(null);
  }, [leaving, presence, requestClose]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    const panel = panelRef.current;
    // Keys from a question stacked over this dialog bubble here through the React tree.
    if (!panel || !(event.target instanceof Node) || !panel.contains(event.target)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
      return;
    }
    trapOverlayTab(panel, event);
  }, [requestClose]);

  useLayoutEffect(() => {
    const inPresence = inPresenceRef.current;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (panelRef.current) focusDialogStart(panelRef.current);
    return () => {
      if (inPresence) return;
      const returnTarget = returnFocusRef.current;
      if (returnTarget?.isConnected) returnTarget.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    panel.toggleAttribute("inert", blocked);
    if (discard !== "leaving") return;
    const target = discardReturnFocusRef.current;
    if (target?.isConnected && panel.contains(target)) target.focus({ preventScroll: true });
    else focusDialogStart(panel);
  }, [blocked, discard]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (panel && !blockedRef.current && !panel.contains(document.activeElement)) focusDialogStart(panel);
    const changed = previousTitleRef.current !== title;
    previousTitleRef.current = title;
    if (!changed || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setStageTransitioning(false);
    const frame = window.requestAnimationFrame(() => setStageTransitioning(true));
    return () => window.cancelAnimationFrame(frame);
  }, [title]);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
  }, []);

  useDialogBodyLock(!presence);

  const panel = (
    <section
      aria-hidden={leaving || undefined}
      aria-labelledby={titleId}
      aria-modal={leaving ? undefined : "true"}
      className={`dialogPanel ${className}${stageTransitioning ? " stageTransitioning" : ""}${presence?.leaving === "swap" ? " dialogSwapOut" : ""}`}
      ref={panelRef}
      role="dialog"
      tabIndex={-1}
      onClick={(event) => {
        const target = event.target;
        if (target instanceof Element && panelRef.current?.contains(target) && target.closest("[data-dialog-close]")) requestClose();
      }}
      onKeyDown={handleKeyDown}
      onAnimationEnd={(event) => {
        if (event.currentTarget === event.target && event.animationName === "dialogStageReveal") {
          setStageTransitioning(false);
        }
      }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <header className="dialogHeader">
        {onBack && (
          <IconButton className="dialogBack" disabled={closeDisabled} label={backLabel} onClick={requestBack}>
            <FontAwesomeIcon icon={faArrowLeft} />
          </IconButton>
        )}
        <h2 id={titleId}>{title}</h2>
        <IconButton className="dialogClose" disabled={closeDisabled} label="닫기" onClick={requestClose}>
          <FontAwesomeIcon icon={faXmark} />
        </IconButton>
      </header>
      {children}
      {discard !== "idle" && <DialogConfirm
        key={discardQuestion}
        cancelLabel="계속 편집"
        closing={discard === "leaving" || leaving}
        confirmLabel="닫기"
        description={discardDescription}
        title="저장하지 않고 닫을까요?"
        onCancel={() => setDiscard("leaving")}
        onConfirm={discardAndClose}
      />}
    </section>
  );

  if (presence) return panel;
  return createPortal(
    <div
      className={`modalBackdrop${backdropClassName ? ` ${backdropClassName}` : ""}${closing ? " closing" : ""}`}
      role="presentation"
      onAnimationEnd={(event) => {
        if (closing && event.currentTarget === event.target) finishClose();
      }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        // Focus stays in the dialog when the click opens a question instead of closing.
        event.preventDefault();
        requestClose();
      }}
    >
      {panel}
    </div>,
    document.body
  );
}
