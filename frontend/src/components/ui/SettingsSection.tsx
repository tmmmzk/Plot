import { type HTMLAttributes, type ReactNode, useId } from "react";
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
export function SettingsRow({ children, className = "", description, descriptionId, label, labelId }: {
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  /** IDs a control in the row names itself and its description by. */
  descriptionId?: string;
  label: string;
  labelId?: string;
}) {
  return (
    <div className={cx(styles.row, className)}>
      {description ? (
        <span className={styles.rowCopy}>
          <strong className={styles.rowLabel} id={labelId}>{label}</strong>
          <Description as="span" id={descriptionId}>{description}</Description>
        </span>
      ) : <strong className={styles.rowLabel} id={labelId}>{label}</strong>}
      {children}
    </div>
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
  // The row is no label: hovering a label hovers its control, so the select would light up under the row's text.
  const id = useId();
  return (
    <SettingsRow description={description} descriptionId={`${id}-description`} label={label} labelId={`${id}-label`}>
      <Select
        aria-describedby={description ? `${id}-description` : undefined}
        aria-labelledby={`${id}-label`}
        className={styles.select}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </Select>
    </SettingsRow>
  );
}
