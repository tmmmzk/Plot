import type { ButtonHTMLAttributes, ReactNode } from "react";

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> & {
  children: ReactNode;
  label: string;
};

export function IconButton({ children, className = "", label, type = "button", ...props }: IconButtonProps) {
  const classes = ["iconButton", className].filter(Boolean).join(" ");
  return (
    <button aria-label={label} className={classes} type={type} {...props}>
      {children}
    </button>
  );
}
