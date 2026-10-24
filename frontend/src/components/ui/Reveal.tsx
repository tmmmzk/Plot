import type { ReactNode } from "react";

import { cx } from "../../lib/cx";
import styles from "./reveal.module.css";

/** A region that opens and closes in place; closed, it is out of reach of the pointer, the keyboard and screen readers. */
export function Reveal({ children, className = "", id, open }: {
  children: ReactNode;
  className?: string;
  id?: string;
  open: boolean;
}) {
  return (
    <div aria-hidden={!open} className={cx(styles.reveal, open && styles.isExpanded, className)} id={id} {...(!open ? { inert: "" } : {})}>
      <div className={styles.content}>{children}</div>
    </div>
  );
}
