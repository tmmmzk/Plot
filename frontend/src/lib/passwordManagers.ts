/**
 * Asks the common password managers to leave a field alone, for a secret that is not this account's
 * password: an API key, a token, or a password the admin sets for someone else. There is no standard,
 * so each manager has its own attribute, and `autocomplete="off"` alone is ignored for passwords.
 */
export const passwordManagerIgnore = {
  "data-1p-ignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
  "data-lpignore": "true",
  "data-protonpass-ignore": "true"
} as const;
