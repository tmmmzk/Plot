import type { InputHTMLAttributes } from "react";
import { cx } from "../../lib/cx";

type SwitchProps = Omit<InputHTMLAttributes<HTMLInputElement>, "aria-label" | "className" | "role" | "size" | "type"> & {
  className?: string;
  label: string;
};

export function Switch({ className = "", label, ...props }: SwitchProps) {
  const classes = cx("switchControl", className);
  return (
    <label className={classes}>
      <input aria-label={label} role="switch" type="checkbox" {...props} />
      <span aria-hidden="true" className="switchTrack" />
    </label>
  );
}
