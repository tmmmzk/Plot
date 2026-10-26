import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../../lib/cx";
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
