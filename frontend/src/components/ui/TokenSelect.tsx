import { useT } from "../../i18n";
import { faXmark } from "@fortawesome/free-solid-svg-icons";

import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { cx } from "../../lib/cx";
import { Select } from "./FormField";
import styles from "./token-select.module.css";

export type TokenSelectOption<T extends string | number> = { label: string; value: T; detail?: string };

/** Adds values from a native select and lists the chosen ones as removable tokens. */
export function TokenSelect<T extends string | number>({
  ariaLabel,
  className = "",
  disabled,
  emptyLabel,
  maxValues,
  missingLabel = String,
  onChange,
  options,
  placeholder,
  values
}: {
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
  emptyLabel: string;
  maxValues?: number;
  /** Label for a chosen value that is no longer among the options. */
  missingLabel?: (value: T) => string;
  onChange: (values: T[]) => void;
  options: Array<TokenSelectOption<T>>;
  placeholder: string;
  values: T[];
}) {
  const t = useT();
  const available = options.filter((option) => !values.includes(option.value));
  const full = maxValues !== undefined && values.length >= maxValues;
  const labelFor = (value: T) => options.find((option) => option.value === value)?.label ?? missingLabel(value);
  return (
    <div className={cx(styles.tokenSelect, className)}>
      <Select
        aria-label={ariaLabel}
        disabled={disabled || full || !available.length}
        onChange={(event) => {
          const option = available.find((candidate) => String(candidate.value) === event.target.value);
          if (option) onChange([...values, option.value]);
        }}
        value=""
      >
        <option value="">{full ? t("common.tokenSelect.maxSelected", { maxValues }) : available.length ? placeholder : emptyLabel}</option>
        {available.map((option) => <option key={option.value} value={option.value}>{option.detail ? `${option.label} · ${option.detail}` : option.label}</option>)}
      </Select>
      {values.length > 0 && <div className={styles.values}>
        {values.map((value) => (
          <button aria-label={t("common.tokenSelect.remove", { value: labelFor(value) })} className={styles.token} disabled={disabled} key={value} onClick={() => onChange(values.filter((item) => item !== value))} type="button">
            <span>{labelFor(value)}</span><FontAwesomeIcon icon={faXmark} />
          </button>
        ))}
      </div>}
    </div>
  );
}
