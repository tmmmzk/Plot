import { invalidateTrackingQueries } from "../../lib/trackingCache";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import {
  faArrowUpRightFromSquare,
  faCamera,
  faDownload,
  faKey,
  faRotate,
  faTrashCan,
  faUpload
} from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  ApiError,
  changePassword,
  clearSearchCache,
  deleteAvatar,
  exportUserData,
  healthcheckProvider,
  importUserData,
  listProviders,
  updatePreferences,
  updateProfile,
  updateProvider,
  uploadAvatar
} from "../../api";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { UserAvatar } from "../../components/layout/AppChrome";
import {
  getMediaTypeLabel,
  getProviderHealthLabel
} from "../../lib/media";
import { clearClientImageCaches } from "../../lib/cache";
import { SecurityReauthDialog } from "./security/SecurityReauthDialog";
import { SearchSourceSettings } from "./SearchSourceSettings";
import type { SettingsTab } from "../../app/routing";
import type { Provider, ProviderPatch, User, UserPreferences, UserPreferencesPatch } from "../../types";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, FormField, IconButton, LoadingSpinner, Notice, PageHeading, PasswordField, ProvidersSkeleton, SettingsSection, Switch } from "../../components/ui";

const AdminUsersPanel = lazy(() => import("./admin/AdminUsers"));
const AuthPosterSettingsPanel = lazy(() => import("./admin/AuthPosterSettings"));
const NotificationSettingsPanel = lazy(() => import("./NotificationSettings"));
const SecuritySettingsPanel = lazy(() =>
  import("./security/SecuritySettings").then((module) => ({ default: module.SecuritySettingsPanel }))
);
const APP_VERSION = import.meta.env.VITE_APP_VERSION?.trim() || "development";
const providerUpdateMutationKey = ["provider", "update"] as const;
const providerHealthMutationKey = ["provider", "health"] as const;
const providerCredentialFields: Record<string, Array<{ key: string; label: string }>> = {
  tmdb: [
    { key: "api_key", label: "API 키" },
    { key: "access_token", label: "액세스 토큰" }
  ],
  igdb: [
    { key: "client_id", label: "Client ID" },
    { key: "client_secret", label: "Client Secret" },
    { key: "access_token", label: "액세스 토큰" }
  ],
  "kakao-books": [{ key: "rest_api_key", label: "REST API 키" }],
  "national-library-korea": [{ key: "cert_key", label: "인증키" }]
};

