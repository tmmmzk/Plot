import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../../lib/cx";

type NoticeState = "error" | "loading" | "success" | "warning";

type NoticeProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  children: ReactNode;
  state?: NoticeState;
};

export function Notice({ children, className = "", role, state, ...props }: NoticeProps) {
  const resolvedRole = role ?? (state === "error" ? "alert" : state ? "status" : undefined);
  const toneClass = state && state !== "loading" ? `notice-${state}` : "";
  const classes = cx("notice", toneClass, className);
  return <div className={classes} role={resolvedRole} {...props}>{children}</div>;
}
