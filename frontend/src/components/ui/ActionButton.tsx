import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";

import { LoadingSpinner } from "./LoadingSpinner";
import { cx } from "../../lib/cx";
import styles from "./button.module.css";

type ActionButtonSize = "default" | "compact" | "large";

type ActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  loading?: boolean;
  loadingLabel?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
  size?: ActionButtonSize;
  variant?: "primary" | "secondary" | "raised" | "danger" | "text";
};

const sizeClassNames: Record<ActionButtonSize, string> = {
  default: "",
  compact: styles.compact,
  large: styles.large
};

export function ActionButton({
  children,
  className = "",
  disabled,
  loading = false,
  loadingLabel,
  size = "default",
  variant = "secondary",
  type = "button",
  ...props
}: ActionButtonProps) {
  const classes = cx(styles.button, sizeClassNames[size], className);
  return (
    <button aria-busy={loading || undefined} className={classes} data-variant={variant} data-loading={loading || undefined} disabled={disabled || loading} type={type} {...props}>
      {loading && <LoadingSpinner className={styles.spinner} />}
      <span className={styles.content}>{loading && loadingLabel !== undefined ? loadingLabel : children}</span>
    </button>
  );
}

/** A link that looks like an ActionButton, for pages outside the app; it opens in a new tab. */
export function ActionLink({
  children,
  className = "",
  size = "default",
  variant = "secondary",
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; size?: ActionButtonSize; variant?: ActionButtonProps["variant"] }) {
  const classes = cx(styles.button, sizeClassNames[size], className);
  return (
    <a className={classes} data-variant={variant} rel="noreferrer" target="_blank" {...props}>
      <span className={styles.content}>{children}</span>
    </a>
  );
}

/** A row of buttons that wraps on a narrow screen. */
export function ButtonRow({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={cx(styles.buttonRow, className)}>{children}</div>;
}
