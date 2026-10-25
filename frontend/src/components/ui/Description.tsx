import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./description.module.css";

/** A short muted explanation under a heading or beside a control; a span where a paragraph cannot go, as inside a label. */
export function Description({ as: Element = "p", children, className = "" }: { as?: "p" | "span"; children: ReactNode; className?: string }) {
  return <Element className={cx(styles.description, className)}>{children}</Element>;
}
