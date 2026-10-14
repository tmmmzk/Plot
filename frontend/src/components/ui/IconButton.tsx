import type { ButtonHTMLAttributes, ReactNode } from "react";

import { LoadingSpinner } from "./LoadingSpinner";
import { cx } from "../../lib/cx";

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> & {
  children: ReactNode;
  label: string;
  loading?: boolean;
  loadingLabel?: string;
};

export function IconButton({ children, className = "", disabled, label, loading = false, loadingLabel, type = "button", ...props }: IconButtonProps) {
  const classes = cx("iconButton", className);
  return (
    <button aria-busy={loading || undefined} aria-label={loading ? loadingLabel ?? `${label} 중` : label} className={classes} data-loading={loading || undefined} disabled={disabled || loading} type={type} {...props}>
      {loading ? <LoadingSpinner /> : children}
    </button>
  );
}
