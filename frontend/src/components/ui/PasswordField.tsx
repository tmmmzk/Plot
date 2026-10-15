import { faEye, faEyeSlash } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";

import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { FormField } from "./FormField";
import { IconButton } from "./IconButton";

export function PasswordField({
  autoComplete,
  disabled = false,
  label,
  maxLength = 128,
  name,
  onChange,
  value
}: {
  autoComplete: string;
  disabled?: boolean;
  label: string;
  maxLength?: number;
  name: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <FormField className="passwordField" label={label}>{(controlId) =>
      <span className="passwordInput">
        <input
          autoComplete={autoComplete}
          className="formControl"
          disabled={disabled}
          id={controlId}
          maxLength={maxLength}
          name={name}
          onChange={(event) => onChange(event.target.value)}
          required
          type={visible ? "text" : "password"}
          value={value}
        />
        <IconButton
          className="passwordToggle"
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
