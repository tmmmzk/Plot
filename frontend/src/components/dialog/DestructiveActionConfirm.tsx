import type { ReactNode } from "react";

import { ActionButton, Notice } from "../ui";

export function DestructiveActionConfirm({
  cancelLabel = "취소",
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
  return (
    <div className="destructiveActionConfirm">
      <div className="destructiveActionConfirmBody">
        {subject && <p className="destructiveActionConfirmSubject">{subject}</p>}
        <p className="destructiveActionConfirmCopy">{description}</p>
      </div>
      {error && <Notice state="error">{error}</Notice>}
      <div className="destructiveActionConfirmActions">
        <ActionButton data-dialog-close={!onCancel || undefined} data-dialog-initial-focus disabled={loading} onClick={onCancel} size="large">{cancelLabel}</ActionButton>
        <ActionButton variant={confirmVariant} loading={loading} loadingLabel={loadingLabel ?? `${confirmLabel} 중`} onClick={onConfirm} size="large">
          {confirmLabel}
        </ActionButton>
      </div>
    </div>
  );
}
