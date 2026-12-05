import { faMinus, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useId } from "react";

import { useT } from "../../i18n";
import { IconButton } from "../ui";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import styles from "./crop-zoom-control.module.css";

const zoomStepRatio = 0.25;

export function clampZoom(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

/**
 * The zoom row under a crop surface. The percentage and the button step are
 * relative to `min`, the zoom at which the image just covers the crop area.
 */
export function CropZoomControl({
  disabled,
  max,
  min,
  onChange,
  value
}: {
  disabled: boolean;
  max: number;
  min: number;
  onChange: (update: (current: number) => number) => void;
  value: number;
}) {
  const t = useT();
  const inputId = useId();
  const labelId = useId();
  const step = min * zoomStepRatio;
  const percent = `${Math.round((value / min) * 100)}%`;
  return (
    <div className={styles.zoom}>
      <span id={labelId}>{t("common.artworkCropStage.zoomLabel")}</span>
      <IconButton
        className={styles.button}
        disabled={disabled || value <= min}
        label={t("common.artworkCropStage.zoomOut")}
        onClick={() => onChange((current) => clampZoom(current - step, min, max))}
      >
        <FontAwesomeIcon icon={faMinus} />
      </IconButton>
      <input
        aria-labelledby={labelId}
        aria-valuetext={percent}
        disabled={disabled}
        id={inputId}
        max={max}
        min={min}
        onChange={(event) => {
          const next = Number(event.target.value);
          onChange(() => next);
        }}
        step="0.01"
        type="range"
        value={value}
      />
      <IconButton
        className={styles.button}
        disabled={disabled || value >= max}
        label={t("common.artworkCropStage.zoomIn")}
        onClick={() => onChange((current) => clampZoom(current + step, min, max))}
      >
        <FontAwesomeIcon icon={faPlus} />
      </IconButton>
      <output htmlFor={inputId}>{percent}</output>
    </div>
  );
}
