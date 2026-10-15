import { type ComponentPropsWithoutRef, forwardRef, type HTMLAttributes, type ReactNode, useId } from "react";
import { cx } from "../../lib/cx";
import styles from "./form.module.css";

type FormFieldProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  children: (controlId: string) => ReactNode;
  label: ReactNode;
};

export function FormField({ children, className = "", label, ...props }: FormFieldProps) {
  const controlId = useId();
  return (
    <div className={cx(styles.field, className)} {...props}>
      <label className={styles.label} htmlFor={controlId}>{label}</label>
      {children(controlId)}
    </div>
  );
}

/** Several controls under one label, such as a pair of numbers. */
export function FormFieldGroup({ children, className = "", label }: { children: ReactNode; className?: string; label: ReactNode }) {
  return (
    <fieldset className={cx(styles.field, styles.group, className)}>
      <legend className={styles.label}>{label}</legend>
      {children}
    </fieldset>
  );
}

/** A field label for a heading that is not tied to one control. */
export function FormFieldLabel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={cx(styles.label, className)}>{children}</span>;
}

export const TextInput = forwardRef<HTMLInputElement, ComponentPropsWithoutRef<"input">>(function TextInput({ className, ...props }, ref) {
  return <input {...props} ref={ref} className={cx(styles.control, className)} />;
});

export const Select = forwardRef<HTMLSelectElement, ComponentPropsWithoutRef<"select">>(function Select({ className, ...props }, ref) {
  return <select {...props} ref={ref} className={cx(styles.control, styles.select, className)} />;
});

export const TextArea = forwardRef<HTMLTextAreaElement, ComponentPropsWithoutRef<"textarea">>(function TextArea({ className, ...props }, ref) {
  return <textarea {...props} ref={ref} className={cx(styles.control, styles.textarea, className)} />;
});
