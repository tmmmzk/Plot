import { useT } from "../../i18n";
import type { ReactNode } from "react";

import { ActionButton, FormError } from "../ui";
import styles from "./dialog.module.css";

export function DestructiveActionConfirm({
  cancelLabel,
  confirmLabel,
  confirmVariant = "danger",
  description,
  error,
  loading,
  loadingLabel,
  onCancel,
  onConfirm,
  subject
}: {
  cancelLabel?: string;
  confirmLabel: string;
  /** Reversible changes that still need a confirmation step use the primary style. */
  confirmVariant?: "danger" | "primary";
  description: ReactNode;
  error?: string;
  loading: boolean;
  loadingLabel?: string;
  onCancel?: () => void;
  onConfirm: () => void;
  subject?: ReactNode;
}) {
  const t = useT();
  if (cancelLabel === undefined) cancelLabel = t("common.destructiveActionConfirm.cancel");
  return (
    <div className={styles.question}>
      <div className={styles.questionBody}>
        {subject && <p className={styles.questionSubject}>{subject}</p>}
        <p className={styles.questionCopy}>{description}</p>
      </div>
      <FormError className={styles.questionError} message={error} />
      <div className={styles.questionActions}>
        <ActionButton className={styles.questionButton} data-dialog-close={!onCancel || undefined} data-dialog-initial-focus disabled={loading} onClick={onCancel} size="large">{cancelLabel}</ActionButton>
        <ActionButton className={styles.questionButton} variant={confirmVariant} loading={loading} loadingLabel={loadingLabel ?? t("common.destructiveActionConfirm.loading", { confirmLabel })} onClick={onConfirm} size="large">
          {confirmLabel}
        </ActionButton>
      </div>
    </div>
  );
}
