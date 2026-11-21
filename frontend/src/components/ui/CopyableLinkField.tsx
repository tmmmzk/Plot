import { useT } from "../../i18n";
import { useState } from "react";

import { CopyButton } from "./CopyButton";
import { FormField, TextInput } from "./FormField";
import { Notice } from "./Notice";
import styles from "./copyable-link-field.module.css";

export function CopyableLinkField({
  copyErrorMessage,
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
  const t = useT();
  if (copyErrorMessage === undefined) copyErrorMessage = t("common.copyableLinkField.copyFailed");
  const [copyError, setCopyError] = useState<{ value: string; message: string } | null>(null);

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
      <CopyButton
        className={styles.copy}
        disabled={disabled}
        label={label}
        onCopied={() => {
          setCopyError(null);
          onCopied?.();
        }}
        onCopyError={() => setCopyError({ value, message: copyErrorMessage })}
        value={value}
      />
    </div>}</FormField>
    {copyError?.value === value && <Notice state="error">{copyError.message}</Notice>}
  </>;
}
