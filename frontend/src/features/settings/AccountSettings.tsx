import { faCamera } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, lazy, Suspense, useEffect, useRef, useState } from "react";

import { changePassword, deleteAvatar, updateProfile, uploadAvatar } from "../../api/auth";
import { ApiError } from "../../api/client";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { UserAvatar } from "../../components/layout/AppChrome";
import { ActionButton, FormField, LoadingSpinner, Notice, PasswordField, SettingsSection } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { useObjectUrl } from "../../components/artwork/imageProcessing";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import type { User } from "../../types/auth";
import type { UserPreferences } from "../../types/preferences";
import { AvatarCropDialog } from "./AvatarCropDialog";
import { SecurityReauthDialog } from "./security/SecurityReauthDialog";
import settingsStyles from "./settings.module.css";

type AvatarUpdate =
  | { kind: "keep" }
  | { kind: "remove" }
  | { kind: "replace"; file: File };

const SecuritySettingsPanel = lazy(() =>
  import("./security/SecuritySettings").then((module) => ({ default: module.SecuritySettingsPanel }))
);

export function AccountSettings({ preferences, user }: { preferences: UserPreferences; user: User }) {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [avatarError, setAvatarError] = useState("");
  const [avatarFile, setAvatarFile] = useState<File>();
  const [avatarUpdate, setAvatarUpdate] = useState<AvatarUpdate>({ kind: "keep" });
  const avatarPreviewUrl = useObjectUrl(avatarUpdate.kind === "replace" ? avatarUpdate.file : undefined);
  const [profileReauthOpen, setProfileReauthOpen] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const profileChanged = username.trim() !== user.username || email.trim() !== user.email;
  const profileDraftChanged = profileChanged || avatarUpdate.kind !== "keep";

  const profileMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: async () => {
      const updatedUser = profileChanged
        ? await updateProfile(username.trim(), email.trim())
        : user;
      const updatedPreferences = avatarUpdate.kind === "replace"
        ? await uploadAvatar(avatarUpdate.file)
        : avatarUpdate.kind === "remove"
          ? await deleteAvatar()
          : undefined;
      return { updatedPreferences, updatedUser };
    },
    onSuccess: ({ updatedPreferences, updatedUser }) => {
      setProfileReauthOpen(false);
      queryClient.setQueryData(queryKeys.app.user, updatedUser);
      if (updatedPreferences) queryClient.setQueryData(queryKeys.preferences, updatedPreferences);
      setAvatarUpdate({ kind: "keep" });
      setAvatarError("");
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
      void queryClient.invalidateQueries({ queryKey: queryKeys.preferences });
    }
  });
  const passwordMutation = useMutation({
    mutationFn: () => changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    }
  });
  useEffect(() => setUsername(user.username), [user.username]);
  useEffect(() => setEmail(user.email), [user.email]);
  const submitProfile = (event: FormEvent) => {
    event.preventDefault();
    if (username.trim() && email.trim() && profileDraftChanged) profileMutation.mutate();
  };
  const submitPassword = (event: FormEvent) => {
    event.preventDefault();
    if (newPassword && newPassword === confirmPassword) passwordMutation.mutate();
  };
  const selectAvatar = (file?: File) => {
    if (!file) return;
    setAvatarError("");
    try {
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
        throw new Error("PNG, JPEG, WebP 이미지만 사용할 수 있습니다");
      if (file.size > 10 * 1024 * 1024) throw new Error("10MB 이하 이미지를 선택해 주세요");
      profileMutation.reset();
      setAvatarFile(file);
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : "프로필 사진을 처리하지 못했습니다");
    }
  };
  const applyAvatar = async (file: File) => {
    setAvatarError("");
    setAvatarUpdate({ kind: "replace", file });
    setAvatarFile(undefined);
  };
  const avatar = avatarUpdate.kind === "replace"
    ? avatarPreviewUrl
    : avatarUpdate.kind === "remove" ? "" : preferences.avatar_data_url;

  return (
    <>
      <div className={settingsStyles.tabPanel}>
        <SettingsSection className="accountSettings" title="프로필">
          <div className={settingsStyles.avatarEditor}>
            <UserAvatar avatar={avatar} username={username || user.username} />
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
                disabled={profileMutation.isPending}
                onClick={() => avatarInputRef.current?.click()}
                size="compact"
              >
                <FontAwesomeIcon icon={faCamera} />
                사진 선택
              </ActionButton>
              {avatar && (
                <ActionButton
                  disabled={profileMutation.isPending}
                  onClick={() => setAvatarUpdate({ kind: "remove" })}
                  size="compact"
                  variant="danger"
                >
                  삭제
                </ActionButton>
              )}
              {avatarUpdate.kind !== "keep" && (
                <ActionButton disabled={profileMutation.isPending} onClick={() => setAvatarUpdate({ kind: "keep" })} size="compact">
                  사진 변경 취소
                </ActionButton>
              )}
            </div>
          </div>
          <form className={settingsStyles.profileForm} onSubmit={submitProfile}>
            <FormField label="이름">
              {(controlId) => (
                <input
                  autoComplete="username"
                  className="formControl"
                  id={controlId}
                  name="username"
                  onChange={(event) => setUsername(event.target.value)}
                  required
                  value={username}
                />
              )}
            </FormField>
            <FormField label="이메일">
              {(controlId) => (
                <input
                  autoComplete="email"
                  className="formControl"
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
                disabled={!username.trim() || !email.trim() || !profileDraftChanged}
                loading={profileMutation.isPending}
                loadingLabel="저장 중"
                type="submit"
                variant="primary"
              >
                저장
              </ActionButton>
            </div>
          </form>
          {profileMutation.error && <Notice state="error">{profileMutation.error.message}</Notice>}
          {profileMutation.isSuccess && <Notice state="success">프로필을 변경했습니다</Notice>}
          {avatarError && <Notice state="error">{avatarError}</Notice>}
        </SettingsSection>
        <SettingsSection title="비밀번호">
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
              label="현재 비밀번호"
              name="current-password"
              onChange={setCurrentPassword}
              value={currentPassword}
            />
            <PasswordField
              autoComplete="new-password"
              label="새 비밀번호"
              name="new-password"
              onChange={setNewPassword}
              value={newPassword}
            />
            <PasswordField
              autoComplete="new-password"
              label="새 비밀번호 확인"
              name="new-password-confirmation"
              onChange={setConfirmPassword}
              value={confirmPassword}
            />
            <ActionButton
              className={settingsStyles.passwordSubmit}
              disabled={!newPassword || newPassword !== confirmPassword}
              loading={passwordMutation.isPending}
              loadingLabel="저장 중"
              type="submit"
              variant="primary"
            >
              저장
            </ActionButton>
          </form>
          {newPassword && confirmPassword && newPassword !== confirmPassword && (
            <Notice state="error">새 비밀번호가 일치하지 않습니다</Notice>
          )}
          {passwordMutation.error && <Notice state="error">{passwordMutation.error.message}</Notice>}
          {passwordMutation.isSuccess && <Notice state="success">비밀번호를 변경했습니다</Notice>}
        </SettingsSection>
        <Suspense
          fallback={
            <div className="sectionLoading">
              <LoadingSpinner label="보안 설정 화면을 불러오는 중입니다" />
            </div>
          }
        >
          <SecuritySettingsPanel username={user.email || user.username} />
        </Suspense>
      </div>
      <DialogPresence>{avatarFile && (
        <AvatarCropDialog
          error={avatarError}
          file={avatarFile}
          onClose={() => setAvatarFile(undefined)}
          onSave={applyAvatar}
          saving={false}
        />
      )}</DialogPresence>
      <DialogPresence>{profileReauthOpen && (
        <SecurityReauthDialog
          description="이메일을 변경하기 전에"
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
