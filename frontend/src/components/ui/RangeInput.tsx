export type RangeInputValue = { min: string; max: string };

/** Paired lower/upper bound inputs; an empty side leaves that end of the range open. `unit` follows the upper bound. */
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
  unit,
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
  unit?: string;
  value: RangeInputValue;
}) {
  const numeric = type === "number";
  const inputProps = {
    "aria-invalid": invalid || undefined,
    className: "formControl",
    disabled,
    inputMode: numeric ? (step !== undefined && step < 1 ? "decimal" as const : "numeric" as const) : undefined,
    max: numeric ? max : undefined,
    min: numeric ? min : undefined,
    step: numeric ? step : undefined,
    type
  };
  return (
    <span className={["rangeInput", unit ? "hasUnit" : "", className].filter(Boolean).join(" ")}>
      <input {...inputProps} aria-label={`${ariaLabel} 최소`} placeholder={numeric ? "최소" : undefined} value={value.min} onChange={(event) => onChange({ ...value, min: event.target.value })} />
      <span aria-hidden="true">~</span>
      <input {...inputProps} aria-label={`${ariaLabel} 최대`} placeholder={numeric ? "최대" : undefined} value={value.max} onChange={(event) => onChange({ ...value, max: event.target.value })} />
      {unit && <span>{unit}</span>}
    </span>
  );
}
