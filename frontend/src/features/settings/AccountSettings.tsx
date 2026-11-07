import { useT } from "../../i18n";
import { faCamera } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, lazy, Suspense, useEffect, useRef, useState } from "react";

import { changePassword, deleteAvatar, updateProfile, uploadAvatar } from "../../api/auth";
import { ApiError, isFieldError } from "../../api/client";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { ActionButton, FormError, FormField, LoadingState, PasswordField, SettingsSection, TextInput, UserAvatar } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import type { User } from "../../types/auth";
import type { UserPreferences } from "../../types/preferences";
import { AvatarCropDialog } from "./AvatarCropDialog";
import { SecurityReauthDialog } from "./security/SecurityReauthDialog";
import settingsStyles from "./settings.module.css";

const SecuritySettingsPanel = lazy(() =>
  import("./security/SecuritySettings").then((module) => ({ default: module.SecuritySettingsPanel }))
);

export function AccountSettings({ preferences, user }: { preferences: UserPreferences; user: User }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMismatch, setPasswordMismatch] = useState(false);
  const [avatarFile, setAvatarFile] = useState<File>();
  const [profileReauthOpen, setProfileReauthOpen] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const profileChanged = username.trim() !== user.username || email.trim() !== user.email;

  const profileMutation = useMutation({
    mutationFn: () => updateProfile(username.trim(), email.trim()),
    onSuccess: (updatedUser) => {
      setProfileReauthOpen(false);
      queryClient.setQueryData(queryKeys.app.user, updatedUser);
      showToast(t("settings.account.profileUpdated"));
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        error.status === 403 &&
        email.trim().toLowerCase() !== user.email.trim().toLowerCase()
      ) {
        setProfileReauthOpen(true);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.app.user });
    }
  });
  // The photo is saved on its own as soon as it is chosen, apart from the name and email.
  const avatarMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: (file: File | null) => file ? uploadAvatar(file) : deleteAvatar(),
    onSuccess: (updatedPreferences, file) => {
      queryClient.setQueryData(queryKeys.preferences, updatedPreferences);
      setAvatarFile(undefined);
      showToast(file ? t("settings.account.avatarUpdated") : t("settings.account.avatarDeleted"));
    },
    onError: (error, file) => {
      // A failed upload is shown in the crop dialog, which stays open.
      if (!file) showToast(error.message, "error");
      void queryClient.invalidateQueries({ queryKey: queryKeys.preferences });
    }
  });
  const passwordMutation = useMutation({
    mutationFn: () => changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      showToast(t("settings.account.passwordUpdated"));
    }
  });
  useEffect(() => setUsername(user.username), [user.username]);
  useEffect(() => setEmail(user.email), [user.email]);
  const submitProfile = (event: FormEvent) => {
    event.preventDefault();
    if (username.trim() && email.trim() && profileChanged) profileMutation.mutate();
  };
  const submitPassword = (event: FormEvent) => {
    event.preventDefault();
    if (!currentPassword || !newPassword || !confirmPassword) return;
    if (newPassword !== confirmPassword) {
      passwordMutation.reset();
      setPasswordMismatch(true);
      return;
    }
    passwordMutation.mutate();
  };
  const selectAvatar = (file?: File) => {
    if (!file) return;
    try {
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
        throw new Error(t("common.artwork.invalidType"));
      if (file.size > 10 * 1024 * 1024) throw new Error(t("settings.account.imageTooLarge"));
      avatarMutation.reset();
      setAvatarFile(file);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t("settings.account.avatarFailed"), "error");
    }
  };
  const avatar = preferences.avatar_data_url;

  return (
    <>
      <div className={settingsStyles.tabPanel}>
        <SettingsSection title={t("settings.account.profile")}>
          <div className={settingsStyles.avatarEditor}>
            <UserAvatar avatar={avatar} className={settingsStyles.avatarEditorAvatar} username={username || user.username} />
            <div className={settingsStyles.avatarActions}>
              <input
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(event) => {
                  selectAvatar(event.target.files?.[0]);
                  event.currentTarget.value = "";
                }}
                ref={avatarInputRef}
                type="file"
              />
              <ActionButton
                disabled={avatarMutation.isPending}
                onClick={() => avatarInputRef.current?.click()}
                size="compact"
              >
                <FontAwesomeIcon icon={faCamera} />
                {t("settings.account.selectPhoto")}
              </ActionButton>
              {avatar && (
                <ActionButton
                  disabled={avatarMutation.isPending}
                  loading={avatarMutation.isPending && avatarMutation.variables === null}
                  loadingLabel={t("settings.account.deleting")}
                  onClick={() => avatarMutation.mutate(null)}
                  size="compact"
                  variant="danger"
                >
                  {t("settings.account.delete")}
                </ActionButton>
              )}
            </div>
          </div>
          <form className={settingsStyles.profileForm} onSubmit={submitProfile}>
            <FormField label={t("settings.account.username")}>
              {(controlId) => (
                <TextInput
                  aria-invalid={isFieldError(profileMutation.error, "username") || undefined}
                  autoComplete="nickname"
                  id={controlId}
                  name="username"
                  onChange={(event) => setUsername(event.target.value)}
                  required
                  value={username}
                />
              )}
            </FormField>
            <FormField label={t("settings.account.email")}>
              {(controlId) => (
                <TextInput
                  aria-invalid={isFieldError(profileMutation.error, "email") || undefined}
                  autoComplete="email"
                  id={controlId}
                  name="email"
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  type="email"
                  value={email}
                />
              )}
            </FormField>
            <div className={settingsStyles.profileActions}>
              <ActionButton
                disabled={!username.trim() || !email.trim() || !profileChanged}
                loading={profileMutation.isPending}
                loadingLabel={t("common.artworkCropStage.saving")}
                type="submit"
                variant="primary"
              >
                {t("common.artworkFocusStage.save")}
              </ActionButton>
            </div>
            <FormError className={settingsStyles.profileError} message={profileMutation.error?.message} />
          </form>
        </SettingsSection>
        <SettingsSection title={t("settings.account.password")}>
          <form className={settingsStyles.passwordChangeForm} onSubmit={submitPassword}>
            <input
              aria-hidden="true"
              autoComplete="username"
              className={settingsStyles.credentialUsername}
              name="username"
              readOnly
              tabIndex={-1}
              value={user.email || user.username}
            />
            <PasswordField
              autoComplete="current-password"
              invalid={isFieldError(passwordMutation.error, "current_password")}
              label={t("settings.account.currentPassword")}
              name="current-password"
              onChange={setCurrentPassword}
              value={currentPassword}
            />
            <PasswordField
              autoComplete="new-password"
              invalid={isFieldError(passwordMutation.error, "new_password")}
              label={t("settings.account.newPassword")}
              name="new-password"
              onChange={(value) => {
                setNewPassword(value);
                setPasswordMismatch(false);
              }}
              value={newPassword}
            />
            <PasswordField
              autoComplete="new-password"
              invalid={passwordMismatch}
              label={t("settings.account.newPasswordConfirmation")}
              name="new-password-confirmation"
              onChange={(value) => {
                setConfirmPassword(value);
                setPasswordMismatch(false);
              }}
              value={confirmPassword}
            />
            <FormError message={passwordMismatch ? t("settings.account.passwordMismatch") : passwordMutation.error?.message} />
            <ActionButton
              className={settingsStyles.passwordSubmit}
              disabled={!currentPassword || !newPassword || !confirmPassword}
              loading={passwordMutation.isPending}
              loadingLabel={t("common.artworkCropStage.saving")}
              type="submit"
              variant="primary"
            >
              {t("common.artworkFocusStage.save")}
            </ActionButton>
          </form>
        </SettingsSection>
        <Suspense
          fallback={
            <LoadingState label={t("settings.account.loadingSecurity")} />
          }
        >
          <SecuritySettingsPanel preferences={preferences} username={user.email || user.username} />
        </Suspense>
      </div>
      <DialogPresence>{avatarFile && (
        <AvatarCropDialog
          file={avatarFile}
          onClose={() => setAvatarFile(undefined)}
          onSave={async (file) => {
            await avatarMutation.mutateAsync(file);
          }}
          saving={avatarMutation.isPending}
        />
      )}</DialogPresence>
      <DialogPresence>{profileReauthOpen && (
        <SecurityReauthDialog
          description={t("settings.account.beforeEmailChange")}
          onAuthenticated={() => {
            setProfileReauthOpen(false);
            profileMutation.mutate();
          }}
          onClose={() => {
            setProfileReauthOpen(false);
            profileMutation.reset();
          }}
          username={user.email || user.username}
        />
      )}</DialogPresence>
    </>
  );
}
