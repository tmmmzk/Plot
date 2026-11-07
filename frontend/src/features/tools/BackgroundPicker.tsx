import { useT } from "../../i18n";
import { type CSSProperties, useId } from "react";

import { collageBackgrounds } from "./collageModel";
import styles from "./collage.module.css";

/** A row of background swatches. */
export function BackgroundPicker({ onChange, value }: { onChange: (value: string) => void; value: string }) {
  const t = useT();
  const id = useId();
  return (
    <div aria-labelledby={id} className={styles.swatches} role="group">
      <span className={styles.swatchesLabel} id={id}>{t("tools.background.color")}</span>
      {collageBackgrounds.map((swatch) => (
        <button
          aria-label={t(swatch.label)}
          aria-pressed={swatch.value === value}
          className={styles.swatch}
          key={swatch.value}
          onClick={() => onChange(swatch.value)}
          style={{ "--swatch": swatch.value } as CSSProperties}
          title={t(swatch.label)}
          type="button"
        />
      ))}
    </div>
  );
}
