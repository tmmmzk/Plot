import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { DialogFrame } from "../../../components/dialog/DialogFrame";
import { enterSecuritySudo, enterSecuritySudoWithPasskey, getSecurityStatus } from "../../../api/security";
import type { SecurityStatus } from "../../../types/auth";
import { ActionButton, FormField, Notice, SegmentedControl } from "../../../components/ui";
import { queryKeys } from "../../../lib/queryKeys";
import { cx } from "../../../lib/cx";
import settingsStyles from "../settings.module.css";

type ReauthMethod = "credentials" | "passkey";

export function SecurityReauthDialog({
  description = "민감한 정보를 변경하기 전에",
  onAuthenticated,
  onClose,
  username
}: {
  description?: string;
  onAuthenticated: () => void;
  onClose: () => void;
  username: string;
}) {
  const queryClient = useQueryClient();
  const securityQuery = useQuery({ queryKey: queryKeys.security, queryFn: getSecurityStatus });
  const [method, setMethod] = useState<ReauthMethod>("credentials");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const status = securityQuery.data;

  const mutation = useMutation({
    mutationFn: () => method === "credentials"
      ? enterSecuritySudo({ current_password: password, code: status?.totp_enabled ? code : undefined })
      : enterSecuritySudoWithPasskey(),
    onSuccess: (updated) => {
      queryClient.setQueryData<SecurityStatus>(queryKeys.security, updated);
      onAuthenticated();
    }
  });

  const selectMethod = (nextMethod: ReauthMethod) => {
    setMethod(nextMethod);
    mutation.reset();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (method === "passkey" || (password && (!status?.totp_enabled || code))) mutation.mutate();
  };

  return (
    <DialogFrame className={cx(settingsStyles.securityDialog, "securityReauthDialog")} onClose={onClose} title="보안 인증">
      <div className="securityDialogStage">
        {securityQuery.isPending ? (
          <Notice state="loading">보안 설정을 불러오는 중입니다</Notice>
        ) : securityQuery.error ? (
          <Notice state="error">{securityQuery.error.message}</Notice>
        ) : (
          <form className={settingsStyles.securityDialogForm} onSubmit={submit}>
            <p className={settingsStyles.securityDialogCopy}>
              {description} {status?.totp_enabled ? "현재 비밀번호와 인증 앱 또는 복구 코드를 모두 입력해 주세요." : "현재 비밀번호를 입력해 주세요."}
              {!!status?.passkeys.length && " 또는 등록된 패스키로 인증할 수 있습니다."}
            </p>
            {!!status?.passkeys.length && (
              <SegmentedControl
                ariaLabel="인증 방법"
                onChange={selectMethod}
                options={[
                  { label: status.totp_enabled ? "비밀번호 + 2FA" : "비밀번호", value: "credentials" },
                  { label: "패스키", value: "passkey" }
                ]}
                value={method}
              />
            )}
            <div className={settingsStyles.securityReauthMethodStage}>
              <div aria-hidden={method !== "credentials"} className={settingsStyles.securityReauthMethodPane}>
                <input aria-hidden="true" autoComplete="username" className={settingsStyles.credentialUsername} name="username" readOnly tabIndex={-1} value={username} />
                <FormField label="현재 비밀번호">{(controlId) => <input autoComplete="current-password" autoFocus className="formControl" disabled={method !== "credentials"} id={controlId} name="password" onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />}</FormField>
                {status?.totp_enabled && (
                  <FormField label="인증 앱 또는 복구 코드">{(controlId) => <input autoComplete="one-time-code" className="formControl" disabled={method !== "credentials"} id={controlId} name="one-time-code" onChange={(event) => setCode(event.target.value)} required value={code} />}</FormField>
                )}
              </div>
              {!!status?.passkeys.length && (
                <div aria-hidden={method !== "passkey"} className={settingsStyles.securityReauthMethodPane}>
                  <p className={settingsStyles.securityDialogCopy}>브라우저의 안내에 따라 등록된 패스키를 사용해 주세요.</p>
                </div>
              )}
            </div>
            {mutation.error && <Notice state="error">{mutation.error.message}</Notice>}
            <div className={settingsStyles.securityDialogActions}>
              <ActionButton data-dialog-close type="button">취소</ActionButton>
              <ActionButton variant="primary" disabled={method === "credentials" && (!password || Boolean(status?.totp_enabled && !code))} loading={mutation.isPending} type="submit">
                {mutation.isPending ? "확인하는 중" : method === "passkey" ? "패스키로 인증" : "계속"}
              </ActionButton>
            </div>
          </form>
        )}
      </div>
    </DialogFrame>
  );
}
