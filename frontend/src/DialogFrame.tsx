import { faArrowLeft, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { IconButton } from "./ui";

let openDialogCount = 0;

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
  const closeTimerRef = useRef<number | null>(null);
  const closeRequestedRef = useRef(false);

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

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && requestClose();
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [requestClose]);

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
        className={`dialogPanel ${className}`}
        role="dialog"
        onClick={(event) => {
          const target = event.target;
          if (target instanceof Element && target.closest("[data-dialog-close]")) requestClose();
        }}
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
