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
        {available.map((option) => <option key={option.value} value={option.value}>{option.detail ? `${option.label} (${option.detail})` : option.label}</option>)}
      </Select>
      <TokenList disabled={disabled} tokens={values.map((value) => ({ label: labelFor(value), value }))} onRemove={(value) => onChange(values.filter((item) => item !== value))} />
    </div>
  );
}

/** Chosen values as tokens, each removed with a click; nothing when there are none. */
export function TokenList<T extends string | number>({ disabled, onRemove, tokens }: {
  disabled?: boolean;
  onRemove: (value: T) => void;
  tokens: Array<{ label: string; value: T }>;
}) {
  const t = useT();
  if (!tokens.length) return null;
  return (
    <div className={styles.values}>
      {tokens.map(({ label, value }) => (
        <button aria-label={t("common.tokenSelect.remove", { value: label })} className={styles.token} disabled={disabled} key={value} onClick={() => onRemove(value)} type="button">
          <span>{label}</span><FontAwesomeIcon icon={faXmark} />
        </button>
      ))}
    </div>
  );
}
