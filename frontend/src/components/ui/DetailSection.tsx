import type { HTMLAttributes } from "react";
import { cx } from "../../lib/cx";
import styles from "./detail-section.module.css";

/** A titled block in a content page, such as the facts or records of a work. */
export function DetailSection({ className = "", ...props }: HTMLAttributes<HTMLElement>) {
  return <section {...props} className={cx(styles.section, className)} />;
}
