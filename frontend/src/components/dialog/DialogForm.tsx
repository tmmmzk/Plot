import type { ComponentPropsWithoutRef } from "react";
import { cx } from "../../lib/cx";
import styles from "./dialog-form.module.css";

/** A dialog's form: two columns of fields, or one with `single`, and one on a phone either way. */
export function DialogForm({ className, single = false, ...props }: ComponentPropsWithoutRef<"form"> & { single?: boolean }) {
  return <form {...props} className={cx(styles.form, single && styles.single, className)} />;
}

/** The buttons that end a `DialogForm`, across its full width. */
export function DialogFormActions({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cx(styles.actions, className)} />;
}
