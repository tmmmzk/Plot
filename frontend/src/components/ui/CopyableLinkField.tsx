import { faCheck, faCopy } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";

import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { FormField, TextInput } from "./FormField";
import { IconButton } from "./IconButton";
import { Notice } from "./Notice";
import { cx } from "../../lib/cx";
import styles from "./copyable-link-field.module.css";

export function CopyableLinkField({
  copyErrorMessage = "자동으로 복사하지 못했습니다. 위 링크를 선택해 복사해 주세요.",
  disabled = false,
  label,
  onCopied,
  value
}: {
  copyErrorMessage?: string;
  disabled?: boolean;
  label: string;
  onCopied?: () => void;
  value: string;
}) {
  const [copiedValue, setCopiedValue] = useState("");
  const [copyError, setCopyError] = useState<{ value: string; message: string } | null>(null);
  const copied = Boolean(value) && copiedValue === value;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopiedValue(""), 1800);
    return () => window.clearTimeout(timer);
  }, [copied, value]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      setCopyError({ value, message: copyErrorMessage });
      return;
    }
    setCopiedValue(value);
    setCopyError(null);
    onCopied?.();
  };

  return <>
    <FormField label={label}>{(id) => <div className={styles.control}>
      <TextInput
        id={id}
        onFocus={(event) => {
          // Selecting scrolls to the link's end, which sits under the copy button; keep its start in view.
          const input = event.currentTarget;
          input.select();
          requestAnimationFrame(() => { input.scrollLeft = 0; });
        }}
        readOnly
        spellCheck={false}
        value={value}
      />
      <IconButton
        className={cx(styles.copy, copied && styles.copied)}
        disabled={disabled}
        label={copied ? `${label} 복사됨` : `${label} 복사`}
        onClick={() => void copy()}
      >
        <FontAwesomeIcon
          className={styles.icon}
          icon={copied ? faCheck : faCopy}
          key={copied ? "copied" : "copy"}
        />
      </IconButton>
    </div>}</FormField>
    {copyError?.value === value && <Notice state="error">{copyError.message}</Notice>}
  </>;
}
