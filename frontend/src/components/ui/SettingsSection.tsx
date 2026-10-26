import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../../lib/cx";
import { Description } from "./Description";
import { Select } from "./FormField";
import styles from "./settings-section.module.css";

type SettingsSectionProps = Omit<HTMLAttributes<HTMLElement>, "title"> & {
  description?: ReactNode;
  headingActions?: ReactNode;
  /** Drops the panel's own padding and surface when the page around it already provides them. */
  plain?: boolean;
  title?: ReactNode;
};

export function SettingsSection({ children, className = "", description, headingActions, plain = false, title, ...props }: SettingsSectionProps) {
  return (
    <section className={cx(styles.section, plain && styles.plain, className)} {...props}>
      {title && (
        <div className={cx(styles.heading, description ? styles.hasDescription : "")}>
          {description ? (
            <div className={styles.headingCopy}>
              <h2>{title}</h2>
              <Description>{description}</Description>
            </div>
          ) : <h2>{title}</h2>}
          {headingActions}
        </div>
      )}
      {children}
    </section>
  );
}

export function SettingsRows({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={cx(styles.rows, className)}>{children}</div>;
}

/** A label on the left and its control on the right; on a phone the control drops below. */
export function SettingsRow({ as: Element = "div", children, className = "", description, label }: {
  as?: "div" | "label";
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  label: string;
}) {
  return (
    <Element className={cx(styles.row, className)}>
      {description ? (
        <span className={styles.rowCopy}>
          <strong className={styles.rowLabel}>{label}</strong>
          <Description as="span">{description}</Description>
        </span>
      ) : <strong className={styles.rowLabel}>{label}</strong>}
      {children}
    </Element>
  );
}

export function SettingsSelectRow({
  description,
  disabled,
  label,
  onChange,
  options,
  value
}: {
  description?: ReactNode;
  disabled?: boolean;
  label: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<readonly [string, string]>;
  value: string;
}) {
  return (
    <SettingsRow as="label" description={description} label={label}>
      <Select className={styles.select} disabled={disabled} onChange={(event) => onChange(event.target.value)} value={value}>
        {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </Select>
    </SettingsRow>
  );
}