export function SettingsScreen({
  activeTab,
  onTabChange,
  preferences,
  user
}: {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  preferences: UserPreferences;
  user: User;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [avatarError, setAvatarError] = useState("");
  const [profileReauthOpen, setProfileReauthOpen] = useState(false);
  const [cacheDeleteConfirmOpen, setCacheDeleteConfirmOpen] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const dataImportInputRef = useRef<HTMLInputElement>(null);
  const providersQuery = useQuery({ queryKey: ["providers"], queryFn: listProviders, enabled: user.is_staff && activeTab === "providers" });
  const profileMutation = useMutation({
    mutationFn: () => updateProfile(username.trim(), email.trim()),
    onSuccess: (updated) => {
      setProfileReauthOpen(false);
      queryClient.setQueryData(["me"], updated);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 403 && email.trim().toLowerCase() !== user.email.trim().toLowerCase()) {
        setProfileReauthOpen(true);
      }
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
  const preferencesMutation = useMutation({
    mutationFn: updatePreferences,
    onSuccess: (updated) => queryClient.setQueryData(["preferences"], updated)
  });
  const avatarMutation = useMutation({
    mutationFn: uploadAvatar,
    onSuccess: (updated) => {
      queryClient.setQueryData(["preferences"], updated);
      setAvatarError("");
    }
  });
  const avatarDeleteMutation = useMutation({
    mutationFn: deleteAvatar,
    onSuccess: (updated) => queryClient.setQueryData(["preferences"], updated)
  });
  const updateProviderCache = (updated: Provider) => {
    queryClient.setQueryData<Provider[]>(["providers"], (providers) => providers?.map((provider) => (
      provider.provider_key === updated.provider_key ? updated : provider
    )));
  };
  const updateMutation = useMutation({
    mutationKey: providerUpdateMutationKey,
    mutationFn: ({ providerKey, patch }: { providerKey: string; patch: ProviderPatch }) => updateProvider(providerKey, patch),
    onMutate: async ({ providerKey, patch }) => {
      const enabled = patch.enabled;
      if (enabled === undefined) return undefined;
      await queryClient.cancelQueries({ queryKey: ["providers"] });
      const previousProviders = queryClient.getQueryData<Provider[]>(["providers"]);
      const previousProvider = previousProviders?.find((provider) => provider.provider_key === providerKey);
      queryClient.setQueryData<Provider[]>(["providers"], (providers) => providers?.map((provider) => (
        provider.provider_key === providerKey ? { ...provider, enabled } : provider
      )));
      return { previousProvider };
    },
    onError: (error, { providerKey }, context) => {
      const previousProvider = context?.previousProvider;
      if (previousProvider) {
        queryClient.setQueryData<Provider[]>(["providers"], (providers) => providers?.map((provider) => (
          provider.provider_key === providerKey ? previousProvider : provider
        )));
      }
      showToast(error.message || "제공자 설정을 저장하지 못했습니다", "error");
    },
    onSuccess: async (updated) => {
      updateProviderCache(updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["search"] }),
        queryClient.invalidateQueries({ queryKey: ["catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["media-structure"] }),
        queryClient.invalidateQueries({ queryKey: ["catalog-structure"] }),
        queryClient.invalidateQueries({ queryKey: ["media-structures"] }),
        queryClient.invalidateQueries({ queryKey: ["search-source-options"] })
      ]);
    }
  });
  const healthMutation = useMutation({
    mutationKey: providerHealthMutationKey,
    mutationFn: healthcheckProvider,
    onError: (error) => showToast(error.message || "제공자 상태를 확인하지 못했습니다", "error"),
    onSuccess: updateProviderCache
  });
  const pendingProviderUpdateKeys = useMutationState<string>({
    filters: { exact: true, mutationKey: providerUpdateMutationKey, status: "pending" },
    select: (mutation) => (mutation.state.variables as { providerKey: string }).providerKey
  });
  const pendingProviderHealthKeys = useMutationState<string>({
    filters: { exact: true, mutationKey: providerHealthMutationKey, status: "pending" },
    select: (mutation) => mutation.state.variables as string
  });
  const pendingProviderUpdateKeySet = useMemo(() => new Set(pendingProviderUpdateKeys), [pendingProviderUpdateKeys]);
  const pendingProviderHealthKeySet = useMemo(() => new Set(pendingProviderHealthKeys), [pendingProviderHealthKeys]);
  const cacheClearMutation = useMutation({
    mutationFn: async () => {
      await Promise.all([clearSearchCache(), clearClientImageCaches()]);
    },
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ["search"] });
      queryClient.removeQueries({ queryKey: ["catalog"] });
      queryClient.removeQueries({ queryKey: ["media-structure"] });
      queryClient.removeQueries({ queryKey: ["catalog-structure"] });
      queryClient.removeQueries({ queryKey: ["media-structures"] });
      setCacheDeleteConfirmOpen(false);
    }
  });
  const dataExportMutation = useMutation({
    mutationFn: exportUserData,
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      showToast("데이터 백업 파일을 만들었습니다");
    }
  });
  const dataImportMutation = useMutation({
    mutationFn: importUserData,
    onSuccess: async (result) => {
      await Promise.all([
        invalidateTrackingQueries(queryClient),
        queryClient.invalidateQueries({ queryKey: ["preferences"] })
      ]);
      showToast(`작품 ${result.media_count}개와 기록 ${result.tracking_count}개를 불러왔습니다`);
    }
  });

  useEffect(() => setUsername(user.username), [user.username]);
  useEffect(() => setEmail(user.email), [user.email]);

  const submitProfile = (event: FormEvent) => {
    event.preventDefault();
    if (username.trim() && email.trim() && (username.trim() !== user.username || email.trim() !== user.email)) {
      profileMutation.mutate();
    }
  };
  const submitPassword = (event: FormEvent) => {
    event.preventDefault();
    if (newPassword && newPassword === confirmPassword) {
      passwordMutation.mutate();
    }
  };
  const patchPreferences = (patch: UserPreferencesPatch) => preferencesMutation.mutate(patch);
  const selectAvatar = async (file?: File) => {
    if (!file) return;
    setAvatarError("");
    try {
      if (!new Set(["image/png", "image/jpeg", "image/webp"]).has(file.type)) {
        throw new Error("PNG, JPEG, WebP 이미지만 사용할 수 있습니다");
      }
      if (file.size > 10 * 1024 * 1024) {
        throw new Error("10MB 이하 이미지를 선택해 주세요");
      }
      await avatarMutation.mutateAsync(file);
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : "프로필 사진을 처리하지 못했습니다");
    }
  };
  const selectDataImport = (file?: File) => {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      showToast("백업 파일은 25MB 이하만 불러올 수 있습니다", "error");
      return;
    }
    dataImportMutation.mutate(file);
  };

  return (
    <section className="pageScreen utilityPage utilityScreen settingsPage">
      <PageHeading title="설정" />
      <div className="settingsLayout">
        <nav aria-label="설정 분류" className="settingsTabs">
          <button className={activeTab === "account" ? "active" : ""} onClick={() => onTabChange("account")} type="button">계정</button>
          <button className={activeTab === "general" ? "active" : ""} onClick={() => onTabChange("general")} type="button">일반</button>
          <button className={activeTab === "notifications" ? "active" : ""} onClick={() => onTabChange("notifications")} type="button">알림</button>
          {user.is_staff && <button className={activeTab === "users" ? "active" : ""} onClick={() => onTabChange("users")} type="button">사용자</button>}
          {user.is_staff && <button className={activeTab === "providers" ? "active" : ""} onClick={() => onTabChange("providers")} type="button">제공자</button>}
          <button className={activeTab === "advanced" ? "active" : ""} onClick={() => onTabChange("advanced")} type="button">고급</button>
          <button className={activeTab === "info" ? "active" : ""} onClick={() => onTabChange("info")} type="button">정보</button>
        </nav>

        <div className="settingsContent">
          {activeTab === "account" && (
            <div className="settingsTabPanel">
              <SettingsSection className="accountSettings" title="프로필">
                <div className="avatarEditor">
                  <UserAvatar avatar={preferences.avatar_data_url} username={user.username} />
                  <div className="avatarActions">
                    <input accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => { void selectAvatar(event.target.files?.[0]); event.currentTarget.value = ""; }} ref={avatarInputRef} type="file" />
                    <ActionButton loading={avatarMutation.isPending} loadingLabel="처리 중" onClick={() => avatarInputRef.current?.click()} size="compact" type="button"><FontAwesomeIcon icon={faCamera} />사진 선택</ActionButton>
                    {preferences.avatar_data_url && <ActionButton variant="danger" loading={avatarDeleteMutation.isPending} loadingLabel="삭제 중" onClick={() => avatarDeleteMutation.mutate()} size="compact" type="button">삭제</ActionButton>}
                  </div>
                </div>
                <form className="settingsProfileForm" onSubmit={submitProfile}>
                  <FormField label="이름">{(controlId) => <input autoComplete="username" className="formControl" id={controlId} name="username" onChange={(event) => setUsername(event.target.value)} required value={username} />}</FormField>
                  <FormField label="이메일">{(controlId) => <input autoComplete="email" className="formControl" id={controlId} name="email" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />}</FormField>
                  <ActionButton variant="primary" disabled={!email.trim() || (username.trim() === user.username && email.trim() === user.email)} loading={profileMutation.isPending} loadingLabel="변경 중" type="submit">변경</ActionButton>
                </form>
                {profileMutation.error && <Notice state="error">{profileMutation.error.message}</Notice>}
                {profileMutation.isSuccess && <Notice state="success">프로필을 변경했습니다</Notice>}
                {avatarError && <Notice state="error">{avatarError}</Notice>}
                {avatarDeleteMutation.error && <Notice state="error">{avatarDeleteMutation.error.message}</Notice>}
              </SettingsSection>
              <SettingsSection title="비밀번호">
                <form className="passwordChangeForm" onSubmit={submitPassword}>
                  <input aria-hidden="true" autoComplete="username" className="credentialUsername" name="username" readOnly tabIndex={-1} value={user.email || user.username} />
                  <PasswordField autoComplete="current-password" label="현재 비밀번호" name="current-password" onChange={setCurrentPassword} value={currentPassword} />
                  <PasswordField autoComplete="new-password" label="새 비밀번호" name="new-password" onChange={setNewPassword} value={newPassword} />
                  <PasswordField autoComplete="new-password" label="새 비밀번호 확인" name="new-password-confirmation" onChange={setConfirmPassword} value={confirmPassword} />
                  <ActionButton variant="primary" disabled={!newPassword || newPassword !== confirmPassword} loading={passwordMutation.isPending} loadingLabel="변경 중" type="submit">변경</ActionButton>
                </form>
                {newPassword && confirmPassword && newPassword !== confirmPassword && <Notice state="error">새 비밀번호가 일치하지 않습니다</Notice>}
                {passwordMutation.error && <Notice state="error">{passwordMutation.error.message}</Notice>}
                {passwordMutation.isSuccess && <Notice state="success">비밀번호를 변경했습니다</Notice>}
              </SettingsSection>
              <Suspense fallback={<div className="sectionLoading"><LoadingSpinner label="보안 설정 화면을 불러오는 중입니다" /></div>}>
                <SecuritySettingsPanel username={user.email || user.username} />
              </Suspense>
            </div>
          )}

          {activeTab === "general" && (
            <div className="settingsTabPanel">
              <SettingsSection className="displaySettingsSection" title="표시">
                <div className="settingsRows">
                  <SettingsSelectRow
                    label="날짜 형식"
                    value={preferences.date_format}
                    onChange={(value) => patchPreferences({ date_format: value as UserPreferences["date_format"] })}
                    options={[["yyyy-mm-dd", "YYYY-MM-DD"], ["yyyy.mm.dd", "YYYY.MM.DD"], ["dd/mm/yyyy", "DD/MM/YYYY"], ["mm/dd/yyyy", "MM/DD/YYYY"]]}
                  />
                  <SettingsSelectRow
                    label="시간 형식"
                    value={preferences.time_format}
                    onChange={(value) => patchPreferences({ time_format: value as UserPreferences["time_format"] })}
                    options={[["24h", "24시간"], ["12h", "12시간"]]}
                  />
                  <SettingsSelectRow
                    label="한 주 시작"
                    value={preferences.week_starts_on}
                    onChange={(value) => patchPreferences({ week_starts_on: value as UserPreferences["week_starts_on"] })}
                    options={[["monday", "월요일"], ["sunday", "일요일"], ["saturday", "토요일"]]}
                  />
                  <SettingsSelectRow
                    label="지역"
                    value={preferences.locale}
                    onChange={(value) => patchPreferences({ locale: value as UserPreferences["locale"] })}
                    options={[["ko-KR", "대한민국"], ["en-US", "미국"], ["ja-JP", "일본"]]}
                  />
                  <SettingsSelectRow
                    label="추천·연관 작품 열기"
                    value={preferences.related_link_behavior}
                    onChange={(value) => patchPreferences({ related_link_behavior: value as UserPreferences["related_link_behavior"] })}
                    options={[["internal", "Plot에서 열기"], ["external", "원본 사이트에서 열기"]]}
                  />
                </div>
                {preferencesMutation.error && <Notice state="error">{preferencesMutation.error.message}</Notice>}
              </SettingsSection>
              <SearchSourceSettings preferences={preferences} />
              <SettingsSection title="기록">
                <div className="settingsRows">
                  <SettingsToggleRow
                    checked={preferences.set_finished_on_complete}
                    label="완료할 때 종료 날짜 입력"
                    onChange={(checked) => patchPreferences({ set_finished_on_complete: checked })}
                  />
                  <SettingsToggleRow
                    checked={preferences.set_started_on_progress}
                    label="진행을 시작할 때 시작 날짜 입력"
                    onChange={(checked) => patchPreferences({ set_started_on_progress: checked })}
                  />
                  <SettingsToggleRow
                    checked={preferences.complete_all_tv_seasons}
                    label="TV 본편 완료 시 공개된 모든 시즌도 완료"
                    onChange={(checked) => patchPreferences({ complete_all_tv_seasons: checked })}
                  />
                </div>
              </SettingsSection>
              {user.is_staff && (
                <Suspense fallback={<div className="sectionLoading"><LoadingSpinner label="로그인 포스터 설정을 불러오는 중입니다" /></div>}>
                  <AuthPosterSettingsPanel />
                </Suspense>
              )}
            </div>
          )}

          {activeTab === "users" && user.is_staff && (
            <Suspense fallback={<div className="sectionLoading"><LoadingSpinner label="사용자 관리 화면을 불러오는 중입니다" /></div>}>
              <AdminUsersPanel currentUser={user} />
            </Suspense>
          )}

          {activeTab === "notifications" && (
            <Suspense fallback={<div className="sectionLoading"><LoadingSpinner label="알림 설정을 불러오는 중입니다" /></div>}>
              <NotificationSettingsPanel />
            </Suspense>
          )}

          {activeTab === "providers" && user.is_staff && (
            <section className="providerSettings">
              <div className="providerHeading"><h2>제공자</h2></div>
              {providersQuery.isLoading && <ProvidersSkeleton rows={5} />}
              {providersQuery.error && <Notice state="error">{providersQuery.error.message}</Notice>}
              <div className="providerList">
                {[...(providersQuery.data ?? [])].sort((a, b) => a.priority - b.priority).map((provider) => (
                  <ProviderSettingsRow
                    key={provider.provider_key}
                    healthPending={pendingProviderHealthKeySet.has(provider.provider_key)}
                    provider={provider}
                    updatePending={pendingProviderUpdateKeySet.has(provider.provider_key)}
                    onHealthcheck={() => healthMutation.mutate(provider.provider_key)}
                    onUpdate={(patch) => updateMutation.mutate({ providerKey: provider.provider_key, patch })}
                  />
                ))}
              </div>
            </section>
          )}

          {activeTab === "advanced" && (
            <div className="settingsTabPanel">
              <SettingsSection className="dataTransferSettings" title="데이터">
                <div className="cacheSettingsCopy dataTransferCopy">
                  <p>라이브러리, 시즌·에피소드 기록, 활동 이력과 표시 설정을 JSON 파일로 보관할 수 있습니다.</p>
                  <p>불러올 때 같은 작품과 회차는 파일 내용으로 갱신되며, 파일에 없는 기존 기록은 유지됩니다. 비밀번호와 보안 설정은 포함되지 않습니다.</p>
                </div>
                <div className="dataTransferActions">
                  <ActionButton disabled={dataImportMutation.isPending} loading={dataExportMutation.isPending} onClick={() => dataExportMutation.mutate()} type="button">
                    <FontAwesomeIcon icon={faDownload} />{dataExportMutation.isPending ? "내보내는 중" : "데이터 내보내기"}
                  </ActionButton>
                  <input accept="application/json,.json" hidden onChange={(event) => { selectDataImport(event.target.files?.[0]); event.currentTarget.value = ""; }} ref={dataImportInputRef} type="file" />
                  <ActionButton className="dataImportButton" disabled={dataExportMutation.isPending} loading={dataImportMutation.isPending} onClick={() => dataImportInputRef.current?.click()} type="button">
                    <FontAwesomeIcon icon={faUpload} />{dataImportMutation.isPending ? "불러오는 중" : "데이터 불러오기"}
                  </ActionButton>
                </div>
                {dataExportMutation.error && <Notice state="error">{dataExportMutation.error.message}</Notice>}
                {dataImportMutation.error && <Notice state="error">{dataImportMutation.error.message}</Notice>}
              </SettingsSection>
              <SettingsSection className="cacheSettings" title="캐시">
                <div className="cacheSettingsCopy">
                  <p>검색 결과와 검색 중 불러온 이미지는 화면을 빠르게 열고 외부 API 서버의 부하를 줄이기 위해 캐시에 저장됩니다.</p>
                  <p>삭제해도 라이브러리 작품용으로 서버에 보관된 이미지는 유지됩니다. 서버의 공용 임시 이미지 캐시는 관리자 계정에서만 함께 삭제됩니다.</p>
                </div>
                <ActionButton className="cacheClearButton" loading={cacheClearMutation.isPending} onClick={() => { cacheClearMutation.reset(); setCacheDeleteConfirmOpen(true); }} type="button">
                  <FontAwesomeIcon icon={faTrashCan} />{cacheClearMutation.isPending ? "삭제 중" : "캐시 삭제"}
                </ActionButton>
                {cacheClearMutation.error && <Notice state="error">{cacheClearMutation.error.message}</Notice>}
                {cacheClearMutation.isSuccess && <Notice state="success">캐시를 삭제했습니다</Notice>}
              </SettingsSection>
            </div>
          )}

          {activeTab === "info" && <InfoSettings />}
        </div>
      </div>
      {profileReauthOpen && (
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
      )}
      {cacheDeleteConfirmOpen && (
        <DialogFrame className="destructiveActionDialog" onClose={() => setCacheDeleteConfirmOpen(false)} title="캐시 삭제">
          <DestructiveActionConfirm
            confirmLabel="캐시 삭제"
            description={<>검색 결과와 임시 이미지를 삭제합니다. 다음 검색과 화면 로딩 시 필요한 정보를 다시 불러옵니다.</>}
            error={cacheClearMutation.error?.message}
            loading={cacheClearMutation.isPending}
            loadingLabel="캐시 삭제 중"
            onCancel={() => { cacheClearMutation.reset(); setCacheDeleteConfirmOpen(false); }}
            onConfirm={() => cacheClearMutation.mutate()}
          />
        </DialogFrame>
      )}
    </section>
  );
}

