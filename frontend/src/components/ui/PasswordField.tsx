import { faEye, faEyeSlash } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";

import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { FormField, TextInput } from "./FormField";
import { IconButton } from "./IconButton";
import { passwordManagerIgnore } from "../../lib/passwordManagers";
import styles from "./password-field.module.css";

export function PasswordField({
  autoComplete,
  autoFocus = false,
  className,
  disabled = false,
  ignorePasswordManagers = false,
  invalid = false,
  label,
  maxLength = 128,
  name,
  onChange,
  value
}: {
  autoComplete: string;
  autoFocus?: boolean;
  className?: string;
  disabled?: boolean;
  /** For a password that is not this account's own, such as one an admin sets for someone else. */
  ignorePasswordManagers?: boolean;
  /** Draws the field as the one an error below the form is about. */
  invalid?: boolean;
  label: string;
  maxLength?: number;
  name: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <FormField className={className} label={label}>{(controlId) =>
      <span className={styles.input}>
        <TextInput
          aria-invalid={invalid || undefined}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          disabled={disabled}
          id={controlId}
          maxLength={maxLength}
          {...(ignorePasswordManagers ? passwordManagerIgnore : {})}
          name={name}
          onChange={(event) => onChange(event.target.value)}
          required
          type={visible ? "text" : "password"}
          value={value}
        />
        <IconButton
          className={styles.endButton}
          disabled={disabled}
          label={visible ? "비밀번호 숨기기" : "비밀번호 보기"}
          onClick={() => setVisible((current) => !current)}
          title={visible ? "숨기기" : "보기"}
        >
          <FontAwesomeIcon icon={visible ? faEyeSlash : faEye} />
        </IconButton>
      </span>
    }
    </FormField>
  );
}
