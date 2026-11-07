import { useT } from "../../i18n";
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { trapOverlayTab } from "../../lib/overlay";
import { DestructiveActionConfirm } from "./DestructiveActionConfirm";
import { cx } from "../../lib/cx";
import styles from "./dialog.module.css";

/** A yes/no question a dialog asks through `DialogFrame`'s `question`. */
export type DialogQuestion = {
  cancelLabel?: string;
  confirmLabel: string;
  confirmVariant?: "danger" | "primary";
  description: ReactNode;
  error?: string;
  /** The confirmed action is running; the question stays and cannot be dismissed. */
  loading?: boolean;
  loadingLabel?: string;
  subject?: ReactNode;
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
};

/**
 * A yes/no question stacked over an open dialog. It is the only layer allowed on top of a dialog:
 * no inputs, one level deep, and Esc or the backdrop picks the safe answer.
 */
export function DialogConfirm({
  cancelLabel,
  closing,
  confirmLabel,
  confirmVariant = "danger",
  description,
  error,
  loading = false,
  loadingLabel,
  onCancel,
  onConfirm,
  returnFocus = true,
  subject,
  title
}: DialogQuestion & {
  closing: boolean;
  /** False when the whole dialog is closing: focus then goes back to what opened the dialog. */
  returnFocus?: boolean;
}) {
  const t = useT();
  if (cancelLabel === undefined) cancelLabel = t("common.dialogConfirm.cancel");
  const titleId = useId();
  const panelRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const dismissible = !closing && !loading;

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const active = document.activeElement;
    // StrictMode runs this again after focus moved in; focus already inside is not where it came from.
    if (active instanceof HTMLElement && !panel?.contains(active)) returnFocusRef.current = active;
    const initial = panel?.querySelector<HTMLElement>("[data-dialog-initial-focus]") ?? panel;
    initial?.focus({ preventScroll: true });
  }, []);

  // A passive effect runs after the dialog below drops `inert`, so focus can land back there.
  useEffect(() => {
    if (!closing || !returnFocus) return;
    const target = returnFocusRef.current;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }, [closing, returnFocus]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (dismissible) onCancel();
      return;
    }
    if (panelRef.current) trapOverlayTab(panelRef.current, event);
  };

  return createPortal(
    <div
      className={cx(styles.backdrop, styles.confirmBackdrop, closing && styles.closing)}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        // Keep the browser from moving focus to the page after focus returns to the dialog.
        event.preventDefault();
        if (dismissible) onCancel();
      }}
    >
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className={cx(styles.panel, styles.compact)}
        ref={panelRef}
        role="alertdialog"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <header className={styles.header}>
          <h2 id={titleId}>{title}</h2>
        </header>
        <DestructiveActionConfirm
          cancelLabel={cancelLabel}
          confirmLabel={confirmLabel}
          confirmVariant={confirmVariant}
          description={description}
          error={error}
          loading={loading}
          loadingLabel={loadingLabel}
          onCancel={closing ? () => undefined : onCancel}
          onConfirm={closing ? () => undefined : onConfirm}
          subject={subject}
        />
      </section>
    </div>,
    document.body
  );
}
