import { ManagedUsersSkeleton } from "../SettingsSkeleton";
import { faKey, faPenToSquare, faPlus, faUser } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../../components/ui/FontAwesomeIcon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import {
  createManagedUser,
  listManagedUsers,
  resetManagedUserPassword,
  updateManagedUser
} from "../../../api/admin";
import { isFieldError } from "../../../api/client";
import { DialogFrame } from "../../../components/dialog/DialogFrame";
import { DialogPresence } from "../../../components/dialog/DialogPresence";
import { useToast } from "../../../components/feedback/Toast";
import type { ManagedUser, ManagedUserCreate, ManagedUserRole, ManagedUserUpdate, User } from "../../../types/auth";
import { ActionButton, Description, FormError, FormField, Notice, OverflowText, Select, SettingsSection, Switch, TextInput } from "../../../components/ui";
import { queryKeys } from "../../../lib/queryKeys";
import { cx } from "../../../lib/cx";
import settingsStyles from "../settings.module.css";

const managedUserRoleLabels: Record<ManagedUserRole, string> = {
  owner: "소유자",
  admin: "관리자",
  user: "사용자"
};

const managedUserRoleOrder: Record<ManagedUserRole, number> = {
  owner: 0,
  admin: 1,
  user: 2
};

function sortManagedUsers(users: ManagedUser[]) {
  return [...users].sort((a, b) => (
    managedUserRoleOrder[a.role] - managedUserRoleOrder[b.role]
      || a.username.localeCompare(b.username, "ko")
      || a.id - b.id
  ));
}

