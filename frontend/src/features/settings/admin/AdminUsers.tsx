import { useT, type Translate } from "../../../i18n";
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
import { ActionButton, Description, FormError, FormField, LoadError, OverflowText, PasswordField, Select, SettingsSection, Switch, TextInput } from "../../../components/ui";
import { putChanged } from "../../../lib/mutationQueue";
import { queryKeys } from "../../../lib/queryKeys";
import { cx } from "../../../lib/cx";
import { formatDateTime } from "../../../lib/format";
import type { UserPreferences } from "../../../types/preferences";
import settingsStyles from "../settings.module.css";

const managedUserRoleLabels = (t: Translate): Record<ManagedUserRole, string> => ({
  owner: t("settings.adminUsers.owner"),
  admin: t("settings.adminUsers.admin"),
  user: t("settings.adminUsers.user")
});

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

function formatManagedUserTime(t: Translate, value: string | null, preferences: UserPreferences) {
  return (value && formatDateTime(value, preferences)) || t("settings.adminUsers.noLogin");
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

export default function AdminUsersPanel({ currentUser, preferences }: { currentUser: User; preferences: UserPreferences }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [creating, setCreating] = useState(false);
  const [selectedUser, setSelectedUser] = useState<ManagedUser | null>(null);
  const usersQuery = useQuery({ queryKey: queryKeys.managedUsers, queryFn: listManagedUsers });

  const createMutation = useMutation({
    mutationFn: createManagedUser,
    onSuccess: async (created) => {
      await putChanged<ManagedUser[]>(queryClient, queryKeys.managedUsers, (users) => sortManagedUsers([...(users ?? []), created]));
      setCreating(false);
    }
  });
  const updateMutation = useMutation({
    mutationFn: ({ userId, patch }: { userId: number; patch: ManagedUserUpdate }) => updateManagedUser(userId, patch),
    onSuccess: async (updated) => {
      await putChanged<ManagedUser[]>(queryClient, queryKeys.managedUsers, (users) => sortManagedUsers((users ?? []).map((user) => user.id === updated.id ? updated : user)));
      // The dialog decides whether to close: another step may still hold unsaved input.
      setSelectedUser((current) => current?.id === updated.id ? updated : current);
      showToast(t("settings.adminUsers.updated", { username: updated.username }));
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
      showToast(result.security_reset ? t("settings.adminUsers.securityReset") : t("settings.adminUsers.passwordReset"));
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
            <FontAwesomeIcon icon={faPlus} />{t("settings.adminUsers.add")}</ActionButton>
        )}
        title={t("settings.tabs.users")}
      >
        {usersQuery.isLoading && <ManagedUsersSkeleton />}
        {usersQuery.error && <LoadError disabled={usersQuery.isFetching} message={usersQuery.error.message} onRetry={() => void usersQuery.refetch()} />}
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
                      <span className={cx(settingsStyles.managedUserBadge, settingsStyles[`role-${target.role}`])}>{managedUserRoleLabels(t)[target.role]}</span>
                      {!target.is_active && <span className={cx(settingsStyles.managedUserBadge, settingsStyles["state-inactive"])}>{t("settings.adminUsers.inactive")}</span>}
                    </div>
                    <OverflowText tooltip={target.email}>{target.email}</OverflowText>
                    <OverflowText as="small" tooltip={t("settings.adminUsers.lastLogin", { time: formatManagedUserTime(t, target.last_login, preferences) })}>{t("settings.adminUsers.lastLogin", { time: formatManagedUserTime(t, target.last_login, preferences) })}</OverflowText>
                  </div>
                  {manageable ? (
                    <ActionButton aria-label={t("settings.adminUsers.manageLabel", { username: target.username })} onClick={() => openManage(target)} size="compact" variant="raised">
                      <FontAwesomeIcon icon={faPenToSquare} />{t("settings.adminUsers.manage")}</ActionButton>
                  ) : (
                    <span className={settingsStyles.managedUserProtected}>{isCurrent ? t("settings.adminUsers.current") : t("settings.adminUsers.protected")}</span>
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
  const t = useT();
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
      discardDescription={t("settings.adminUsers.discard")}
      onClose={onClose}
      title={t("settings.adminUsers.addTitle")}
    >
      <form className={settingsStyles.managedUserDialogForm} onSubmit={submit}>
        <input aria-hidden="true" autoComplete="username" className={settingsStyles.credentialUsername} name="username" readOnly tabIndex={-1} value={currentUser.email || currentUser.username} />
        <div className={settingsStyles.managedUserFormGrid}>
          <FormField label={t("settings.adminUsers.username")}>{(controlId) => <TextInput aria-invalid={isFieldError(serverError, "username") || undefined} autoComplete="off" id={controlId} onChange={(event) => setUsername(event.target.value)} required value={username} />}</FormField>
          <FormField label={t("settings.adminUsers.email")}>{(controlId) => <TextInput aria-invalid={isFieldError(serverError, "email") || undefined} autoComplete="off" id={controlId} onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />}</FormField>
          <PasswordField autoComplete="new-password" ignorePasswordManagers invalid={isFieldError(serverError, "password")} label={t("settings.adminUsers.initialPassword")} name="new-password" onChange={(value) => { setPassword(value); setMismatch(false); }} value={password} />
          <PasswordField autoComplete="new-password" ignorePasswordManagers invalid={mismatch} label={t("settings.adminUsers.initialPasswordConfirmation")} name="new-password-confirmation" onChange={(value) => { setPasswordConfirmation(value); setMismatch(false); }} value={passwordConfirmation} />
          {currentUser.is_superuser && (
            <FormField label={t("settings.adminUsers.role")}>{(controlId) => (
              <>
                <Select id={controlId} onChange={(event) => setRole(event.target.value as "user" | "admin")} value={role}>
                  <option value="user">{t("settings.adminUsers.user")}</option>
                  <option value="admin">{t("settings.adminUsers.admin")}</option>
                </Select>
                <Description as="span">{t("settings.adminUsers.adminDescription")}</Description>
              </>
            )}</FormField>
          )}
          <PasswordField autoComplete="current-password" className={currentUser.is_superuser ? "" : settingsStyles.managedUserActorPassword} invalid={isFieldError(serverError, "current_password")} label={t("settings.adminUsers.currentAdminPassword")} name="current-password" onChange={setCurrentPassword} value={currentPassword} />
        </div>
        <FormError message={mismatch ? t("settings.adminUsers.initialPasswordMismatch") : serverError?.message} />
        <div className={settingsStyles.managedUserDialogActions}>
          <ActionButton data-dialog-close type="button">{t("common.dialogConfirm.cancel")}</ActionButton>
          <ActionButton variant="primary" disabled={!username.trim() || !email.trim() || !password || !passwordConfirmation || !currentPassword} loading={pending} type="submit">
            {pending ? t("settings.adminUsers.adding") : t("settings.adminUsers.add")}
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
  const t = useT();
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
  const unsaved = [accountUnsaved && t("settings.adminUsers.accountSettings"), passwordUnsaved && t("settings.adminUsers.passwordChangesLabel")].filter(Boolean);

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
      backLabel={t("settings.adminUsers.back")}
      className={settingsStyles.managedUserDialog}
      closeDisabled={updatePending || passwordPending}
      dirty={unsaved.length > 0}
      discardDescription={t("settings.adminUsers.discardChanges", { changes: unsaved.join(", ") })}
      onBack={view === "password" ? openManage : undefined}
      onClose={onClose}
      stage={view}
      title={view === "manage" ? t("settings.adminUsers.title") : t("settings.adminUsers.resetPasswordTitle", { username: target.username })}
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
  const t = useT();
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
          <span className={cx(settingsStyles.managedUserBadge, settingsStyles[`role-${target.role}`])}>{managedUserRoleLabels(t)[target.role]}</span>
          <span className={cx(settingsStyles.managedUserBadge, settingsStyles[target.is_active ? "state-active" : "state-inactive"])}>{target.is_active ? t("settings.adminUsers.active") : t("settings.adminUsers.inactive")}</span>
        </div>
      </div>

      <div>
        {currentUser.is_superuser && (
          <div className={settingsStyles.managedUserSettingRow}>
            <div><strong>{t("settings.adminUsers.role")}</strong></div>
            <Select aria-label={t("settings.adminUsers.role")} className={settingsStyles.managedUserRoleSelect} onChange={(event) => {
              const nextRole = event.target.value as "user" | "admin";
              setAccount((current) => ({ ...current, role: nextRole }));
            }} value={role}>
              <option value="user">{t("settings.adminUsers.user")}</option>
              <option value="admin">{t("settings.adminUsers.admin")}</option>
            </Select>
          </div>
        )}
        <div className={settingsStyles.managedUserSettingRow}>
          <div><strong>{t("settings.adminUsers.activate")}</strong></div>
          <Switch checked={active} label={t("settings.adminUsers.activateLabel", { username: target.username })} onChange={(event) => {
            const nextActive = event.target.checked;
            setAccount((current) => ({ ...current, active: nextActive }));
          }} />
        </div>
      </div>

      <PasswordField autoComplete="current-password" invalid={isFieldError(updateError, "current_password")} label={t("settings.adminUsers.currentAdminPassword")} name="current-password" onChange={setCurrentPassword} value={currentPassword} />
      <FormError message={updateError?.message} />

      <div className={settingsStyles.managedUserDialogFooter}>
        <ActionButton disabled={updatePending} onClick={onOpenPassword} type="button">
          <FontAwesomeIcon icon={faKey} />{t("settings.adminUsers.resetPassword")}</ActionButton>
        <div className={settingsStyles.managedUserDialogActions}>
          <ActionButton data-dialog-close type="button">{t("common.dialogConfirm.cancel")}</ActionButton>
          <ActionButton variant="primary" disabled={!hasAccountChanges || !currentPassword} loading={updatePending} type="submit">
            {updatePending ? t("settings.adminUsers.saving") : t("settings.adminUsers.save")}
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
  const t = useT();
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
      <p className={settingsStyles.managedUserPasswordDescription}>{t("settings.adminUsers.passwordDescription")}</p>
      <div className={settingsStyles.managedUserFormGrid}>
        <PasswordField autoComplete="new-password" ignorePasswordManagers invalid={isFieldError(serverError, "new_password")} label={t("settings.adminUsers.newPassword")} name="new-password" onChange={setNewPassword} value={newPassword} />
        <PasswordField autoComplete="new-password" ignorePasswordManagers invalid={mismatch} label={t("settings.adminUsers.newPasswordConfirmation")} name="new-password-confirmation" onChange={setNewPasswordConfirmation} value={newPasswordConfirmation} />
      </div>

      <div className={settingsStyles.managedUserSettingRow}>
        <div><strong>{t("settings.adminUsers.resetSecurity")}</strong><span>{t("settings.adminUsers.resetSecurityDescription")}</span></div>
        <Switch checked={resetSecurity} label={t("settings.adminUsers.resetSecurityLabel", { username: target.username })} onChange={(event) => setResetSecurity(event.target.checked)} />
      </div>

      <PasswordField autoComplete="current-password" invalid={isFieldError(serverError, "current_password")} label={t("settings.adminUsers.currentAdminPassword")} name="current-password" onChange={setCurrentPassword} value={currentPassword} />
      <FormError message={mismatch ? t("settings.adminUsers.passwordMismatch") : serverError?.message} />

      <div className={cx(settingsStyles.managedUserDialogActions, settingsStyles.managedUserPasswordActions)}>
        <ActionButton data-dialog-close type="button">{t("common.dialogConfirm.cancel")}</ActionButton>
        <ActionButton variant="primary" disabled={!newPassword || !newPasswordConfirmation || !currentPassword} loading={pending} type="submit">
          {pending ? t("settings.adminUsers.resetting") : resetSecurity ? t("settings.adminUsers.resetPasswordAndSecurity") : t("settings.adminUsers.resetPassword")}
        </ActionButton>
      </div>
    </form>
  );
}
