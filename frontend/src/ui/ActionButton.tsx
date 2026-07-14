import type { ButtonHTMLAttributes } from "react";

type ActionButtonSize = "default" | "compact" | "large";

type ActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: ActionButtonSize;
};

const sizeClassNames: Record<ActionButtonSize, string> = {
  default: "",
  compact: "actionButtonCompact",
  large: "actionButtonLarge"
};

export function ActionButton({ className = "", size = "default", type = "button", ...props }: ActionButtonProps) {
  const classes = ["actionButton", sizeClassNames[size], className].filter(Boolean).join(" ");
  return <button className={classes} type={type} {...props} />;
}
