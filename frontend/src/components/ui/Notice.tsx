import type { HTMLAttributes, ReactNode } from "react";

import { useT } from "../../i18n";
import { cx } from "../../lib/cx";
import { ActionButton } from "./ActionButton";
import styles from "./notice.module.css";

type NoticeState = "error" | "loading" | "success" | "warning";

type NoticeProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  children: ReactNode;
  state?: NoticeState;
};

export function Notice({ children, className = "", role, state, ...props }: NoticeProps) {
  const resolvedRole = role ?? (state === "error" ? "alert" : state ? "status" : undefined);
  const classes = cx(styles.notice, state && state !== "loading" && styles[state], className);
  return <div className={classes} role={resolvedRole} {...props}>{children}</div>;
}

/**
 * A form's error just above its buttons. The line is kept while empty, so an error that fits on it moves
 * nothing. `--form-error-pull` sets how far it reaches into the gaps around it.
 */
export function FormError({ className = "", message }: { className?: string; message?: string | null }) {
  return (
    <div className={cx(styles.formError, className)}>
      {message && <Notice state="error">{message}</Notice>}
    </div>
  );
}

/**
 * A read that failed: what went wrong, with the button that reads it again beneath. Most screens give way to their
 * loading state as soon as the read starts again, so the button shows no wait of its own; one whose failure stays up
 * beside what it already shows passes `disabled` while it reads, so another click does not start the read over.
 */
export function LoadError({ className, disabled, message, onRetry }: {
  className?: string;
  disabled?: boolean;
  message: ReactNode;
  onRetry: () => void;
}) {
  const t = useT();
  return (
    <div className={cx(styles.loadError, className)}>
      <Notice state="error">{message}</Notice>
      <ActionButton disabled={disabled} onClick={onRetry} size="compact">{t("app.retry")}</ActionButton>
    </div>
  );
}
