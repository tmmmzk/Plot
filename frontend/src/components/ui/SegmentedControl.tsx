import type { CSSProperties, ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./segmented-control.module.css";

export function SegmentedControl<T extends string>({
  ariaLabel,
  className = "",
  onChange,
  options,
  value
}: {
  ariaLabel: string;
  className?: string;
  onChange: (value: T) => void;
  options: Array<{ label: ReactNode; value: T }>;
  value: T;
}) {
  const activeIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const style = {
    "--segmented-count": Math.max(options.length, 1),
    "--segmented-index": activeIndex
  } as CSSProperties;

  return (
    <div aria-label={ariaLabel} className={cx(styles.control, className)} role="group" style={style}>
      {options.map((option) => (
        <button
          aria-pressed={value === option.value}
          className={styles.option}
          key={option.value}
          onClick={() => onChange(option.value)}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
