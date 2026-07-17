import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleNotch } from "@fortawesome/free-solid-svg-icons";

export function LoadingSpinner({
  className = "",
  delayed = false,
  label
}: {
  className?: string;
  delayed?: boolean;
  label?: string;
}) {
  const classes = ["loadingSpinner", delayed ? "loadingSpinnerDelayed" : "", className].filter(Boolean).join(" ");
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
