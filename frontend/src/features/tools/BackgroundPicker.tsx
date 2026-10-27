import { faEyeDropper } from "@fortawesome/free-solid-svg-icons";
import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { HexColorPicker } from "react-colorful";

import { Popover, TextInput, usePopover } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import styles from "./collage.module.css";

const swatches = [
  { label: "검정", value: "#111111" },
  { label: "먹색", value: "#2b2b2b" },
  { label: "남색", value: "#1c2a44" },
  { label: "버건디", value: "#4a1c24" },
  { label: "숲", value: "#1f3326" },
  { label: "모래", value: "#e9e1d3" },
  { label: "아이보리", value: "#f6f2e9" },
  { label: "흰색", value: "#ffffff" }
];

/** A row of background swatches. The last one opens a colour picker in a popover under the row. */
export function BackgroundPicker({ onChange, value }: { onChange: (value: string) => void; value: string }) {
  const id = useId();
  const popover = usePopover();
  const panelRef = useRef<HTMLDivElement>(null);
  // The settings scroll, so a picker opened near their end scrolls them until it shows whole.
  useEffect(() => {
    if (popover.panel.open) panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [popover.panel.open]);
  const custom = !swatches.some((swatch) => swatch.value === value);
  return (
    <div className={styles.backgroundPicker} {...popover.root}>
      <div aria-labelledby={id} className={styles.swatches} role="group">
        <span className={styles.swatchesLabel} id={id}>색</span>
        {swatches.map((swatch) => (
          <button
            aria-label={swatch.label}
            aria-pressed={swatch.value === value}
            className={styles.swatch}
            key={swatch.value}
            onClick={() => onChange(swatch.value)}
            style={{ "--swatch": swatch.value } as CSSProperties}
            title={swatch.label}
            type="button"
          />
        ))}
        <button
          {...popover.button}
          aria-label="직접 고르기"
          aria-pressed={custom}
          className={cx(styles.swatch, styles.customSwatch)}
          style={{ "--swatch": value } as CSSProperties}
          title="직접 고르기"
        >
          {!custom && <FontAwesomeIcon icon={faEyeDropper} />}
        </button>
      </div>
      {popover.mounted && (
        <Popover className={styles.colorPopover} label="색 직접 고르기" panel={popover.panel} panelRef={panelRef}>
          <HexColorPicker color={value} onChange={onChange} />
          <ColorCodeInput onChange={onChange} value={value} />
        </Popover>
      )}
    </div>
  );
}

/** A colour code field that takes six hex digits, with or without "#", and keeps what is typed until it is whole. */
function ColorCodeInput({ onChange, value }: { onChange: (value: string) => void; value: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextInput
      aria-label="색 코드"
      maxLength={7}
      onBlur={() => setDraft(null)}
      onChange={(event) => {
        setDraft(event.target.value);
        const code = event.target.value.trim().replace(/^#?/, "#");
        if (/^#[0-9a-f]{6}$/i.test(code)) onChange(code.toLowerCase());
      }}
      spellCheck={false}
      value={draft ?? value}
    />
  );
}
