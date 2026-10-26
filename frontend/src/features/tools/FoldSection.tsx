import { faChevronDown } from "@fortawesome/free-solid-svg-icons";
import { type ReactNode, useId, useState } from "react";

import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import styles from "./tools.module.css";

/**
 * A titled block that starts open and folds away, used for the works list's groups and the settings. It opens and
 * closes at once rather than through Reveal, whose motion clips the content's rings and shadows.
 */
export function FoldSection({ children, count, title }: { children: ReactNode; count?: number; title: string }) {
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  return (
    <section className={styles.fold}>
      <button aria-controls={bodyId} aria-expanded={open} className={styles.foldHeading} onClick={() => setOpen((current) => !current)} type="button">
        <span>{title}{count !== undefined && <span className={styles.foldCount}>{count}</span>}</span>
        <FontAwesomeIcon className={cx(styles.foldChevron, !open && styles.foldClosed)} icon={faChevronDown} />
      </button>
      <div className={styles.foldBody} hidden={!open} id={bodyId}>{children}</div>
    </section>
  );
}
