import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./empty-state.module.css";

/**
 * What a whole screen shows while it has nothing to list: what is missing, where it comes from, and one
 * next step when there is one. An empty section, list or dialog uses a one-line `Notice` instead.
 */
export function EmptyState({
  action,
  className = "",
  description,
  title
}: {
  action?: ReactNode;
  className?: string;
  description?: ReactNode;
  title: ReactNode;
}) {
  return (
    <div className={cx(styles.emptyState, className)}>
      <div className={styles.copy}>
        <strong>{title}</strong>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}
