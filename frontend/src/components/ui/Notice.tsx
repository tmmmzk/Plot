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
