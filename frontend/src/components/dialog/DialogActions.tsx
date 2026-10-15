import type { ComponentPropsWithoutRef } from "react";
import { cx } from "../../lib/cx";
import styles from "./dialog.module.css";

/** The row of buttons that ends a dialog; `--dialog-actions-space` sets the gap above it. */
export function DialogActions({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cx(styles.actions, className)} />;
}
