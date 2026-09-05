import { faArrowLeft, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { IconButton } from "../ui";

let openDialogCount = 0;

const dialogFocusableSelector = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled):not([type='hidden']):not([tabindex='-1'])",
  "select:not(:disabled):not([tabindex='-1'])",
  "textarea:not(:disabled):not([tabindex='-1'])",
  "[tabindex]:not([tabindex='-1'])"
].join(",");

function isVisibleDialogElement(element: HTMLElement) {
  return element.getAttribute("aria-hidden") !== "true" && element.getClientRects().length > 0;
}

function dialogFocusableElements(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(dialogFocusableSelector)).filter(isVisibleDialogElement);
}

function focusDialogStart(panel: HTMLElement) {
  const preferred = panel.querySelector<HTMLElement>("[data-dialog-initial-focus], [autofocus]");
  const firstField = panel.querySelector<HTMLElement>([
    "input:not(:disabled):not([type='hidden']):not([tabindex='-1']):not([aria-hidden='true'])",
    "select:not(:disabled):not([tabindex='-1']):not([aria-hidden='true'])",
    "textarea:not(:disabled):not([tabindex='-1']):not([aria-hidden='true'])"
  ].join(","));
  const target = preferred && isVisibleDialogElement(preferred)
    ? preferred
    : firstField && isVisibleDialogElement(firstField) ? firstField : panel;
  target.focus({ preventScroll: true });
}

export function DialogFrame({
  backdropClassName = "",
  children,
  className,
  backLabel = "뒤로가기",
  onBack,
  onClose,
  title
}: {
  backdropClassName?: string;
  children: ReactNode;
  className: string;
  backLabel?: string;
  onBack?: () => void;
  onClose: () => void;
  title: string;
}) {
  const titleId = useId();
  const [closing, setClosing] = useState(false);
  const [stageTransitioning, setStageTransitioning] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const closeRequestedRef = useRef(false);
  const panelRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const previousTitleRef = useRef(title);

  const finishClose = useCallback(() => {
    if (!closeRequestedRef.current) return;
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
    onClose();
  }, [onClose]);

  const requestClose = useCallback(() => {
    if (closeRequestedRef.current) return;
    closeRequestedRef.current = true;
    setClosing(true);
    closeTimerRef.current = window.setTimeout(finishClose, 240);
  }, [finishClose]);

  const requestBack = useCallback(() => {
    if (closeRequestedRef.current) return;
    onBack?.();
  }, [onBack]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
      return;
    }
    if (event.key !== "Tab") return;

    const panel = panelRef.current;
    if (!panel) return;
    const focusable = dialogFocusableElements(panel);
    if (!focusable.length) {
      event.preventDefault();
      panel.focus({ preventScroll: true });
      return;
    }

    const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
    if (event.shiftKey && activeIndex <= 0) {
      event.preventDefault();
      focusable[focusable.length - 1].focus({ preventScroll: true });
    } else if (!event.shiftKey && (activeIndex < 0 || activeIndex === focusable.length - 1)) {
      event.preventDefault();
      focusable[0].focus({ preventScroll: true });
    }
  }, [requestClose]);

  useLayoutEffect(() => {
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (panelRef.current) focusDialogStart(panelRef.current);
    return () => {
      const returnTarget = returnFocusRef.current;
      if (returnTarget?.isConnected) returnTarget.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) focusDialogStart(panel);
    const changed = previousTitleRef.current !== title;
    previousTitleRef.current = title;
    if (!changed || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setStageTransitioning(false);
    const frame = window.requestAnimationFrame(() => setStageTransitioning(true));
    return () => window.cancelAnimationFrame(frame);
  }, [title]);

  useLayoutEffect(() => {
    const changed = previousTitleRef.current !== title;
    previousTitleRef.current = title;
    const panel = panelRef.current;
    if (!changed || !panel || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    // Keep the contents intact and animate the modal surface as one unit.
    const style = getComputedStyle(panel);
    const animation = panel.animate([
      { opacity: 0.62 },
      { opacity: 1 }
    ], {
      duration: parseFloat(style.getPropertyValue("--motion-control")) || 220,
      easing: style.getPropertyValue("--ease-ui").trim() || "ease-out"
    });
    return () => animation.cancel();
  }, [title]);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
  }, []);

  useEffect(() => {
    openDialogCount += 1;
    document.body.classList.add("dialogOpen");
    if (openDialogCount === 1) {
      document.body.dataset.dialogOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    return () => {
      openDialogCount = Math.max(0, openDialogCount - 1);
      if (openDialogCount === 0) {
        document.body.classList.remove("dialogOpen");
        document.body.style.overflow = document.body.dataset.dialogOverflow ?? "";
        delete document.body.dataset.dialogOverflow;
      }
    };
  }, []);

  return createPortal(
    <div
      className={`modalBackdrop${backdropClassName ? ` ${backdropClassName}` : ""}${closing ? " closing" : ""}`}
      role="presentation"
      onAnimationEnd={(event) => {
        if (closing && event.currentTarget === event.target) finishClose();
      }}
      onMouseDown={requestClose}
    >
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className={`dialogPanel ${className}${stageTransitioning ? " stageTransitioning" : ""}`}
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
        onClick={(event) => {
          const target = event.target;
          if (target instanceof Element && target.closest("[data-dialog-close]")) requestClose();
        }}
        onKeyDown={handleKeyDown}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="dialogHeader">
          {onBack && (
            <IconButton className="dialogBack" label={backLabel} onClick={requestBack}>
              <FontAwesomeIcon icon={faArrowLeft} />
            </IconButton>
          )}
          <h2 id={titleId}>{title}</h2>
          <IconButton className="dialogClose" label="닫기" onClick={requestClose}>
            <FontAwesomeIcon icon={faXmark} />
          </IconButton>
        </header>
        {children}
      </section>
    </div>,
    document.body
  );
}
