import { useT, type Translate } from "../../../i18n";
import { PasskeyListSkeleton } from "../SettingsSkeleton";
import { faCopy, faDownload, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../../components/ui/FontAwesomeIcon";
import { LoadingAnnouncement } from "../../../components/ui/Skeleton";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";

import { ApiError, isFieldError } from "../../../api/client";
import {
  confirmTotpSetup,
  deletePasskey,
  disableTotp,
  getSecurityStatus,
  regenerateRecoveryCodes,
  registerPasskey,
  startTotpSetup
} from "../../../api/security";
import { DialogFrame } from "../../../components/dialog/DialogFrame";
import { DialogPresence } from "../../../components/dialog/DialogPresence";
import { SecurityReauthDialog } from "./SecurityReauthDialog";
import { useToast } from "../../../components/feedback/Toast";
import type { Passkey, SecurityStatus, TotpSetup } from "../../../types/auth";
import { ActionButton, CopyButton, FormError, FormField, IconButton, Notice, SettingsSection, TextInput } from "../../../components/ui";
import { formatDate } from "../../../lib/format";
import { signalAcceptedPasskeys } from "../../../lib/passkeys";
import { queryKeys } from "../../../lib/queryKeys";
import type { UserPreferences } from "../../../types/preferences";
import settingsStyles from "../settings.module.css";

// A passkey's name, or the name of one registered without it.
function shownPasskeyName(t: Translate, passkey: { name: string }) {
  return passkey.name || t("settings.security.defaultPasskeyName");
}



type SecurityAction =
  | { kind: "totp-setup" }
  | { kind: "recovery-regenerate" }
  | { kind: "totp-disable" }
  | { kind: "passkey-add" }
  | { kind: "passkey-delete"; passkey: Passkey };

type SecurityDialog =
  | SecurityAction
  | { kind: "reauth"; action: SecurityAction }
  | { kind: "recovery-codes"; codes: string[] };

function sudoModeIsActive(status?: SecurityStatus) {
  if (!status?.sudo_mode_expires_at) return false;
  const expiresAt = new Date(status.sudo_mode_expires_at).getTime();
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

function sudoModeAuthorizesAction(status: SecurityStatus | undefined) {
  return sudoModeIsActive(status);
}

function needsSecurityReauth(error: Error) {
  return error instanceof ApiError && error.code === "reauth_required";
}

function dialogTitle(t: Translate, dialog: SecurityDialog) {
  switch (dialog.kind) {
    case "reauth": return t("settings.security.reauthTitle");
    case "totp-setup": return t("settings.security.setupTitle");
    case "recovery-regenerate": return t("settings.security.recoveryRegenerateTitle");
    case "recovery-codes": return t("settings.security.recoveryCodes");
    case "totp-disable": return t("settings.security.disableTotpTitle");
    case "passkey-add": return t("settings.security.addPasskeyTitle");
    case "passkey-delete": return t("settings.security.deletePasskeyTitle");
  }
}

export function SecuritySettingsPanel({ preferences, username }: { preferences: UserPreferences; username: string }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const securityQuery = useQuery({ queryKey: queryKeys.security, queryFn: getSecurityStatus });
  const [dialog, setDialog] = useState<SecurityDialog | null>(null);
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [setupCode, setSetupCode] = useState("");
  const [passkeyName, setPasskeyName] = useState("");

  const updateSecurity = (status: SecurityStatus) => queryClient.setQueryData(queryKeys.security, status);
  const promptForSecurity = (action: SecurityAction) => setDialog({ kind: "reauth", action });

  const startMutation = useMutation({
    mutationFn: startTotpSetup,
    onSuccess: (value) => setSetup(value),
    onError: (error) => {
      if (needsSecurityReauth(error)) promptForSecurity({ kind: "totp-setup" });
    }
  });
  const confirmMutation = useMutation({
    mutationFn: () => confirmTotpSetup(setupCode),
    onSuccess: async (value) => {
      setSetup(null);
      setSetupCode("");
      setDialog({ kind: "recovery-codes", codes: value.recovery_codes });
      await queryClient.invalidateQueries({ queryKey: queryKeys.security });
      showToast(t("settings.security.totpEnabled"));
    },
    onError: (error) => {
      if (needsSecurityReauth(error)) promptForSecurity({ kind: "totp-setup" });
    }
  });
  const disableMutation = useMutation({
    mutationFn: disableTotp,
    onSuccess: (status) => {
      updateSecurity(status);
      setDialog(null);
      showToast(t("settings.security.totpDisabled"));
    },
    onError: (error) => {
      if (needsSecurityReauth(error)) promptForSecurity({ kind: "totp-disable" });
    }
  });
  const recoveryMutation = useMutation({
    mutationFn: regenerateRecoveryCodes,
    onSuccess: async (value) => {
      setDialog({ kind: "recovery-codes", codes: value.recovery_codes });
      await queryClient.invalidateQueries({ queryKey: queryKeys.security });
      showToast(t("settings.security.recoveryRegenerated"));
    },
    onError: (error) => {
      if (needsSecurityReauth(error)) promptForSecurity({ kind: "recovery-regenerate" });
    }
  });
  const passkeyMutation = useMutation({
    mutationFn: () => registerPasskey(passkeyName),
    onSuccess: async () => {
      setDialog(null);
      setPasskeyName("");
      await queryClient.invalidateQueries({ queryKey: queryKeys.security });
      showToast(t("settings.security.passkeyAdded"));
    },
    onError: (error) => {
      if (needsSecurityReauth(error)) promptForSecurity({ kind: "passkey-add" });
    }
  });
  const passkeyDeleteMutation = useMutation({
    mutationFn: (passkey: Passkey) => deletePasskey(passkey.id),
    onSuccess: (status) => {
      updateSecurity(status);
      setDialog(null);
      showToast(t("settings.security.passkeyDeleted"));
    },
    onError: (error, passkey) => {
      if (needsSecurityReauth(error)) promptForSecurity({ kind: "passkey-delete", passkey });
    }
  });

  const openAuthorizedAction = (action: SecurityAction) => {
    switch (action.kind) {
      case "totp-setup":
        startMutation.reset();
        confirmMutation.reset();
        setSetup(null);
        setSetupCode("");
        setDialog(action);
        startMutation.mutate();
        return;
      case "recovery-regenerate":
        recoveryMutation.reset();
        break;
      case "totp-disable":
        disableMutation.reset();
        break;
      case "passkey-add":
        passkeyMutation.reset();
        break;
      case "passkey-delete":
        passkeyDeleteMutation.reset();
        break;
    }
    setDialog(action);
  };

  const requestAction = (action: SecurityAction) => {
    if (sudoModeAuthorizesAction(securityQuery.data)) openAuthorizedAction(action);
    else promptForSecurity(action);
  };

  const closeDialog = () => {
    setDialog(null);
    setSetup(null);
    setSetupCode("");
    setPasskeyName("");
  };

  const downloadRecoveryCodes = (codes: string[]) => {
    const blob = new Blob([`${codes.join("\n")}\n`], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "plot-recovery-codes.txt";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    showToast(t("settings.security.recoveryDownloaded"));
  };

  const copyRecoveryCodes = async (codes: string[]) => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
    } catch {
      showToast(t("settings.security.copyFailed"), "error");
      return;
    }
    showToast(t("settings.security.recoveryCopied"));
  };

  const status = securityQuery.data;

  useEffect(() => {
    if (!status?.passkey_rp_id || !status.passkey_user_id) return;
    signalAcceptedPasskeys(status.passkey_rp_id, status.passkey_user_id, status.passkeys.map((passkey) => passkey.credential_id));
  }, [status]);

  return (
    <>
      <SettingsSection
        className={settingsStyles.securitySettings}
        description={t("settings.security.totpDescription")}
        headingActions={status && !status.totp_enabled ? (
          <ActionButton disabled={securityQuery.isLoading} onClick={() => requestAction({ kind: "totp-setup" })} size="compact" variant="primary">
            {t("settings.security.setupAuthenticator")}
          </ActionButton>
        ) : undefined}
        title={(
          <span className={settingsStyles.securitySectionTitle}>
            <span>{t("settings.security.totp")}</span>
            {status?.totp_enabled && <span className={settingsStyles.securityBadge}>{t("settings.security.using")}</span>}
          </span>
        )}
      >
        {/* Only an account with two-step sign-in on has anything here, so no place is held for it. */}
        {securityQuery.isLoading ? <LoadingAnnouncement>{t("settings.security.loading")}</LoadingAnnouncement> : status?.totp_enabled ? (
          <>
            <p className={settingsStyles.muted}>{t("settings.security.remainingCodes", { count: status.recovery_codes_remaining })}</p>
            <div className={settingsStyles.securitySectionActions}>
              <ActionButton onClick={() => requestAction({ kind: "recovery-regenerate" })}>{t("settings.security.recoveryRegenerate")}</ActionButton>
              <ActionButton variant="danger" onClick={() => requestAction({ kind: "totp-disable" })}>{t("settings.security.disableTotp")}</ActionButton>
            </div>
          </>
        ) : null}
        {securityQuery.error && <Notice state="error">{securityQuery.error.message}</Notice>}
      </SettingsSection>

      <SettingsSection
        className={settingsStyles.securitySettings}
        description={t("settings.security.passkeyDescription")}
        headingActions={(
          <ActionButton variant="primary" disabled={securityQuery.isLoading} onClick={() => requestAction({ kind: "passkey-add" })} size="compact">
            {t("settings.security.addPasskey")}
          </ActionButton>
        )}
        title={t("settings.security.passkey")}
      >
        {securityQuery.isLoading ? <PasskeyListSkeleton /> : <div className={settingsStyles.passkeyList}>
          {status?.passkeys.map((passkey) => (
            <div className={settingsStyles.passkeyRow} key={passkey.id}>
              <div><strong>{shownPasskeyName(t, passkey)}</strong><span>{t("settings.security.registered", { date: formatDate(passkey.created_at, preferences), lastUsed: passkey.last_used_at ? t("settings.security.lastUsed", { date: formatDate(passkey.last_used_at, preferences) }) : "" })}</span></div>
              <IconButton
                label={t("settings.security.deletePasskeyLabel", { value: shownPasskeyName(t, passkey) })}
                loading={passkeyDeleteMutation.isPending && passkeyDeleteMutation.variables?.id === passkey.id}
                loadingLabel={t("settings.security.deletingPasskeyLabel", { name: shownPasskeyName(t, passkey) })}
                onClick={() => requestAction({ kind: "passkey-delete", passkey })}
              ><FontAwesomeIcon icon={faTrashCan} /></IconButton>
            </div>
          ))}
          {status && !status.passkeys.length && <span className={settingsStyles.muted}>{t("settings.security.noPasskeys")}</span>}
        </div>}
      </SettingsSection>

      <DialogPresence>{dialog?.kind === "reauth" ? (
        <SecurityReauthDialog
          description={t("settings.security.beforeChange")}
          onAuthenticated={() => openAuthorizedAction(dialog.action)}
          onClose={closeDialog}
          username={username}
        />
      ) : dialog && (
        <DialogFrame className={settingsStyles.securityDialog} dismissible={dialog.kind !== "recovery-codes"} onClose={closeDialog} stage={dialog.kind} title={dialogTitle(t, dialog)}>
          <div key={dialog.kind}>
            {dialog.kind === "totp-setup" && (
              startMutation.isPending || !setup ? (
                <Notice state={startMutation.error ? "error" : "loading"}>{startMutation.error?.message ?? t("settings.security.preparingSetup")}</Notice>
              ) : (
                <form className={settingsStyles.totpSetup} onSubmit={(event) => { event.preventDefault(); if (setupCode) confirmMutation.mutate(); }}>
                  {/* On a phone the code cannot be scanned from its own screen; the link hands it to an authenticator app. */}
                  <a className={settingsStyles.totpQr} href={setup.provisioning_uri} title={t("settings.security.openAuthenticator")}>
                    <img alt={t("settings.security.qrCode")} src={setup.qr_code_data_url} />
                  </a>
                  <div>
                    <p>{t("settings.security.setupHint")}</p>
                    <div className={settingsStyles.totpSecret}>
                      <code>{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
                      <CopyButton label={t("settings.security.secretKey")} onCopyError={() => showToast(t("settings.security.copyFailed"), "error")} value={setup.secret} />
                    </div>
                    <FormField label={t("settings.security.code")}>{(controlId) => <TextInput aria-invalid={isFieldError(confirmMutation.error, "code") || undefined} autoComplete="one-time-code" autoFocus id={controlId} inputMode="numeric" name="one-time-code" onChange={(event) => setSetupCode(event.target.value)} value={setupCode} />}</FormField>
                    <FormError message={confirmMutation.error?.message} />
                    <div className={settingsStyles.securityDialogActions}>
                      <ActionButton data-dialog-close type="button">{t("common.dialogConfirm.cancel")}</ActionButton>
                      <ActionButton variant="primary" disabled={!setupCode} loading={confirmMutation.isPending} type="submit">{confirmMutation.isPending ? t("settings.security.confirming") : t("settings.security.setupDone")}</ActionButton>
                    </div>
                  </div>
                </form>
              )
            )}

            {dialog.kind === "recovery-regenerate" && (
              <div className={settingsStyles.securityDialogForm}>
                <p className={settingsStyles.securityDialogCopy}>{t("settings.security.regenerateDescription")}</p>
                <FormError message={recoveryMutation.error?.message} />
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton data-dialog-close type="button">{t("common.dialogConfirm.cancel")}</ActionButton>
                  <ActionButton variant="primary" data-dialog-initial-focus loading={recoveryMutation.isPending} onClick={() => recoveryMutation.mutate()}>{recoveryMutation.isPending ? t("settings.security.issuing") : t("settings.security.regenerate")}</ActionButton>
                </div>
              </div>
            )}

            {dialog.kind === "recovery-codes" && (
              <div className={settingsStyles.recoveryCodes}>
                <div className={settingsStyles.recoveryCodesCopy}>
                  <strong>{t("settings.security.recoveryHint")}</strong>
                  <p>{t("settings.security.recoveryDescription")}</p>
                </div>
                <div className={settingsStyles.recoveryCodesList}>{dialog.codes.map((code) => <code key={code}>{code}</code>)}</div>
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton onClick={() => void copyRecoveryCodes(dialog.codes)} type="button"><FontAwesomeIcon icon={faCopy} />{t("settings.security.copyAll")}</ActionButton>
                  <ActionButton onClick={() => downloadRecoveryCodes(dialog.codes)} type="button"><FontAwesomeIcon icon={faDownload} />{t("settings.security.download")}</ActionButton>
                  <ActionButton variant="primary" data-dialog-close data-dialog-initial-focus type="button">{t("settings.security.saved")}</ActionButton>
                </div>
              </div>
            )}

            {dialog.kind === "totp-disable" && (
              <div className={settingsStyles.securityDialogForm}>
                <p className={settingsStyles.securityDialogCopy}>{t("settings.security.disableDescription")}</p>
                <FormError message={disableMutation.error?.message} />
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton data-dialog-close type="button">{t("common.dialogConfirm.cancel")}</ActionButton>
                  <ActionButton variant="danger" data-dialog-initial-focus loading={disableMutation.isPending} onClick={() => disableMutation.mutate()}>{disableMutation.isPending ? t("settings.security.disabling") : t("settings.security.disableTotp")}</ActionButton>
                </div>
              </div>
            )}

            {dialog.kind === "passkey-add" && (
              <form className={settingsStyles.securityDialogForm} onSubmit={(event: FormEvent) => { event.preventDefault(); if (passkeyName.trim()) passkeyMutation.mutate(); }}>
                <p className={settingsStyles.securityDialogCopy}>{t("settings.security.passkeyHint")}</p>
                <FormField label={t("settings.security.passkeyName")}>{(controlId) => <TextInput autoComplete="off" id={controlId} maxLength={80} name="passkey-name" onChange={(event) => setPasskeyName(event.target.value)} placeholder={t("settings.security.passkeyNamePlaceholder")} value={passkeyName} />}</FormField>
                <FormError message={passkeyMutation.error?.message} />
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton data-dialog-close type="button">{t("common.dialogConfirm.cancel")}</ActionButton>
                  <ActionButton variant="primary" disabled={!passkeyName.trim()} loading={passkeyMutation.isPending} type="submit">{passkeyMutation.isPending ? t("settings.security.registering") : t("settings.security.register")}</ActionButton>
                </div>
              </form>
            )}

            {dialog.kind === "passkey-delete" && (
              <div className={settingsStyles.securityDialogForm}>
                <p className={settingsStyles.securityDialogCopy}><strong>{shownPasskeyName(t, dialog.passkey)}</strong>{t("settings.security.deleteDescription")}</p>
                <FormError message={passkeyDeleteMutation.error?.message} />
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton data-dialog-close type="button">{t("common.dialogConfirm.cancel")}</ActionButton>
                  <ActionButton variant="danger" data-dialog-initial-focus loading={passkeyDeleteMutation.isPending} onClick={() => passkeyDeleteMutation.mutate(dialog.passkey)}>{passkeyDeleteMutation.isPending ? t("settings.security.deleting") : t("settings.security.deletePasskey")}</ActionButton>
                </div>
              </div>
            )}
          </div>
        </DialogFrame>
      )}</DialogPresence>
    </>
  );
}