function formatManagedUserTime(value: string | null) {
  if (!value) return "로그인 기록 없음";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "로그인 기록 없음";
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function canManageUser(currentUser: User, target: ManagedUser) {
  if (target.id === currentUser.id || target.role === "owner") return false;
  return target.role !== "admin" || currentUser.is_superuser;
}

function ManagedUserAvatar({ target }: { target: ManagedUser }) {
  return (
    <span aria-hidden="true" className={settingsStyles.managedUserAvatar}>
      {target.avatar_data_url
        ? <img alt="" src={target.avatar_data_url} />
        : target.username ? target.username.slice(0, 1).toUpperCase() : <FontAwesomeIcon icon={faUser} />}
    </span>
  );
}

export default function AdminUsersPanel({ currentUser }: { currentUser: User }) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [creating, setCreating] = useState(false);
  const [selectedUser, setSelectedUser] = useState<ManagedUser | null>(null);
  const usersQuery = useQuery({ queryKey: queryKeys.managedUsers, queryFn: listManagedUsers });

  const createMutation = useMutation({
    mutationFn: createManagedUser,
    onSuccess: (created) => {
      queryClient.setQueryData<ManagedUser[]>(queryKeys.managedUsers, (users) => sortManagedUsers([...(users ?? []), created]));
      setCreating(false);
      showToast(`${created.username} 계정을 만들었습니다`);
    }
  });
  const updateMutation = useMutation({
    mutationFn: ({ userId, patch }: { userId: number; patch: ManagedUserUpdate }) => updateManagedUser(userId, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData<ManagedUser[]>(queryKeys.managedUsers, (users) => sortManagedUsers((users ?? []).map((user) => user.id === updated.id ? updated : user)));
      // The dialog decides whether to close: another step may still hold unsaved input.
      setSelectedUser((current) => current?.id === updated.id ? updated : current);
      showToast(`${updated.username} 계정 설정을 변경했습니다`);
    }
  });
  const passwordMutation = useMutation({
    mutationFn: ({ userId, currentPassword, newPassword, resetSecurity }: {
      userId: number;
      currentPassword: string;
      newPassword: string;
      resetSecurity: boolean;
    }) => resetManagedUserPassword(userId, currentPassword, newPassword, resetSecurity),
    onSuccess: (result) => {
      showToast(result.security_reset ? "비밀번호와 추가 인증 수단을 재설정했습니다" : "비밀번호를 재설정했습니다");
    }
  });

  const openCreate = () => {
    createMutation.reset();
    setCreating(true);
  };
  const openManage = (target: ManagedUser) => {
    updateMutation.reset();
    passwordMutation.reset();
    setSelectedUser(target);
  };

  return (
    <div className={settingsStyles.tabPanel}>
      <SettingsSection
        headingActions={(
          <ActionButton variant="primary" onClick={openCreate} size="compact">
            <FontAwesomeIcon icon={faPlus} />사용자 추가
          </ActionButton>
        )}
        title="사용자"
      >
        {usersQuery.isLoading && <ManagedUsersSkeleton rows={4} />}
        {usersQuery.error && <Notice state="error">{usersQuery.error.message}</Notice>}
        {!!usersQuery.data?.length && (
          <ul className={settingsStyles.managedUserList}>
            {sortManagedUsers(usersQuery.data).map((target) => {
              const manageable = canManageUser(currentUser, target);
              const isCurrent = target.id === currentUser.id;
              return (
                <li className={cx(settingsStyles.managedUserRow, target.is_active ? "" : settingsStyles.isInactive)} key={target.id}>
                  <ManagedUserAvatar target={target} />
                  <div className={settingsStyles.managedUserIdentity}>
                    <div className={settingsStyles.managedUserNameLine}>
                      <OverflowText as="strong" tooltip={target.username}>{target.username}</OverflowText>
                      <span className={cx(settingsStyles.managedUserBadge, settingsStyles[`role-${target.role}`])}>{managedUserRoleLabels[target.role]}</span>
                      {!target.is_active && <span className={cx(settingsStyles.managedUserBadge, settingsStyles["state-inactive"])}>비활성</span>}
                    </div>
                    <OverflowText tooltip={target.email}>{target.email}</OverflowText>
                    <OverflowText as="small" tooltip={`최근 로그인 · ${formatManagedUserTime(target.last_login)}`}>최근 로그인 · {formatManagedUserTime(target.last_login)}</OverflowText>
                  </div>
                  {manageable ? (
                    <ActionButton aria-label={`${target.username} 계정 관리`} onClick={() => openManage(target)} size="compact" variant="raised">
                      <FontAwesomeIcon icon={faPenToSquare} />관리
                    </ActionButton>
                  ) : (
                    <span className={settingsStyles.managedUserProtected}>{isCurrent ? "현재 계정" : "보호된 계정"}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsSection>

      <DialogPresence>{creating && (
        <ManagedUserCreateDialog
          currentUser={currentUser}
          error={createMutation.error}
          pending={createMutation.isPending}
          onClose={() => setCreating(false)}
          onCreate={(payload) => createMutation.mutate(payload)}
        />
      )}</DialogPresence>
      <DialogPresence>{selectedUser && (
        <ManagedUserDialog
          currentUser={currentUser}
          passwordError={passwordMutation.error}
          passwordPending={passwordMutation.isPending}
          target={selectedUser}
          updateError={updateMutation.error}
          updatePending={updateMutation.isPending}
          onClose={() => setSelectedUser(null)}
          onOpenPassword={() => passwordMutation.reset()}
          onResetPassword={(currentPassword, newPassword, resetSecurity, onDone) => passwordMutation.mutate({
            userId: selectedUser.id,
            currentPassword,
            newPassword,
            resetSecurity
          }, { onSuccess: onDone })}
          onUpdate={(patch, onDone) => updateMutation.mutate({ userId: selectedUser.id, patch }, { onSuccess: onDone })}
        />
      )}</DialogPresence>
    </div>
  );
}

function ManagedUserCreateDialog({
  currentUser,
  error,
  onClose,
  onCreate,
  pending
}: {
  currentUser: User;
  error: Error | null;
  onClose: () => void;
  onCreate: (payload: ManagedUserCreate) => void;
  pending: boolean;
}) {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [role, setRole] = useState<"user" | "admin">("user");
  const [mismatch, setMismatch] = useState(false);
  // A mismatch is checked before sending, so an earlier refusal no longer applies.
  const serverError = mismatch ? null : error;
  // The acting admin's password alone is not the new account's details.
  const dirty = Boolean(username.trim() || email.trim() || password || passwordConfirmation || role !== "user");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !email.trim() || !password || !passwordConfirmation || !currentPassword) return;
    if (password !== passwordConfirmation) {
      setMismatch(true);
      return;
    }
    onCreate({
      username: username.trim(),
      email: email.trim(),
      password,
      current_password: currentPassword,
      role: currentUser.is_superuser ? role : "user"
    });
  };

  return (
    <DialogFrame
      className={settingsStyles.managedUserDialog}
      closeDisabled={pending}
      dirty={dirty}
      discardDescription="입력한 사용자 정보는 저장되지 않습니다."
      onClose={onClose}
      title="사용자 추가"
    >
      <form className={settingsStyles.managedUserDialogForm} onSubmit={submit}>
        <input aria-hidden="true" autoComplete="username" className={settingsStyles.credentialUsername} name="username" readOnly tabIndex={-1} value={currentUser.email || currentUser.username} />
        <div className={settingsStyles.managedUserFormGrid}>
          <FormField label="사용자 이름">{(controlId) => <TextInput aria-invalid={isFieldError(serverError, "username") || undefined} autoComplete="off" id={controlId} onChange={(event) => setUsername(event.target.value)} required value={username} />}</FormField>
          <FormField label="이메일">{(controlId) => <TextInput aria-invalid={isFieldError(serverError, "email") || undefined} autoComplete="off" id={controlId} onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />}</FormField>
          <FormField label="초기 비밀번호">{(controlId) => <TextInput aria-invalid={isFieldError(serverError, "password") || undefined} autoComplete="new-password" id={controlId} onChange={(event) => { setPassword(event.target.value); setMismatch(false); }} required type="password" value={password} />}</FormField>
          <FormField label="초기 비밀번호 확인">{(controlId) => <TextInput aria-invalid={mismatch || undefined} autoComplete="new-password" id={controlId} onChange={(event) => { setPasswordConfirmation(event.target.value); setMismatch(false); }} required type="password" value={passwordConfirmation} />}</FormField>
          {currentUser.is_superuser && (
            <FormField label="역할">{(controlId) => (
              <>
                <Select id={controlId} onChange={(event) => setRole(event.target.value as "user" | "admin")} value={role}>
                  <option value="user">사용자</option>
                  <option value="admin">관리자</option>
                </Select>
                <Description as="span">관리자는 사용자 계정과 전역 제공자 설정을 변경할 수 있습니다.</Description>
              </>
            )}</FormField>
          )}
          <FormField className={currentUser.is_superuser ? "" : settingsStyles.managedUserActorPassword} label="현재 관리자 비밀번호">{(controlId) => <TextInput aria-invalid={isFieldError(serverError, "current_password") || undefined} autoComplete="current-password" id={controlId} onChange={(event) => setCurrentPassword(event.target.value)} required type="password" value={currentPassword} />}</FormField>
        </div>
        <FormError message={mismatch ? "초기 비밀번호가 일치하지 않습니다" : serverError?.message} />
        <div className={settingsStyles.managedUserDialogActions}>
          <ActionButton data-dialog-close type="button">취소</ActionButton>
          <ActionButton variant="primary" disabled={!username.trim() || !email.trim() || !password || !passwordConfirmation || !currentPassword} loading={pending} type="submit">
            {pending ? "추가하는 중" : "사용자 추가"}
          </ActionButton>
        </div>
      </form>
    </DialogFrame>
  );
}

/** Both steps keep their input until saved; saving one step closes only when the other has none. */
export function ManagedUserDialog({
  currentUser,
  onClose,
  onOpenPassword,
  onResetPassword,
  onUpdate,
  passwordError,
  passwordPending,
  target,
  updateError,
  updatePending
}: {
  currentUser: User;
  onClose: () => void;
  onOpenPassword: () => void;
  /** `onDone` runs after the reset succeeds. */
  onResetPassword: (currentPassword: string, newPassword: string, resetSecurity: boolean, onDone: () => void) => void;
  /** `onDone` runs after the update succeeds and `target` holds the saved account. */
  onUpdate: (patch: ManagedUserUpdate, onDone: () => void) => void;
  passwordError: Error | null;
  passwordPending: boolean;
  target: ManagedUser;
  updateError: Error | null;
  updatePending: boolean;
}) {
  const [view, setView] = useState<"manage" | "password">("manage");
  // Kept here, not in the stage forms, so switching stages keeps what was entered.
  const [account, setAccount] = useState<ManagedUserAccountDraft>(() => ({
    role: target.role === "admin" ? "admin" : "user",
    active: target.is_active
  }));
  const [password, setPassword] = useState<ManagedUserPasswordDraft>(emptyPasswordDraft);
  const accountChanges = managedUserAccountChanges(currentUser, target, account);
  const accountUnsaved = accountChanges.role || accountChanges.active;
  const passwordUnsaved = Boolean(password.newPassword || password.confirmation || password.resetSecurity);
  const unsaved = [accountUnsaved && "계정 설정", passwordUnsaved && "비밀번호 재설정"].filter(Boolean);

  // After one step saves, show the other step if it still holds input instead of dropping it.
  const continueOrClose = (otherView: "manage" | "password", otherUnsaved: boolean) => {
    if (otherUnsaved) setView(otherView);
    else onClose();
  };
  const updateAccount = (patch: ManagedUserUpdate) => onUpdate(patch, () => continueOrClose("password", passwordUnsaved));
  const resetPassword = (currentPassword: string, newPassword: string, resetSecurity: boolean) => {
    onResetPassword(currentPassword, newPassword, resetSecurity, () => {
      setPassword(emptyPasswordDraft);
      continueOrClose("manage", accountUnsaved);
    });
  };

  const openPassword = () => {
    onOpenPassword();
    setView("password");
  };
  const openManage = () => {
    setView("manage");
  };

  return (
    <DialogFrame
      backLabel="사용자 관리로 돌아가기"
      className={settingsStyles.managedUserDialog}
      closeDisabled={updatePending || passwordPending}
      dirty={unsaved.length > 0}
      discardDescription={`${unsaved.join("·")} 변경은 저장되지 않습니다.`}
      onBack={view === "password" ? openManage : undefined}
      onClose={onClose}
      stage={view}
      title={view === "manage" ? "사용자 관리" : `${target.username} 비밀번호 재설정`}
    >
      <div key={view}>
        {view === "manage" ? (
          <ManagedUserEditForm
            account={account}
            changes={accountChanges}
            currentUser={currentUser}
            setAccount={setAccount}
            onOpenPassword={openPassword}
            onUpdate={updateAccount}
            target={target}
            updateError={updateError}
            updatePending={updatePending}
          />
        ) : (
          <ManagedUserPasswordForm
            currentUser={currentUser}
            draft={password}
            error={passwordError}
            onResetPassword={resetPassword}
            pending={passwordPending}
            setDraft={setPassword}
            target={target}
          />
        )}
      </div>
    </DialogFrame>
  );
}

type ManagedUserAccountDraft = { role: "user" | "admin"; active: boolean };
type ManagedUserPasswordDraft = { newPassword: string; confirmation: string; resetSecurity: boolean };

const emptyPasswordDraft: ManagedUserPasswordDraft = { newPassword: "", confirmation: "", resetSecurity: false };

function managedUserAccountChanges(currentUser: User, target: ManagedUser, account: ManagedUserAccountDraft) {
  return {
    role: currentUser.is_superuser && account.role !== target.role,
    active: account.active !== target.is_active
  };
}

function ManagedUserEditForm({
  account,
  changes,
  currentUser,
  onOpenPassword,
  onUpdate,
  setAccount,
  target,
  updateError,
  updatePending
}: {
  account: ManagedUserAccountDraft;
  changes: ReturnType<typeof managedUserAccountChanges>;
  currentUser: User;
  onOpenPassword: () => void;
  onUpdate: (patch: ManagedUserUpdate) => void;
  setAccount: (update: (current: ManagedUserAccountDraft) => ManagedUserAccountDraft) => void;
  target: ManagedUser;
  updateError: Error | null;
  updatePending: boolean;
}) {
  const { active, role } = account;
  const [currentPassword, setCurrentPassword] = useState("");
  const { active: activeChanged, role: roleChanged } = changes;
  const hasAccountChanges = roleChanged || activeChanged;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!hasAccountChanges || !currentPassword) return;
    const patch: ManagedUserUpdate = { current_password: currentPassword };
    if (roleChanged) patch.role = role;
    if (activeChanged) patch.is_active = active;
    onUpdate(patch);
  };

  return (
    <form className={settingsStyles.managedUserDialogForm} onSubmit={submit}>
      <input aria-hidden="true" autoComplete="username" className={settingsStyles.credentialUsername} name="username" readOnly tabIndex={-1} value={currentUser.email || currentUser.username} />
      <div className={settingsStyles.managedUserDialogIdentity}>
        <ManagedUserAvatar target={target} />
        <div>
          <OverflowText as="strong" tooltip={target.username}>{target.username}</OverflowText>
          <OverflowText tooltip={target.email}>{target.email}</OverflowText>
        </div>
        <div className={settingsStyles.managedUserDialogBadges}>
          <span className={cx(settingsStyles.managedUserBadge, settingsStyles[`role-${target.role}`])}>{managedUserRoleLabels[target.role]}</span>
          <span className={cx(settingsStyles.managedUserBadge, settingsStyles[target.is_active ? "state-active" : "state-inactive"])}>{target.is_active ? "활성" : "비활성"}</span>
        </div>
      </div>

      <div>
        {currentUser.is_superuser && (
          <div className={settingsStyles.managedUserSettingRow}>
            <div><strong>역할</strong></div>
            <Select aria-label="역할" className={settingsStyles.managedUserRoleSelect} onChange={(event) => {
              const nextRole = event.target.value as "user" | "admin";
              setAccount((current) => ({ ...current, role: nextRole }));
            }} value={role}>
              <option value="user">사용자</option>
              <option value="admin">관리자</option>
            </Select>
          </div>
        )}
        <div className={settingsStyles.managedUserSettingRow}>
          <div><strong>계정 활성화</strong></div>
          <Switch checked={active} label={`${target.username} 계정 활성화`} onChange={(event) => {
            const nextActive = event.target.checked;
            setAccount((current) => ({ ...current, active: nextActive }));
          }} />
        </div>
      </div>

      <FormField label="현재 관리자 비밀번호">{(controlId) => <TextInput aria-invalid={isFieldError(updateError, "current_password") || undefined} autoComplete="current-password" id={controlId} onChange={(event) => setCurrentPassword(event.target.value)} required type="password" value={currentPassword} />}</FormField>
      <FormError message={updateError?.message} />

      <div className={settingsStyles.managedUserDialogFooter}>
        <ActionButton disabled={updatePending} onClick={onOpenPassword} type="button">
          <FontAwesomeIcon icon={faKey} />비밀번호 재설정
        </ActionButton>
        <div className={settingsStyles.managedUserDialogActions}>
          <ActionButton data-dialog-close type="button">취소</ActionButton>
          <ActionButton variant="primary" disabled={!hasAccountChanges || !currentPassword} loading={updatePending} type="submit">
            {updatePending ? "저장하는 중" : "변경 저장"}
          </ActionButton>
        </div>
      </div>
    </form>
  );
}

function ManagedUserPasswordForm({
  currentUser,
  draft,
  error,
  onResetPassword,
  pending,
  setDraft,
  target
}: {
  currentUser: User;
  draft: ManagedUserPasswordDraft;
  error: Error | null;
  onResetPassword: (currentPassword: string, newPassword: string, resetSecurity: boolean) => void;
  pending: boolean;
  setDraft: (update: (current: ManagedUserPasswordDraft) => ManagedUserPasswordDraft) => void;
  target: ManagedUser;
}) {
  const { confirmation: newPasswordConfirmation, newPassword, resetSecurity } = draft;
  const [currentPassword, setCurrentPassword] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const serverError = mismatch ? null : error;
  const setNewPassword = (value: string) => {
    setDraft((current) => ({ ...current, newPassword: value }));
    setMismatch(false);
  };
  const setNewPasswordConfirmation = (value: string) => {
    setDraft((current) => ({ ...current, confirmation: value }));
    setMismatch(false);
  };
  const setResetSecurity = (value: boolean) => setDraft((current) => ({ ...current, resetSecurity: value }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!newPassword || !newPasswordConfirmation || !currentPassword) return;
    if (newPassword !== newPasswordConfirmation) {
      setMismatch(true);
      return;
    }
    onResetPassword(currentPassword, newPassword, resetSecurity);
  };

  return (
    <form className={settingsStyles.managedUserDialogForm} onSubmit={submit}>
      <input aria-hidden="true" autoComplete="username" className={settingsStyles.credentialUsername} name="username" readOnly tabIndex={-1} value={currentUser.email || currentUser.username} />
      <p className={settingsStyles.managedUserPasswordDescription}>새 비밀번호를 설정하면 이 사용자의 기존 로그인 세션이 모두 만료됩니다.</p>
      <div className={settingsStyles.managedUserFormGrid}>
        <FormField label="새 비밀번호">{(controlId) => <TextInput aria-invalid={isFieldError(serverError, "new_password") || undefined} autoComplete="new-password" id={controlId} onChange={(event) => setNewPassword(event.target.value)} required type="password" value={newPassword} />}</FormField>
        <FormField label="새 비밀번호 확인">{(controlId) => <TextInput aria-invalid={mismatch || undefined} autoComplete="new-password" id={controlId} onChange={(event) => setNewPasswordConfirmation(event.target.value)} required type="password" value={newPasswordConfirmation} />}</FormField>
      </div>

      <div className={settingsStyles.managedUserSettingRow}>
        <div><strong>추가 인증 수단 초기화</strong><span>TOTP, 복구 코드와 등록된 패스키를 모두 삭제합니다.</span></div>
        <Switch checked={resetSecurity} label={`${target.username} 추가 인증 수단 초기화`} onChange={(event) => setResetSecurity(event.target.checked)} />
      </div>

      <FormField label="현재 관리자 비밀번호">{(controlId) => <TextInput aria-invalid={isFieldError(serverError, "current_password") || undefined} autoComplete="current-password" id={controlId} onChange={(event) => setCurrentPassword(event.target.value)} required type="password" value={currentPassword} />}</FormField>
      <FormError message={mismatch ? "새 비밀번호가 일치하지 않습니다" : serverError?.message} />

      <div className={cx(settingsStyles.managedUserDialogActions, settingsStyles.managedUserPasswordActions)}>
        <ActionButton data-dialog-close type="button">취소</ActionButton>
        <ActionButton variant="primary" disabled={!newPassword || !newPasswordConfirmation || !currentPassword} loading={pending} type="submit">
          {pending ? "재설정하는 중" : resetSecurity ? "비밀번호 및 인증 수단 재설정" : "비밀번호 재설정"}
        </ActionButton>
      </div>
    </form>
  );
}
