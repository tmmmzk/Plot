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

const COPY_FAILED_MESSAGE = "자동으로 복사하지 못했습니다. 직접 선택해 복사해 주세요.";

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
  return error instanceof ApiError && error.status === 403;
}

function dialogTitle(dialog: SecurityDialog) {
  switch (dialog.kind) {
    case "reauth": return "보안 인증";
    case "totp-setup": return "인증 앱 설정";
    case "recovery-regenerate": return "복구 코드 재발급";
    case "recovery-codes": return "복구 코드";
    case "totp-disable": return "2단계 인증 끄기";
    case "passkey-add": return "패스키 추가";
    case "passkey-delete": return "패스키 삭제";
  }
}

export function SecuritySettingsPanel({ preferences, username }: { preferences: UserPreferences; username: string }) {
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
      showToast("2단계 인증을 설정했습니다");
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
      showToast("2단계 인증을 해제했습니다");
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
      showToast("복구 코드를 새로 발급했습니다");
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
      showToast("패스키를 추가했습니다");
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
      showToast("패스키를 삭제했습니다");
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
    showToast("복구 코드를 다운로드했습니다");
  };

  const copyRecoveryCodes = async (codes: string[]) => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
    } catch {
      showToast(COPY_FAILED_MESSAGE, "error");
      return;
    }
    showToast("복구 코드를 복사했습니다");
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
        description="인증 앱에서 생성되는 일회용 코드로 계정을 한 번 더 보호합니다."
        headingActions={status && !status.totp_enabled ? (
          <ActionButton disabled={securityQuery.isLoading} onClick={() => requestAction({ kind: "totp-setup" })} size="compact" variant="primary">
            인증 앱 설정
          </ActionButton>
        ) : undefined}
        title={(
          <span className={settingsStyles.securitySectionTitle}>
            <span>2단계 인증</span>
            {status?.totp_enabled && <span className={settingsStyles.securityBadge}>사용 중</span>}
          </span>
        )}
      >
        {/* Only an account with two-step sign-in on has anything here, so no place is held for it. */}
        {securityQuery.isLoading ? <LoadingAnnouncement>보안 설정을 불러오는 중입니다</LoadingAnnouncement> : status?.totp_enabled ? (
          <>
            <p className={settingsStyles.muted}>남은 복구 코드 {status.recovery_codes_remaining}개</p>
            <div className={settingsStyles.securitySectionActions}>
              <ActionButton onClick={() => requestAction({ kind: "recovery-regenerate" })}>복구 코드 재발급</ActionButton>
              <ActionButton variant="danger" onClick={() => requestAction({ kind: "totp-disable" })}>2단계 인증 끄기</ActionButton>
            </div>
          </>
        ) : null}
        {securityQuery.error && <Notice state="error">{securityQuery.error.message}</Notice>}
      </SettingsSection>

      <SettingsSection
        className={settingsStyles.securitySettings}
        description="지문, 얼굴 인식 또는 기기 잠금으로 비밀번호 없이 로그인합니다."
        headingActions={(
          <ActionButton variant="primary" disabled={securityQuery.isLoading} onClick={() => requestAction({ kind: "passkey-add" })} size="compact">
            패스키 추가
          </ActionButton>
        )}
        title="패스키"
      >
        {securityQuery.isLoading ? <PasskeyListSkeleton /> : <div className={settingsStyles.passkeyList}>
          {status?.passkeys.map((passkey) => (
            <div className={settingsStyles.passkeyRow} key={passkey.id}>
              <div><strong>{passkey.name}</strong><span>{formatDate(passkey.created_at, preferences)} 등록{passkey.last_used_at ? ` · 최근 사용 ${formatDate(passkey.last_used_at, preferences)}` : ""}</span></div>
              <IconButton
                label={`${passkey.name} 삭제`}
                loading={passkeyDeleteMutation.isPending && passkeyDeleteMutation.variables?.id === passkey.id}
                loadingLabel={`${passkey.name} 삭제 중`}
                onClick={() => requestAction({ kind: "passkey-delete", passkey })}
              ><FontAwesomeIcon icon={faTrashCan} /></IconButton>
            </div>
          ))}
          {status && !status.passkeys.length && <span className={settingsStyles.muted}>등록된 패스키가 없습니다.</span>}
        </div>}
      </SettingsSection>

      <DialogPresence>{dialog?.kind === "reauth" ? (
        <SecurityReauthDialog
          description="민감한 보안 설정을 변경하기 전에"
          onAuthenticated={() => openAuthorizedAction(dialog.action)}
          onClose={closeDialog}
          username={username}
        />
      ) : dialog && (
        <DialogFrame className={settingsStyles.securityDialog} dismissible={dialog.kind !== "recovery-codes"} onClose={closeDialog} stage={dialog.kind} title={dialogTitle(dialog)}>
          <div key={dialog.kind}>
            {dialog.kind === "totp-setup" && (
              startMutation.isPending || !setup ? (
                <Notice state={startMutation.error ? "error" : "loading"}>{startMutation.error?.message ?? "인증 앱 설정을 준비하는 중입니다"}</Notice>
              ) : (
                <form className={settingsStyles.totpSetup} onSubmit={(event) => { event.preventDefault(); if (setupCode) confirmMutation.mutate(); }}>
                  {/* On a phone the code cannot be scanned from its own screen; the link hands it to an authenticator app. */}
                  <a className={settingsStyles.totpQr} href={setup.provisioning_uri} title="인증 앱에서 열기">
                    <img alt="인증 앱 등록용 QR 코드" src={setup.qr_code_data_url} />
                  </a>
                  <div>
                    <p>QR 코드를 인증 앱으로 스캔한 뒤 표시되는 6자리 코드를 입력하세요.</p>
                    <div className={settingsStyles.totpSecret}>
                      <code>{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
                      <CopyButton label="시크릿 키" onCopyError={() => showToast(COPY_FAILED_MESSAGE, "error")} value={setup.secret} />
                    </div>
                    <FormField label="인증 코드">{(controlId) => <TextInput aria-invalid={isFieldError(confirmMutation.error, "code") || undefined} autoComplete="one-time-code" autoFocus id={controlId} inputMode="numeric" name="one-time-code" onChange={(event) => setSetupCode(event.target.value)} value={setupCode} />}</FormField>
                    <FormError message={confirmMutation.error?.message} />
                    <div className={settingsStyles.securityDialogActions}>
                      <ActionButton data-dialog-close type="button">취소</ActionButton>
                      <ActionButton variant="primary" disabled={!setupCode} loading={confirmMutation.isPending} type="submit">{confirmMutation.isPending ? "확인하는 중" : "설정 완료"}</ActionButton>
                    </div>
                  </div>
                </form>
              )
            )}

            {dialog.kind === "recovery-regenerate" && (
              <div className={settingsStyles.securityDialogForm}>
                <p className={settingsStyles.securityDialogCopy}>새 복구 코드를 만들면 남아 있는 기존 복구 코드는 모두 사용할 수 없게 됩니다.</p>
                <FormError message={recoveryMutation.error?.message} />
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton data-dialog-close type="button">취소</ActionButton>
                  <ActionButton variant="primary" data-dialog-initial-focus loading={recoveryMutation.isPending} onClick={() => recoveryMutation.mutate()}>{recoveryMutation.isPending ? "발급하는 중" : "재발급"}</ActionButton>
                </div>
              </div>
            )}

            {dialog.kind === "recovery-codes" && (
              <div className={settingsStyles.recoveryCodes}>
                <div className={settingsStyles.recoveryCodesCopy}>
                  <strong>복구 코드를 안전한 곳에 보관하세요.</strong>
                  <p>각 코드는 한 번만 사용할 수 있으며, 이 화면을 닫으면 다시 볼 수 없습니다.</p>
                </div>
                <div className={settingsStyles.recoveryCodesList}>{dialog.codes.map((code) => <code key={code}>{code}</code>)}</div>
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton onClick={() => void copyRecoveryCodes(dialog.codes)} type="button"><FontAwesomeIcon icon={faCopy} />전체 복사</ActionButton>
                  <ActionButton onClick={() => downloadRecoveryCodes(dialog.codes)} type="button"><FontAwesomeIcon icon={faDownload} />텍스트로 다운로드</ActionButton>
                  <ActionButton variant="primary" data-dialog-close data-dialog-initial-focus type="button">보관 완료</ActionButton>
                </div>
              </div>
            )}

            {dialog.kind === "totp-disable" && (
              <div className={settingsStyles.securityDialogForm}>
                <p className={settingsStyles.securityDialogCopy}>2단계 인증과 현재 복구 코드를 삭제합니다.</p>
                <FormError message={disableMutation.error?.message} />
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton data-dialog-close type="button">취소</ActionButton>
                  <ActionButton variant="danger" data-dialog-initial-focus loading={disableMutation.isPending} onClick={() => disableMutation.mutate()}>{disableMutation.isPending ? "끄는 중" : "2단계 인증 끄기"}</ActionButton>
                </div>
              </div>
            )}

            {dialog.kind === "passkey-add" && (
              <form className={settingsStyles.securityDialogForm} onSubmit={(event: FormEvent) => { event.preventDefault(); if (passkeyName.trim()) passkeyMutation.mutate(); }}>
                <p className={settingsStyles.securityDialogCopy}>이 기기를 구분할 수 있는 이름을 입력한 뒤 브라우저의 안내에 따라 등록하세요.</p>
                <FormField label="패스키 이름">{(controlId) => <TextInput autoComplete="off" id={controlId} maxLength={80} name="passkey-name" onChange={(event) => setPasskeyName(event.target.value)} placeholder="예: 내 노트북" value={passkeyName} />}</FormField>
                <FormError message={passkeyMutation.error?.message} />
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton data-dialog-close type="button">취소</ActionButton>
                  <ActionButton variant="primary" disabled={!passkeyName.trim()} loading={passkeyMutation.isPending} type="submit">{passkeyMutation.isPending ? "등록하는 중" : "패스키 등록"}</ActionButton>
                </div>
              </form>
            )}

            {dialog.kind === "passkey-delete" && (
              <div className={settingsStyles.securityDialogForm}>
                <p className={settingsStyles.securityDialogCopy}><strong>{dialog.passkey.name}</strong> 패스키를 삭제하면 이 패스키로 더 이상 로그인할 수 없습니다.</p>
                <FormError message={passkeyDeleteMutation.error?.message} />
                <div className={settingsStyles.securityDialogActions}>
                  <ActionButton data-dialog-close type="button">취소</ActionButton>
                  <ActionButton variant="danger" data-dialog-initial-focus loading={passkeyDeleteMutation.isPending} onClick={() => passkeyDeleteMutation.mutate(dialog.passkey)}>{passkeyDeleteMutation.isPending ? "삭제하는 중" : "패스키 삭제"}</ActionButton>
                </div>
              </div>
            )}
          </div>
        </DialogFrame>
      )}</DialogPresence>
    </>
  );
}