function InfoSettings() {
  const versionLabel = APP_VERSION === "development" ? "개발 빌드" : `버전 ${APP_VERSION}`;
  return (
    <div className="settingsTabPanel aboutSettings">
      <SettingsSection className="aboutIntro">
        <div><h2>Plot</h2><p>개인 미디어 기록을 관리하는 오픈소스 미디어 트래커입니다.</p><span>{versionLabel}</span></div>
      </SettingsSection>
      <SettingsSection title="데이터 제공자">
        <div className="aboutCredits">
          <a href="https://www.themoviedb.org" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoTmdb" alt="The Movie Database" src="/assets/logo-tmdb.svg" /></span><span className="aboutCreditCopy">This product uses the TMDB API but is not endorsed or certified by TMDB.</span></a>
          <a href="https://www.igdb.com" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoIgdb" alt="IGDB" src="/assets/logo-igdb.svg" /></span><span className="aboutCreditCopy">Game metadata and images powered by IGDB.com</span></a>
          <a href="https://anilist.co" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoAnilist" alt="AniList" src="/assets/logo-anilist.svg" /></span><span className="aboutCreditCopy">This product uses the AniList API but is not affiliated with, endorsed by, or sponsored by AniList.</span></a>
          <a href="https://openlibrary.org" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoOpenLibrary" alt="Open Library" src="/assets/logo-open-library.svg" /></span><span className="aboutCreditCopy">Data provided by Open Library (https://openlibrary.org)</span></a>
          <a href="https://developers.kakao.com/docs/latest/ko/daum-search/dev-guide#search-book" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><strong className="aboutCreditName">Kakao Books</strong></span><span className="aboutCreditCopy">도서 검색 결과와 메타데이터는 Kakao 검색 API를 통해 제공됩니다.</span></a>
          <a href="https://www.nl.go.kr/NL/contents/N31101010000.do" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><strong className="aboutCreditName">국립중앙도서관</strong></span><span className="aboutCreditCopy">도서 데이터는 국립중앙도서관 Open API를 통해 제공됩니다.</span></a>
        </div>
      </SettingsSection>
      <SettingsSection title="오픈소스 라이선스">
        <div className="aboutCredits">
          <a href="/licenses/pretendard-jp-OFL-1.1.txt" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><strong className="aboutCreditName">Pretendard JP</strong></span><span className="aboutCreditCopy">Copyright © 2021 Kil Hyung-jin. SIL Open Font License 1.1에 따라 제공됩니다.</span></a>
          <a href="/licenses/font-awesome-free.txt" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoFontAwesome" alt="Font Awesome" src="/assets/logo-font-awesome.svg" /></span><span className="aboutCreditCopy">Font Awesome Free SVG 아이콘은 CC BY 4.0, 관련 코드는 MIT License에 따라 제공됩니다.</span></a>
        </div>
      </SettingsSection>
    </div>
  );
}

