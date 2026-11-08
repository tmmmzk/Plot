/** Refusals the server names by code (`ApiError` in the backend), keyed by the code as sent; `{name}` places take its params.
 * A test keeps these the same as the codes the backend raises. */
export const apiErrors = {
  contract_mismatch: "새 버전이 배포되었습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.",
  unknown_passkey: "등록된 패스키를 찾을 수 없습니다"
} as const;
