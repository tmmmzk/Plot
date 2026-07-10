import { faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { type ReactNode, useEffect, useId } from "react";
import { createPortal } from "react-dom";

let openDialogCount = 0;

export function DialogFrame({
  children,
  className,
  onClose,
  title
}: {
  children: ReactNode;
  className: string;
  onClose: () => void;
  title: string;
}) {
  const titleId = useId();

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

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
    <div className="modalBackdrop" role="presentation" onMouseDown={onClose}>
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className={`dialogPanel ${className}`}
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="dialogHeader">
          <h2 id={titleId}>{title}</h2>
          <button aria-label="닫기" className="dialogClose" onClick={onClose} type="button">
            <FontAwesomeIcon icon={faXmark} />
          </button>
        </header>
        {children}
      </section>
    </div>,
    document.body
  );
}