function SettingsSelectRow({
  label,
  onChange,
  options,
  value
}: {
  label: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
  value: string;
}) {
  return (
    <label className="settingsRow">
      <strong>{label}</strong>
      <select onChange={(event) => onChange(event.target.value)} value={value}>
        {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </select>
    </label>
  );
}

function SettingsToggleRow({
  checked,
  label,
  onChange
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="settingsRow toggleSettingsRow">
      <strong>{label}</strong>
      <Switch checked={checked} label={label} onChange={(event) => onChange(event.target.checked)} />
    </div>
  );
}

function ProviderSettingsRow({
  healthPending,
  provider,
  updatePending,
  onHealthcheck,
  onUpdate
}: {
  healthPending: boolean;
  provider: Provider;
  updatePending: boolean;
  onHealthcheck: () => void;
  onUpdate: (patch: ProviderPatch) => void;
}) {
  const pending = healthPending || updatePending;
  const currentLocale = typeof provider.settings.locale === "string" ? provider.settings.locale : "";
  const credentialFields = providerCredentialFields[provider.provider_key] ?? [];
  const [priority, setPriority] = useState(String(provider.priority));
  const [locale, setLocale] = useState(currentLocale);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState(false);

  useEffect(() => setPriority(String(provider.priority)), [provider.priority]);
  useEffect(() => setLocale(currentLocale), [currentLocale]);

  const commitPriority = () => {
    const next = Math.max(0, Number(priority) || 0);
    if (next !== provider.priority) {
      onUpdate({ priority: next });
    }
  };
  const commitLocale = () => {
    if (locale !== currentLocale) {
      onUpdate({ settings: { ...provider.settings, locale } });
    }
  };
  const hasCredentialChanges = credentialFields.some((field) => credentials[field.key]?.trim());
  const submitCredentials = (event: FormEvent) => {
    event.preventDefault();
    const updates = Object.fromEntries(
      credentialFields
        .map((field) => [field.key, credentials[field.key]?.trim() ?? ""])
        .filter(([, value]) => value)
    );
    if (Object.keys(updates).length) {
      onUpdate({ credentials: updates });
      setCredentials({});
    }
  };

  return (
    <article aria-busy={pending} className="providerRow">
      <header>
        <div className="providerIdentityLine">
          <div className="providerIdentity">
            <strong>{provider.display_name}</strong>
            <span>{provider.media_types.map(getMediaTypeLabel).join(" · ")}{credentialFields.length ? ` · ${provider.credentials_configured ? "연결됨" : "연결 필요"}` : ""}</span>
          </div>
          <span className={`providerHealthState health-${provider.last_health_status}`}><i aria-hidden="true" />{getProviderHealthLabel(provider.last_health_status)}{updatePending && <LoadingSpinner label={`${provider.display_name} 설정 저장 중`} />}</span>
        </div>
        <div className="providerHeaderActions">
          <IconButton className="providerIconButton" disabled={updatePending} label="제공자 상태 확인" loading={healthPending} loadingLabel="제공자 상태 확인 중" onClick={onHealthcheck} title="상태 확인"><FontAwesomeIcon icon={faRotate} /></IconButton>
          <ActionButton className="providerManageButton" onClick={() => setExpanded((value) => !value)} size="compact" type="button"><FontAwesomeIcon icon={faKey} />{expanded ? "닫기" : "설정"}</ActionButton>
          <Switch
            checked={provider.enabled}
            className="providerToggle"
            disabled={pending}
            label={`${provider.display_name} 활성화`}
            onChange={(event) => onUpdate({ enabled: event.target.checked })}
          />
        </div>
      </header>
      {expanded && (
        <div className="providerDetails">
          <div className="providerControls">
            <FormField label="검색 순서">{(controlId) => <input className="formControl" disabled={pending} id={controlId} min="0" onBlur={commitPriority} onChange={(event) => setPriority(event.target.value)} type="number" value={priority} />}</FormField>
            <FormField label="결과 언어">{(controlId) => <input className="formControl" disabled={pending} id={controlId} onBlur={commitLocale} onChange={(event) => setLocale(event.target.value)} placeholder="기본값" value={locale} />}</FormField>
          </div>
          {provider.provider_key === "national-library-korea" && (
            <a className="providerHelpLink" href="https://www.nl.go.kr/NL/contents/N31101010000.do" rel="noreferrer" target="_blank">
              인증키 발급 안내<FontAwesomeIcon icon={faArrowUpRightFromSquare} />
            </a>
          )}
          {!!credentialFields.length && (
            <form className="providerCredentials" onSubmit={submitCredentials}>
              <div className="providerCredentialFields">
                {credentialFields.map((field) => (
                  <FormField key={field.key} label={field.label}>{(controlId) =>
                    <input
                      autoComplete="new-password"
                      className="formControl"
                      disabled={pending}
                      id={controlId}
                      onChange={(event) => setCredentials((current) => ({ ...current, [field.key]: event.target.value }))}
                      placeholder={provider.credentials_configured ? "변경하지 않음" : ""}
                      type="password"
                      value={credentials[field.key] ?? ""}
                    />
                  }
                  </FormField>
                ))}
              </div>
              <div className="providerCredentialActions">
                {provider.credentials_configured && (
                  <ActionButton disabled={pending} onClick={() => onUpdate({ clear_credentials: true })} size="compact" type="button">
                    <FontAwesomeIcon icon={faTrashCan} />연결 해제
                  </ActionButton>
                )}
                <ActionButton variant="primary" disabled={pending || !hasCredentialChanges} size="compact" type="submit"><FontAwesomeIcon icon={faKey} />저장</ActionButton>
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}
