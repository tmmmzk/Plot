import { useT } from "../../i18n";
import { faRotateLeft, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import type { ComponentProps } from "react";

import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { TextInput } from "./FormField";
import { IconButton } from "./IconButton";
import { passwordManagerIgnore } from "../../lib/passwordManagers";
import styles from "./password-field.module.css";

/** A secret the server keeps and never sends back, such as an API token. The field stays blank while a stored
 * value is kept, and the placeholder says whether one is: dots while it is kept, `removedPlaceholder` once it
 * will be removed on save. Given `onRemove`, a button at the end removes it, and `onRestore` takes that back. */
export function SecretInput({ disabled, onRemove, onRestore, placeholder, removed = false, removedPlaceholder, stored = false, value, ...props }: Omit<ComponentProps<"input">, "autoComplete" | "type"> & {
  onRemove?: () => void;
  onRestore?: () => void;
  removed?: boolean;
  removedPlaceholder?: string;
  stored?: boolean;
  value: string;
}) {
  const t = useT();
  if (removedPlaceholder === undefined) removedPlaceholder = t("common.secretInput.removedPlaceholder");
  // A typed value replaces the stored one either way, so the button only shows while the field is blank.
  const action = value ? undefined : removed ? onRestore && { icon: faRotateLeft, label: t("common.secretInput.undoRemove"), run: onRestore }
    : stored ? onRemove && { icon: faTrashCan, label: t("common.secretInput.removeStored"), run: onRemove } : undefined;
  const input = <TextInput
    {...props}
    {...passwordManagerIgnore}
    autoComplete="off"
    disabled={disabled}
    placeholder={removed ? removedPlaceholder : stored ? "••••••••" : placeholder}
    type="password"
    value={value}
  />;
  if (!onRemove && !onRestore) return input;
  // The end stays padded while the button comes and goes, so the placeholder never shifts.
  return <span className={styles.input}>
    {input}
    {action && <IconButton className={styles.endButton} disabled={disabled} label={action.label} onClick={action.run} title={action.label}>
      <FontAwesomeIcon icon={action.icon} />
    </IconButton>}
  </span>;
}
