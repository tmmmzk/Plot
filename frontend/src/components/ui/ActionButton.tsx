import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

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

/** A link that looks like an ActionButton, for pages outside the app; it opens in a new tab. */
export function ActionLink({
  children,
  className = "",
  size = "default",
  variant = "secondary",
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; size?: ActionButtonSize; variant?: ActionButtonProps["variant"] }) {
  const classes = ["actionButton", sizeClassNames[size], className].filter(Boolean).join(" ");
  return (
    <a className={classes} data-variant={variant} rel="noreferrer" target="_blank" {...props}>
      <span className="actionButtonContent">{children}</span>
    </a>
  );
}
