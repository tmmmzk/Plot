import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./toggle-chip-group.module.css";

/** Multi-select counterpart of SegmentedControl; selected values keep option order. */
export function ToggleChipGroup<T extends string>({
  ariaLabel,
  className = "",
  disabled,
  onChange,
  options,
  values
}: {
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
  onChange: (values: T[]) => void;
  options: Array<{ label: ReactNode; value: T }>;
  values: T[];
}) {
  const toggle = (value: T) => {
    const next = values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
    onChange(options.map((option) => option.value).filter((item) => next.includes(item)));
  };
  return (
    <div aria-label={ariaLabel} className={cx(styles.group, className)} role="group">
      {options.map((option) => (
        <button aria-pressed={values.includes(option.value)} className={styles.chip} disabled={disabled} key={option.value} onClick={() => toggle(option.value)} type="button">
          {option.label}
        </button>
      ))}
    </div>
  );
}
