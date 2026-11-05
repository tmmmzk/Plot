import { useT } from "../../i18n";
import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { faCircleNotch } from "@fortawesome/free-solid-svg-icons";
import { cx } from "../../lib/cx";
import styles from "./spinner.module.css";

export function LoadingSpinner({
  className = "",
  delayed = false,
  inverse = false,
  label
}: {
  className?: string;
  delayed?: boolean;
  /** Over a picture, where the text colour would not show. */
  inverse?: boolean;
  label?: string;
}) {
  const classes = cx(styles.spinner, delayed && styles.delayed, inverse && styles.inverse, className);
  return (
    <span aria-hidden={label ? undefined : true} aria-label={label} className={classes} role={label ? "status" : undefined}>
      <FontAwesomeIcon aria-hidden="true" icon={faCircleNotch} spin />
    </span>
  );
}

/** A spinner centred in the space a section, or with `screen` a whole screen, will take once loaded. */
export function LoadingState({ as: Element = "div", label, screen = false }: { as?: "div" | "main"; label: string; screen?: boolean }) {
  return (
    <Element className={screen ? styles.loadingScreen : styles.loadingSection}>
      <LoadingSpinner label={label} />
    </Element>
  );
}

export function BackgroundRefreshIndicator() {
  const t = useT();
  return (
    <div className={styles.refreshIndicator}>
      <LoadingSpinner label={t("common.loadingSpinner.refreshing")} />
    </div>
  );
}
