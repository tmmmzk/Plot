import { useId } from "react";
import { cx } from "../../lib/cx";
import styles from "./slider.module.css";

/** A labelled range input with its current value written beside it. */
export function Slider({
  className = "",
  disabled,
  format = String,
  label,
  max,
  min,
  onChange,
  step = 1,
  value
}: {
  className?: string;
  disabled?: boolean;
  format?: (value: number) => string;
  label: string;
  max: number;
  min: number;
  onChange: (value: number) => void;
  step?: number;
  value: number;
}) {
  const id = useId();
  const text = format(value);
  return (
    <div className={cx(styles.slider, className)}>
      <label htmlFor={id}>{label}</label>
      <output htmlFor={id}>{text}</output>
      <input
        aria-valuetext={text}
        disabled={disabled}
        id={id}
        max={max}
        min={min}
        onChange={(event) => onChange(Number(event.target.value))}
        step={step}
        type="range"
        value={value}
      />
    </div>
  );
}
