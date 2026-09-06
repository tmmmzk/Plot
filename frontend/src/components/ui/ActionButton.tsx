import type { ButtonHTMLAttributes, ReactNode } from "react";

import { LoadingSpinner } from "./LoadingSpinner";

type ActionButtonSize = "default" | "compact" | "large";

type ActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  loading?: boolean;
  loadingLabel?: ReactNode;
  size?: ActionButtonSize;
  variant?: "primary" | "secondary" | "raised" | "danger";
};

const sizeClassNames: Record<ActionButtonSize, string> = {
  default: "",
  compact: "actionButtonCompact",
  large: "actionButtonLarge"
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
  const classes = ["actionButton", sizeClassNames[size], className].filter(Boolean).join(" ");
  return (
    <button aria-busy={loading || undefined} className={classes} data-variant={variant} data-loading={loading || undefined} disabled={disabled || loading} type={type} {...props}>
      {loading && <LoadingSpinner className="actionButtonLoadingSpinner" />}
      <span className="actionButtonContent">{loading && loadingLabel !== undefined ? loadingLabel : children}</span>
    </button>
  );
}
