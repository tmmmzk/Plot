import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./description.module.css";

/** A short muted explanation under a heading or beside a control. */
export function Description({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={cx(styles.description, className)}>{children}</p>;
}
