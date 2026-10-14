import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { faCircleNotch } from "@fortawesome/free-solid-svg-icons";
import { cx } from "../../lib/cx";

export function LoadingSpinner({
  className = "",
  delayed = false,
  label
}: {
  className?: string;
  delayed?: boolean;
  label?: string;
}) {
  const classes = cx("loadingSpinner", delayed ? "loadingSpinnerDelayed" : "", className);
  return (
    <span aria-hidden={label ? undefined : true} aria-label={label} className={classes} role={label ? "status" : undefined}>
      <FontAwesomeIcon aria-hidden="true" icon={faCircleNotch} spin />
    </span>
  );
}

export function BackgroundRefreshIndicator() {
  return (
    <div className="backgroundRefreshIndicator">
      <LoadingSpinner label="최신 정보로 갱신 중" />
    </div>
  );
}
