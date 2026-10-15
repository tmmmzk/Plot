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

export function BackgroundRefreshIndicator() {
  return (
    <div className={styles.refreshIndicator}>
      <LoadingSpinner label="최신 정보로 갱신 중" />
    </div>
  );
}
