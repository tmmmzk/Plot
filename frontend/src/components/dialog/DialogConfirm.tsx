import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { trapOverlayTab } from "../../lib/overlay";
import { DestructiveActionConfirm } from "./DestructiveActionConfirm";

/**
 * A yes/no question stacked over an open dialog. It is the only layer allowed on top of a dialog:
 * no inputs, one level deep, and Esc or the backdrop picks the safe answer.
 */
export function DialogConfirm({
  cancelLabel,
  closing,
  confirmLabel,
  description,
  onCancel,
  onConfirm,
  title
}: {
  cancelLabel: string;
  closing: boolean;
  confirmLabel: string;
  description: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
  title: string;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const initial = panel?.querySelector<HTMLElement>("[data-dialog-initial-focus]") ?? panel;
    initial?.focus({ preventScroll: true });
  }, []);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!closing) onCancel();
      return;
    }
    if (panelRef.current) trapOverlayTab(panelRef.current, event);
  };

  return createPortal(
    <div
      className={`modalBackdrop dialogConfirmBackdrop${closing ? " closing" : ""}`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        // Keep the browser from moving focus to the page after focus returns to the dialog.
        event.preventDefault();
        if (!closing) onCancel();
      }}
    >
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className="dialogPanel destructiveActionDialog dialogConfirm"
        ref={panelRef}
        role="alertdialog"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <header className="dialogHeader">
          <h2 id={titleId}>{title}</h2>
        </header>
        <DestructiveActionConfirm
          cancelLabel={cancelLabel}
          confirmLabel={confirmLabel}
          description={description}
          loading={false}
          onCancel={closing ? () => undefined : onCancel}
          onConfirm={closing ? () => undefined : onConfirm}
        />
      </section>
    </div>,
    document.body
  );
}
