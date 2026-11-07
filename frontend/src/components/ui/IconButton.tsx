import { useT } from "../../i18n";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { LoadingSpinner } from "./LoadingSpinner";
import { cx } from "../../lib/cx";
import styles from "./button.module.css";

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> & {
  children: ReactNode;
  label: string;
  loading?: boolean;
  loadingLabel?: string;
};

export function IconButton({ children, className = "", disabled, label, loading = false, loadingLabel, type = "button", ...props }: IconButtonProps) {
  const t = useT();
  const classes = cx(styles.iconButton, className);
  return (
    <button aria-busy={loading || undefined} aria-label={loading ? loadingLabel ?? t("common.iconButton.loading", { label }) : label} className={classes} data-loading={loading || undefined} disabled={disabled || loading} type={type} {...props}>
      {loading ? <LoadingSpinner className={styles.spinner} /> : children}
    </button>
  );
}
