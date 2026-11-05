import { useT } from "../../i18n";
import { faCheck, faCopy } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";

import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { IconButton } from "./IconButton";
import { cx } from "../../lib/cx";
import styles from "./copy-button.module.css";

/** Copies `value` and turns into a check for a moment; `onCopyError` says what to do when the browser refuses. */
export function CopyButton({
  className,
  disabled = false,
  label,
  onCopied,
  onCopyError,
  value
}: {
  className?: string;
  disabled?: boolean;
  label: string;
  onCopied?: () => void;
  onCopyError: () => void;
  value: string;
}) {
  const t = useT();
  const [copiedValue, setCopiedValue] = useState("");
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
      onCopyError();
      return;
    }
    setCopiedValue(value);
    onCopied?.();
  };

  return (
    <IconButton
      className={cx(styles.copy, copied && styles.copied, className)}
      disabled={disabled}
      label={copied ? t("common.copyButton.copied", { label }) : t("common.copyButton.copy", { label })}
      onClick={() => void copy()}
    >
      <FontAwesomeIcon
        className={styles.icon}
        icon={copied ? faCheck : faCopy}
        key={copied ? "copied" : "copy"}
      />
    </IconButton>
  );
}
