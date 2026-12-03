import { useT } from "../../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { DialogFrame } from "../../../components/dialog/DialogFrame";
import { enterSecuritySudo, enterSecuritySudoWithPasskey, getSecurityStatus } from "../../../api/security";
import type { SecurityStatus } from "../../../types/auth";
import { ActionButton, FormError, FormField, LoadError, Notice, PasswordField, SegmentedControl, TextInput } from "../../../components/ui";
import { putChanged } from "../../../lib/mutationQueue";
import { queryKeys } from "../../../lib/queryKeys";
import settingsStyles from "../settings.module.css";

type ReauthMethod = "credentials" | "passkey";

export function SecurityReauthDialog({
  description,
  onAuthenticated,
  onClose,
  username
}: {
  description?: string;
  onAuthenticated: () => void;
  onClose: () => void;
  username: string;
}) {
  const t = useT();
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
    onSuccess: async (updated) => {
      await putChanged<SecurityStatus>(queryClient, queryKeys.security, () => updated);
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
    <DialogFrame className={settingsStyles.securityDialog} onClose={onClose} title={t("settings.securityReauth.title")}>
      <div>
        {securityQuery.isPending ? (
          <Notice state="loading">{t("settings.securityReauth.loading")}</Notice>
        ) : securityQuery.error ? (
          <LoadError disabled={securityQuery.isFetching} message={securityQuery.error.message} onRetry={() => void securityQuery.refetch()} />
        ) : (
          <form className={settingsStyles.securityDialogForm} onSubmit={submit}>
            <p className={settingsStyles.securityDialogCopy}>
              {t(status?.totp_enabled ? "settings.securityReauth.credentialsWithCode" : "settings.securityReauth.credentials", { before: description ?? t("settings.securityReauth.beforeChange") })}
              {!!status?.passkeys.length && t("settings.securityReauth.passkeyAlternative")}
            </p>
            {!!status?.passkeys.length && (
              <SegmentedControl
                ariaLabel={t("settings.securityReauth.method")}
                onChange={selectMethod}
                options={[
                  { label: status.totp_enabled ? t("settings.securityReauth.passwordWithCode") : t("settings.securityReauth.password"), value: "credentials" },
                  { label: t("settings.securityReauth.passkey"), value: "passkey" }
                ]}
                value={method}
              />
            )}
            <div className={settingsStyles.securityReauthMethodStage}>
              <div aria-hidden={method !== "credentials"} className={settingsStyles.securityReauthMethodPane}>
                <input aria-hidden="true" autoComplete="username" className={settingsStyles.credentialUsername} name="username" readOnly tabIndex={-1} value={username} />
                <PasswordField autoComplete="current-password" autoFocus disabled={method !== "credentials"} label={t("settings.securityReauth.currentPassword")} name="password" onChange={setPassword} value={password} />
                {status?.totp_enabled && (
                  <FormField label={t("settings.securityReauth.code")}>{(controlId) => <TextInput autoComplete="one-time-code" disabled={method !== "credentials"} id={controlId} name="one-time-code" onChange={(event) => setCode(event.target.value)} required value={code} />}</FormField>
                )}
              </div>
              {!!status?.passkeys.length && (
                <div aria-hidden={method !== "passkey"} className={settingsStyles.securityReauthMethodPane}>
                  <p className={settingsStyles.securityDialogCopy}>{t("settings.securityReauth.passkeyHint")}</p>
                </div>
              )}
            </div>
            <FormError message={mutation.error?.message} />
            <div className={settingsStyles.securityDialogActions}>
              <ActionButton data-dialog-close type="button">{t("common.dialogConfirm.cancel")}</ActionButton>
              <ActionButton variant="primary" disabled={method === "credentials" && (!password || Boolean(status?.totp_enabled && !code))} loading={mutation.isPending} type="submit">
                {mutation.isPending ? t("settings.securityReauth.confirming") : method === "passkey" ? t("settings.securityReauth.authenticatePasskey") : t("settings.securityReauth.continue")}
              </ActionButton>
            </div>
          </form>
        )}
      </div>
    </DialogFrame>
  );
}
