import { useT } from "../../i18n";
import { cx } from "../../lib/cx";
import { TextInput } from "./FormField";
import styles from "./range-input.module.css";

export type RangeInputValue = { min: string; max: string };

/** Paired lower/upper bound inputs; an empty side leaves that end of the range open. */
export function RangeInput({
  ariaLabel,
  className = "",
  disabled,
  invalid,
  max,
  min,
  onChange,
  step,
  type = "number",
  value
}: {
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
  invalid?: boolean;
  max?: number;
  min?: number;
  onChange: (value: RangeInputValue) => void;
  step?: number;
  type?: "number" | "date";
  value: RangeInputValue;
}) {
  const t = useT();
  const numeric = type === "number";
  const inputProps = {
    "aria-invalid": invalid || undefined,
    disabled,
    inputMode: numeric ? (step !== undefined && step < 1 ? "decimal" as const : "numeric" as const) : undefined,
    max: numeric ? max : undefined,
    min: numeric ? min : undefined,
    step: numeric ? step : undefined,
    type
  };
  return (
    <span className={cx(styles.range, className)}>
      <TextInput {...inputProps} aria-label={t("common.rangeInput.minimumLabel", { ariaLabel })} placeholder={numeric ? t("common.rangeInput.minimum") : undefined} value={value.min} onChange={(event) => onChange({ ...value, min: event.target.value })} />
      <span aria-hidden="true" className={styles.separator}>{t("common.rangeInput.separator")}</span>
      <TextInput {...inputProps} aria-label={t("common.rangeInput.maximumLabel", { ariaLabel })} placeholder={numeric ? t("common.rangeInput.maximum") : undefined} value={value.max} onChange={(event) => onChange({ ...value, max: event.target.value })} />
    </span>
  );
}
