import type { InputHTMLAttributes } from "react";
import { cx } from "../../lib/cx";
import styles from "./switch.module.css";

type SwitchProps = Omit<InputHTMLAttributes<HTMLInputElement>, "aria-label" | "className" | "role" | "size" | "type"> & {
  className?: string;
  label: string;
};

export function Switch({ className = "", label, ...props }: SwitchProps) {
  return (
    <label className={cx(styles.switch, className)}>
      <input aria-label={label} role="switch" type="checkbox" {...props} />
      <span aria-hidden="true" className={styles.track} />
    </label>
  );
}
