/** Refusals the server names by code (`ApiError` in the backend), keyed by the code as sent; `{name}` places take its params.
 * A test keeps these the same as the codes the backend raises. */
export const apiErrors = {
  contract_mismatch: "새 버전이 배포되었습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.",
  csrf_failed: "보안 인증에 실패했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요",

  // Sign-up and sign-in.
  registration_closed: "현재는 새 계정을 만들 수 없습니다",
  login_failed: "이메일 또는 비밀번호가 올바르지 않습니다",
  login_identifier_too_long: "로그인 식별자는 {max_length}자 이하로 입력해 주세요",
  too_many_login_attempts: "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요",
  login_challenge_expired: "로그인 인증 시간이 만료되었습니다. 다시 로그인해 주세요",
  login_challenge_invalid: "로그인 정보를 확인할 수 없습니다",
  two_factor_code_incorrect: "인증 코드 또는 복구 코드가 올바르지 않습니다",
  code_already_used: "이미 사용한 인증 코드입니다. 새 코드가 생성되면 다시 시도해 주세요.",

  // Account name, email and password, on sign-up and in account settings.
  username_required: "사용자 이름을 입력해 주세요",
  username_or_email_required: "사용자 이름 또는 이메일을 입력해 주세요",
  username_invalid: "사용자 이름에는 문자, 숫자, @/./+/-/_만 사용할 수 있습니다",
  username_too_long: "사용자 이름은 {max_length}자 이하로 입력해 주세요",
  username_taken: "이미 사용 중인 사용자 이름입니다",
  email_taken: "이미 등록된 이메일입니다",
  username_or_email_taken: "이미 사용 중인 사용자 이름 또는 이메일입니다",
  email_change_reauth_required: "이메일을 변경하려면 보안 인증이 필요합니다",
  current_password_incorrect: "현재 비밀번호가 올바르지 않습니다",
  password_too_short: "비밀번호는 {min_length}자 이상으로 입력해 주세요",
  password_too_long: "비밀번호는 {max_length}자 이하로 입력해 주세요",
  password_too_similar: "비밀번호가 사용자 이름이나 이메일과 너무 비슷합니다",
  password_too_common: "너무 흔히 사용되는 비밀번호입니다",
  password_entirely_numeric: "비밀번호가 전부 숫자로 되어 있습니다",
  // A reason from a password check other than the ones above.
  password_rejected: "사용할 수 없는 비밀번호입니다",

  // Confirming it is you before a security change.
  reauth_required: "보안 인증이 필요합니다",
  current_password_required: "현재 비밀번호를 입력해 주세요",
  password_and_code_required: "현재 비밀번호와 2단계 인증 코드를 모두 입력해 주세요",
  credentials_invalid: "인증 정보가 올바르지 않습니다",
  too_many_attempts: "확인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요",
  no_passkey_for_reauth: "보안 인증에 사용할 패스키가 없습니다",

  // Two-step verification setup.
  two_factor_already_enabled: "2단계 인증이 이미 설정되어 있습니다",
  two_factor_setup_expired: "2단계 인증 설정 시간이 만료되었습니다. 다시 시작해 주세요",
  two_factor_code_invalid: "인증 코드가 올바르지 않습니다",

  // Passkeys.
  unknown_passkey: "등록된 패스키를 찾을 수 없습니다",
  // A passkey of a deactivated account, worded like an unknown one.
  passkey_account_inactive: "등록된 패스키를 찾을 수 없습니다",
  passkey_domain_misconfigured: "패스키 도메인 설정이 올바르지 않습니다",
  passkey_response_invalid: "패스키 응답이 올바르지 않습니다",
  passkey_id_invalid: "패스키 식별자가 올바르지 않습니다",
  passkey_challenge_expired: "패스키 인증 시간이 만료되었습니다. 다시 시도해 주세요",
  passkey_challenge_invalid: "패스키 인증 정보가 올바르지 않습니다",
  passkey_not_allowed: "이 작업에 사용할 수 없는 패스키입니다",
  passkey_verification_failed: "패스키를 확인하지 못했습니다",
  passkey_registration_expired: "패스키 등록 시간이 만료되었습니다. 다시 시도해 주세요",
  passkey_name_too_long: "패스키 이름은 {max_length}자 이하로 입력해 주세요",
  passkey_registration_failed: "패스키 등록을 확인하지 못했습니다",
  passkey_already_registered: "이미 등록된 패스키입니다",
  passkey_not_found: "패스키를 찾을 수 없습니다",
  passkey_login_expired: "패스키 로그인 시간이 만료되었습니다. 다시 시도해 주세요"
} as const;
