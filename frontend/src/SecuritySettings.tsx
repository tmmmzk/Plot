import { faKey, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { ApiError } from "./api";
import {
  confirmTotpSetup,
  deletePasskey,
  disableTotp,
  enterSecuritySudo,
  enterSecuritySudoWithPasskey,
  getSecurityStatus,
  regenerateRecoveryCodes,
  registerPasskey,
  startTotpSetup
} from "./securityApi";
import { DialogFrame } from "./DialogFrame";
import { useToast } from "./Toast";
import type { Passkey, SecurityStatus, TotpSetup } from "./types";
import { ActionButton, FormField, IconButton, Notice, SettingsSection } from "./ui";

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

type ReauthMethod = "credentials" | "passkey";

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

export function SecuritySettingsPanel({ username }: { username: string }) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const securityQuery = useQuery({ queryKey: ["security"], queryFn: getSecurityStatus });
  const [dialog, setDialog] = useState<SecurityDialog | null>(null);
  const [reauthMethod, setReauthMethod] = useState<ReauthMethod>("credentials");
  const [reauthPassword, setReauthPassword] = useState("");
  const [reauthCode, setReauthCode] = useState("");
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [setupCode, setSetupCode] = useState("");
  const [passkeyName, setPasskeyName] = useState("");

  const updateSecurity = (status: SecurityStatus) => queryClient.setQueryData(["security"], status);
  const promptForSecurity = (action: SecurityAction) => {
    setReauthMethod("credentials");
    setReauthPassword("");
    setReauthCode("");
    setDialog({ kind: "reauth", action });
  };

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
      await queryClient.invalidateQueries({ queryKey: ["security"] });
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
      await queryClient.invalidateQueries({ queryKey: ["security"] });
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
      await queryClient.invalidateQueries({ queryKey: ["security"] });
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

  const sudoMutation = useMutation({
    mutationFn: ({ action, method, password, code }: { action: SecurityAction; method: ReauthMethod; password?: string; code?: string }) =>
      method === "credentials"
        ? enterSecuritySudo({ current_password: password, code })
        : enterSecuritySudoWithPasskey(),
    onSuccess: (status, variables) => {
      updateSecurity(status);
      setReauthPassword("");
      setReauthCode("");
      openAuthorizedAction(variables.action);
    }
  });

  const requestAction = (action: SecurityAction) => {
    if (sudoModeAuthorizesAction(securityQuery.data)) openAuthorizedAction(action);
    else promptForSecurity(action);
  };

  const closeDialog = () => {
    sudoMutation.reset();
    setDialog(null);
    setSetup(null);
    setSetupCode("");
    setPasskeyName("");
    setReauthPassword("");
    setReauthCode("");
  };

  const status = securityQuery.data;

  return (
    <>
      <SettingsSection
        className="securitySettings"
        description="인증 앱에서 생성되는 일회용 코드로 계정을 한 번 더 보호합니다."
        headingActions={status?.totp_enabled && <span className="securityBadge">사용 중</span>}
        title="2단계 인증"
      >
        {securityQuery.isLoading ? <span className="settingsMuted">보안 설정을 불러오는 중…</span> : status?.totp_enabled ? (
          <>
            <p className="settingsMuted">남은 복구 코드 {status.recovery_codes_remaining}개</p>
            <div className="securitySectionActions">
              <ActionButton onClick={() => requestAction({ kind: "recovery-regenerate" })}>복구 코드 재발급</ActionButton>
              <ActionButton className="dangerButton" onClick={() => requestAction({ kind: "totp-disable" })}>2단계 인증 끄기</ActionButton>
            </div>
          </>
        ) : (
          <div className="securitySectionActions">
            <ActionButton className="securityPrimaryAction" onClick={() => requestAction({ kind: "totp-setup" })}>인증 앱 설정</ActionButton>
          </div>
        )}
        {securityQuery.error && <Notice state="error">{securityQuery.error.message}</Notice>}
      </SettingsSection>

      <SettingsSection className="securitySettings" description="지문, 얼굴 인식 또는 기기 잠금으로 비밀번호 없이 로그인합니다. 운영 환경에서는 HTTPS가 필요합니다." title="패스키">
        <div className="securitySectionActions">
          <ActionButton className="securityPrimaryAction" disabled={securityQuery.isLoading} onClick={() => requestAction({ kind: "passkey-add" })}>
            <FontAwesomeIcon icon={faKey} />패스키 추가
          </ActionButton>
        </div>
        <div className="passkeyList">
          {status?.passkeys.map((passkey) => (
            <div className="passkeyRow" key={passkey.id}>
              <span className="passkeyIcon"><FontAwesomeIcon icon={faKey} /></span>
              <div><strong>{passkey.name}</strong><span>{new Date(passkey.created_at).toLocaleDateString()} 등록{passkey.last_used_at ? ` · 최근 사용 ${new Date(passkey.last_used_at).toLocaleDateString()}` : ""}</span></div>
              <IconButton
                label={`${passkey.name} 삭제`}
                disabled={passkeyDeleteMutation.isPending && passkeyDeleteMutation.variables?.id === passkey.id}
                onClick={() => requestAction({ kind: "passkey-delete", passkey })}
              ><FontAwesomeIcon icon={faTrashCan} /></IconButton>
            </div>
          ))}
          {status && !status.passkeys.length && <span className="settingsMuted">등록된 패스키가 없습니다.</span>}
        </div>
      </SettingsSection>

      {dialog && (
        <DialogFrame className="securityDialog" onClose={closeDialog} title={dialogTitle(dialog)}>
          <div className="securityDialogStage" key={dialog.kind}>
            {dialog.kind === "reauth" && (
              <form className="securityDialogForm" onSubmit={(event) => {
                event.preventDefault();
                if (reauthMethod === "passkey") {
                  sudoMutation.mutate({ action: dialog.action, method: "passkey" });
                  return;
                }
                if (reauthPassword && (!status?.totp_enabled || reauthCode)) {
                  sudoMutation.mutate({
                    action: dialog.action,
                    method: "credentials",
                    password: reauthPassword,
                    code: status?.totp_enabled ? reauthCode : undefined
                  });
                }
              }}>
                <p className="securityDialogCopy">
                  민감한 보안 설정을 변경하기 전에 {status?.totp_enabled ? "현재 비밀번호와 인증 앱 또는 복구 코드를 모두 입력해 주세요." : "현재 비밀번호를 입력해 주세요."}
                  {!!status?.passkeys.length && " 또는 등록된 패스키로 인증할 수 있습니다."}
                </p>
                {!!status?.passkeys.length && (
                  <div aria-label="인증 방법" className="securityAuthMethods" role="group">
                    <button aria-pressed={reauthMethod === "credentials"} onClick={() => { setReauthMethod("credentials"); sudoMutation.reset(); }} type="button">{status?.totp_enabled ? "비밀번호 + 2FA" : "비밀번호"}</button>
                    <button aria-pressed={reauthMethod === "passkey"} onClick={() => { setReauthMethod("passkey"); sudoMutation.reset(); }} type="button">패스키</button>
                  </div>
                )}
                {reauthMethod === "credentials" ? (
                  <>
                    <input aria-hidden="true" autoComplete="username" className="credentialUsername" name="username" readOnly tabIndex={-1} value={username} />
                    <FormField label="현재 비밀번호">{(controlId) => <input autoComplete="current-password" autoFocus className="formControl" id={controlId} name="password" onChange={(event) => setReauthPassword(event.target.value)} required type="password" value={reauthPassword} />}</FormField>
                    {status?.totp_enabled && (
                      <FormField label="인증 앱 또는 복구 코드">{(controlId) => <input autoComplete="one-time-code" className="formControl" id={controlId} name="one-time-code" onChange={(event) => setReauthCode(event.target.value)} required value={reauthCode} />}</FormField>
                    )}
                  </>
                ) : (
                  <p className="securityDialogCopy">브라우저의 안내에 따라 등록된 패스키를 사용해 주세요.</p>
                )}
                {sudoMutation.error && <Notice state="error">{sudoMutation.error.message}</Notice>}
                <div className="securityDialogActions">
                  <ActionButton data-dialog-close type="button">취소</ActionButton>
                  <ActionButton className="primaryButton" disabled={sudoMutation.isPending || (reauthMethod === "credentials" && (!reauthPassword || Boolean(status?.totp_enabled && !reauthCode)))} type="submit">
                    {sudoMutation.isPending ? "확인하는 중" : reauthMethod === "passkey" ? "패스키로 인증" : "계속"}
                  </ActionButton>
                </div>
              </form>
            )}

            {dialog.kind === "totp-setup" && (
              startMutation.isPending || !setup ? (
                <Notice state={startMutation.error ? "error" : "loading"}>{startMutation.error?.message ?? "인증 앱 설정을 준비하는 중입니다"}</Notice>
              ) : (
                <form className="totpSetup" onSubmit={(event) => { event.preventDefault(); if (setupCode) confirmMutation.mutate(); }}>
                  <img alt="인증 앱 등록용 QR 코드" src={setup.qr_code_data_url} />
                  <div>
                    <p>QR 코드를 인증 앱으로 스캔한 뒤 표시되는 6자리 코드를 입력하세요.</p>
                    <code>{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
                    <FormField label="인증 코드">{(controlId) => <input autoComplete="one-time-code" autoFocus className="formControl" id={controlId} inputMode="numeric" name="one-time-code" onChange={(event) => setSetupCode(event.target.value)} value={setupCode} />}</FormField>
                    {confirmMutation.error && <Notice state="error">{confirmMutation.error.message}</Notice>}
                    <div className="securityDialogActions">
                      <ActionButton data-dialog-close type="button">취소</ActionButton>
                      <ActionButton className="primaryButton" disabled={!setupCode || confirmMutation.isPending} type="submit">{confirmMutation.isPending ? "확인하는 중" : "설정 완료"}</ActionButton>
                    </div>
                  </div>
                </form>
              )
            )}

            {dialog.kind === "recovery-regenerate" && (
              <div className="securityDialogForm">
                <p className="securityDialogCopy">새 복구 코드를 만들면 남아 있는 기존 복구 코드는 모두 사용할 수 없게 됩니다.</p>
                {recoveryMutation.error && <Notice state="error">{recoveryMutation.error.message}</Notice>}
                <div className="securityDialogActions">
                  <ActionButton data-dialog-close type="button">취소</ActionButton>
                  <ActionButton className="primaryButton" data-dialog-initial-focus disabled={recoveryMutation.isPending} onClick={() => recoveryMutation.mutate()}>{recoveryMutation.isPending ? "발급하는 중" : "재발급"}</ActionButton>
                </div>
              </div>
            )}

            {dialog.kind === "recovery-codes" && (
              <div className="recoveryCodes">
                <div className="recoveryCodesCopy">
                  <strong>복구 코드를 안전한 곳에 보관하세요.</strong>
                  <p>각 코드는 한 번만 사용할 수 있으며, 이 화면을 닫으면 다시 볼 수 없습니다.</p>
                </div>
                <div className="recoveryCodesList">{dialog.codes.map((code) => <code key={code}>{code}</code>)}</div>
                <ActionButton data-dialog-close data-dialog-initial-focus>보관 완료</ActionButton>
              </div>
            )}

            {dialog.kind === "totp-disable" && (
              <div className="securityDialogForm">
                <p className="securityDialogCopy">2단계 인증과 현재 복구 코드를 삭제합니다.</p>
                {disableMutation.error && <Notice state="error">{disableMutation.error.message}</Notice>}
                <div className="securityDialogActions">
                  <ActionButton data-dialog-close type="button">취소</ActionButton>
                  <ActionButton className="dangerButton" data-dialog-initial-focus disabled={disableMutation.isPending} onClick={() => disableMutation.mutate()}>{disableMutation.isPending ? "끄는 중" : "2단계 인증 끄기"}</ActionButton>
                </div>
              </div>
            )}

            {dialog.kind === "passkey-add" && (
              <form className="securityDialogForm" onSubmit={(event: FormEvent) => { event.preventDefault(); if (passkeyName.trim()) passkeyMutation.mutate(); }}>
                <p className="securityDialogCopy">이 기기를 구분할 수 있는 이름을 입력한 뒤 브라우저의 안내에 따라 등록하세요.</p>
                <FormField label="패스키 이름">{(controlId) => <input autoComplete="off" className="formControl" id={controlId} maxLength={80} name="passkey-name" onChange={(event) => setPasskeyName(event.target.value)} placeholder="예: 내 노트북" value={passkeyName} />}</FormField>
                {passkeyMutation.error && <Notice state="error">{passkeyMutation.error.message}</Notice>}
                <div className="securityDialogActions">
                  <ActionButton data-dialog-close type="button">취소</ActionButton>
                  <ActionButton className="primaryButton" disabled={!passkeyName.trim() || passkeyMutation.isPending} type="submit">{passkeyMutation.isPending ? "등록하는 중" : "패스키 등록"}</ActionButton>
                </div>
              </form>
            )}

            {dialog.kind === "passkey-delete" && (
              <div className="securityDialogForm">
                <p className="securityDialogCopy"><strong>{dialog.passkey.name}</strong> 패스키를 삭제하면 이 패스키로 더 이상 로그인할 수 없습니다.</p>
                {passkeyDeleteMutation.error && <Notice state="error">{passkeyDeleteMutation.error.message}</Notice>}
                <div className="securityDialogActions">
                  <ActionButton data-dialog-close type="button">취소</ActionButton>
                  <ActionButton className="dangerButton" data-dialog-initial-focus disabled={passkeyDeleteMutation.isPending} onClick={() => passkeyDeleteMutation.mutate(dialog.passkey)}>{passkeyDeleteMutation.isPending ? "삭제하는 중" : "패스키 삭제"}</ActionButton>
                </div>
              </div>
            )}
          </div>
        </DialogFrame>
      )}
    </>
  );
}
