import { ProvidersSkeleton } from "./SettingsSkeleton";
import { faArrowUpRightFromSquare, faChevronDown, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";

import { getSearchSourceOptions, listProviders, updateProvider } from "../../api/providers";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, FormField, Notice, OverflowText, Reveal, Select, SettingsSection, Switch, TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { getMediaTypeLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { Provider, ProviderPatch } from "../../types/providers";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";
import providerStyles from "./provider-settings.module.css";

type CredentialField = { key: string; label: string };
type LocaleSetting = { options: Array<[string, string]> };
type ProviderConfiguration = {
  credentialDescription?: string;
  credentialFields?: CredentialField[];
  credentialRequirement?: "all" | "any";
  helpLink?: { href: string; label: string };
  locale?: LocaleSetting;
};

const providerConfigurations: Record<string, ProviderConfiguration> = {
  tmdb: {
    credentialDescription: "API 키와 읽기 액세스 토큰 중 하나만을 요구합니다.",
    credentialFields: [
      { key: "api_key", label: "API 키" },
      { key: "access_token", label: "읽기 액세스 토큰" }
    ],
    credentialRequirement: "any",
    helpLink: {
      href: "https://www.themoviedb.org/settings/api",
      label: "API 키 발급 및 관리"
    },
    locale: {
      options: [
        ["ko-KR", "한국어"],
        ["en-US", "영어"],
        ["ja-JP", "일본어"]
      ]
    }
  },
  igdb: {
    credentialFields: [
      { key: "client_id", label: "Client ID" },
      { key: "client_secret", label: "Client Secret" }
    ],
    helpLink: {
      href: "https://dev.twitch.tv/console/apps",
      label: "API 클라이언트 발급 및 관리"
    }
  },
  "kakao-books": {
    credentialFields: [{ key: "rest_api_key", label: "REST API 키" }],
    helpLink: {
      href: "https://developers.kakao.com/console/app",
      label: "REST API 키 발급 및 관리"
    }
  },
  yes24: {
    credentialFields: [{ key: "api_key", label: "API 키" }],
    helpLink: {
      href: "https://developers.yes24.com/",
      label: "API 키 발급 및 관리"
    }
  },
  "national-library-korea": {
    credentialFields: [{ key: "cert_key", label: "인증키" }],
    helpLink: {
      href: "https://www.nl.go.kr/NL/contents/N31101020000.do",
      label: "인증키 신청 및 관리"
    }
  },
  myanimelist: {
    credentialDescription: "지금은 애니메이션과 만화 평점에만 씁니다. Client Secret은 필요 없습니다.",
    credentialFields: [{ key: "client_id", label: "Client ID" }],
    helpLink: {
      href: "https://myanimelist.net/apiconfig",
      label: "API 클라이언트 발급 및 관리"
    }
  },
  "open-library": {
    locale: {
      options: [
        ["en", "영어"],
        ["ko", "한국어"],
        ["ja", "일본어"]
      ]
    }
  }
};

export function ProviderSettings({ embedded = false, onNavigationBlockedChange }: {
  /** Inside the setup steps, which supply their own heading and panel. */
  embedded?: boolean;
  onNavigationBlockedChange?: (blocked: boolean) => void;
} = {}) {
  const [dirtyProviders, setDirtyProviders] = useState<Record<string, boolean>>({});
  const reportDirty = useCallback((key: string, dirty: boolean) => {
    setDirtyProviders((current) => current[key] === dirty ? current : { ...current, [key]: dirty });
  }, []);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const providersQuery = useQuery({
    queryKey: queryKeys.providers.all,
    queryFn: listProviders
  });
  // The categories a provider is searched for, as the search tab lists them; one searched for none, such as a
  // rating-only provider, keeps its own media types.
  const searchSourcesQuery = useQuery({
    queryKey: queryKeys.providers.searchSourceOptions,
    queryFn: ({ signal }) => getSearchSourceOptions(signal)
  });
  const searchCategories = new Map<string, string[]>();
  for (const category of searchSourcesQuery.data ?? []) {
    for (const source of category.sources) {
      searchCategories.set(source.provider_key, [...(searchCategories.get(source.provider_key) ?? []), category.media_type]);
    }
  }
  const updateMutation = useMutation({
    mutationFn: ({ providerKey, patch }: { providerKey: string; patch: ProviderPatch }) =>
      updateProvider(providerKey, patch),
    onMutate: async ({ providerKey, patch }) => {
      if (patch.enabled === undefined) return undefined;
      await queryClient.cancelQueries({ queryKey: queryKeys.providers.all });
      const previousProviders = queryClient.getQueryData<Provider[]>(queryKeys.providers.all);
      queryClient.setQueryData<Provider[]>(queryKeys.providers.all, (providers) =>
        providers?.map((provider) =>
          provider.provider_key === providerKey ? { ...provider, enabled: patch.enabled! } : provider
        )
      );
      return { previousProviders };
    },
    onError: (error, _variables, context) => {
      if (context?.previousProviders) queryClient.setQueryData(queryKeys.providers.all, context.previousProviders);
      showToast(error.message || "제공자 설정을 저장하지 못했습니다", "error");
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData<Provider[]>(queryKeys.providers.all, (providers) =>
        providers?.map((provider) => (provider.provider_key === updated.provider_key ? updated : provider))
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.search }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.catalog }),
        queryClient.invalidateQueries({ queryKey: queryKeys.library.structureRoot }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.catalogStructure }),
        queryClient.invalidateQueries({ queryKey: queryKeys.library.structures() }),
        // A library work names the rating sources its providers allow, which this change may switch on or off.
        queryClient.invalidateQueries({ queryKey: queryKeys.library.item() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.searchSourceOptions })
      ]);
    }
  });
  const pendingUpdate = updateMutation.isPending ? updateMutation.variables : undefined;
  const navigationBlocked = updateMutation.isPending || Object.values(dirtyProviders).some(Boolean);
  useEffect(() => {
    onNavigationBlockedChange?.(navigationBlocked);
  }, [navigationBlocked, onNavigationBlockedChange]);
  useEffect(() => () => onNavigationBlockedChange?.(false), [onNavigationBlockedChange]);

  return (
    <SettingsSection
      className={providerStyles.settings}
      description={embedded ? undefined : "검색과 작품 정보를 가져올 외부 서비스를 관리합니다."}
      plain={embedded}
      title={embedded ? undefined : "제공자"}
    >
      {(providersQuery.isLoading || searchSourcesQuery.isLoading) && <ProvidersSkeleton rows={6} />}
      {providersQuery.error && <Notice state="error">{providersQuery.error.message}</Notice>}
      {!!providersQuery.data?.length && !searchSourcesQuery.isLoading && (
        <div className={providerStyles.list}>
          {providersQuery.data.map((provider) => (
            <ProviderSettingsRow
              categories={searchCategories.get(provider.provider_key) ?? provider.media_types}
              key={provider.provider_key}
              updatesDisabled={updateMutation.isPending}
              provider={provider}
              onDirtyChange={reportDirty}
              pendingPatch={pendingUpdate?.providerKey === provider.provider_key ? pendingUpdate.patch : undefined}
              onUpdate={(patch) =>
                updateMutation.mutateAsync({
                  providerKey: provider.provider_key,
                  patch
                })
              }
            />
          ))}
        </div>
      )}
    </SettingsSection>
  );
}

function ProviderSettingsRow({
  categories,
  pendingPatch,
  provider,
  updatesDisabled,
  onDirtyChange,
  onUpdate
}: {
  categories: string[];
  provider: Provider;
  updatesDisabled: boolean;
  /** What is being saved for this provider, so only the control that asked for it shows the wait. */
  pendingPatch?: ProviderPatch;
  onDirtyChange: (key: string, dirty: boolean) => void;
  onUpdate: (patch: ProviderPatch) => Promise<Provider>;
}) {
  const configuration = providerConfigurations[provider.provider_key];
  const credentialFields = configuration?.credentialFields ?? [];
  const localeOptions = configuration?.locale?.options ?? [];
  const currentLocale = typeof provider.settings.locale === "string" ? provider.settings.locale : "";
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const [locale, setLocale] = useState(currentLocale);
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);
  const firstCredentialRef = useRef<HTMLInputElement>(null);
  const [focusCredentials, setFocusCredentials] = useState(false);
  const { showToast } = useToast();
  const updatePending = Boolean(pendingPatch);
  const savePending = Boolean(pendingPatch?.credentials || pendingPatch?.settings);
  const disconnectPending = Boolean(pendingPatch?.clear_credentials);

  useEffect(() => setLocale(currentLocale), [currentLocale]);
  // The disconnect button is gone once the credentials are cleared, so focus moves to where a new key goes,
  // as soon as the fields are enabled again.
  useEffect(() => {
    if (!focusCredentials || updatesDisabled) return;
    firstCredentialRef.current?.focus();
    setFocusCredentials(false);
  }, [focusCredentials, updatesDisabled]);

  const changedCredentialCount = credentialFields.filter((field) => credentials[field.key]?.trim()).length;
  const hasCredentialChanges = changedCredentialCount > 0;
  const credentialDraftIsComplete =
    configuration?.credentialRequirement === "any"
      ? hasCredentialChanges
      : changedCredentialCount === credentialFields.length;
  const hasLocaleChange = Boolean(localeOptions.length && locale !== currentLocale);
  const hasConfiguration = Boolean(credentialFields.length || localeOptions.length);
  const hasIncompleteCredentialDraft = hasCredentialChanges && !provider.credentials_configured && !credentialDraftIsComplete;
  const changed = hasLocaleChange || hasCredentialChanges;
  const categoryLabel = categories.map(getMediaTypeLabel).join(" · ");
  useEffect(() => {
    onDirtyChange(provider.provider_key, changed);
    return () => onDirtyChange(provider.provider_key, false);
  }, [changed, onDirtyChange, provider.provider_key]);
  const resetDraft = () => {
    setCredentials({});
    setLocale(currentLocale);
  };
  const saveConfiguration = async () => {
    if (hasIncompleteCredentialDraft) return;
    const nextCredentials = Object.fromEntries(
      credentialFields.map((field) => [field.key, credentials[field.key]?.trim() ?? ""]).filter(([, value]) => value)
    );
    const patch: ProviderPatch = {};
    if (Object.keys(nextCredentials).length) patch.credentials = nextCredentials;
    if (hasLocaleChange) patch.settings = { ...provider.settings, locale };
    if (!Object.keys(patch).length) return;

    try {
      await onUpdate(patch);
      setCredentials({});
    } catch {
      // The shared mutation displays the error and keeps the entered values for retry.
    }
  };
  // Switching a provider on or off saves at once, as every other switch in the settings does.
  const toggleEnabled = (enabled: boolean) => {
    void onUpdate({ enabled }).catch(() => {
      // The shared mutation puts the switch back and shows the error.
    });
  };
  const disconnect = async () => {
    try {
      await onUpdate({ clear_credentials: true });
      setCredentials({});
      setDisconnectConfirmOpen(false);
      setFocusCredentials(true);
      showToast(`${provider.display_name} 연결을 해제했습니다`);
    } catch {
      // The shared mutation shows the error, and the dialog stays open to try again.
    }
  };
  const submitConfiguration = (event: FormEvent) => {
    event.preventDefault();
    void saveConfiguration();
  };

  const identity = (
    // Spans, since this sits inside the button that opens the details.
    <span className={providerStyles.identity}>
      <OverflowText as="strong" tooltip={provider.display_name}>{provider.display_name}</OverflowText>
      <OverflowText tooltip={categoryLabel}>{categoryLabel}</OverflowText>
    </span>
  );

  return (
    <>
      <article aria-busy={updatePending} className={cx(providerStyles.row, provider.enabled ? "" : providerStyles.isDisabled)}>
        <header>
          {hasConfiguration ? (
            <button
              aria-controls={detailsId}
              aria-expanded={expanded}
              className={providerStyles.summary}
              onClick={() => setExpanded((value) => !value)}
              type="button"
            >
              {identity}
              <FontAwesomeIcon className={providerStyles.chevron} icon={faChevronDown} />
            </button>
          ) : identity}
          <div className={providerStyles.headerActions}>
            <Switch
              checked={provider.enabled}
              disabled={updatesDisabled}
              label={`${provider.display_name} 활성화`}
              onChange={(event) => toggleEnabled(event.target.checked)}
            />
          </div>
        </header>
        {hasConfiguration && (
          <Reveal id={detailsId} open={expanded}>
            <form className={providerStyles.details} onSubmit={submitConfiguration}>
              {!!localeOptions.length && (
                <div className={providerStyles.localeSetting}>
                  <FormField label="메타데이터 언어">
                    {(controlId) => (
                      <Select
                        disabled={updatesDisabled}
                        id={controlId}
                        onChange={(event) => setLocale(event.target.value)}
                        value={locale}
                      >
                        {locale && !localeOptions.some(([value]) => value === locale) && (
                          <option value={locale}>{locale}</option>
                        )}
                        {localeOptions.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                </div>
              )}
              {!!credentialFields.length && (
                <div className={providerStyles.credentials}>
                  <div className={providerStyles.credentialHeading}>
                    <strong>인증 정보</strong>
                    {configuration?.credentialDescription && <p>{configuration.credentialDescription}</p>}
                  </div>
                  <div className={providerStyles.credentialFields}>
                    {credentialFields.map((field, index) => (
                      <FormField key={field.key} label={field.label}>
                        {(controlId) => (
                          <TextInput
                            autoComplete="new-password"
                            disabled={updatesDisabled}
                            id={controlId}
                            ref={index === 0 ? firstCredentialRef : undefined}
                            onChange={(event) => {
                              setCredentials((current) => ({
                                ...current,
                                [field.key]: event.target.value
                              }));
                            }}
                            placeholder={provider.credentials_configured ? "저장된 값 유지" : ""}
                            type="password"
                            value={credentials[field.key] ?? ""}
                          />
                        )}
                      </FormField>
                    ))}
                  </div>
                  {configuration?.helpLink && (
                    <a className={settingsStyles.helpLink} href={configuration.helpLink.href} rel="noreferrer" target="_blank">
                      {configuration.helpLink.label}
                      <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                    </a>
                  )}
                </div>
              )}
              <div className={providerStyles.detailActions}>
                {provider.credentials_configured && !!credentialFields.length && (
                  <ActionButton
                    disabled={updatesDisabled}
                    onClick={() => setDisconnectConfirmOpen(true)}
                    size="compact"
                    type="button"
                    variant="danger"
                  >
                    <FontAwesomeIcon icon={faTrashCan} />
                    연결 해제
                  </ActionButton>
                )}
                <div>
                  <ActionButton disabled={updatesDisabled || !changed} onClick={resetDraft} size="compact" type="button">
                    취소
                  </ActionButton>
                  <ActionButton
                    disabled={updatesDisabled || !changed || hasIncompleteCredentialDraft}
                    loading={savePending}
                    loadingLabel="저장 중"
                    size="compact"
                    type="submit"
                    variant="primary"
                  >
                    저장
                  </ActionButton>
                </div>
              </div>
            </form>
          </Reveal>
        )}
      </article>
      <DialogPresence>{disconnectConfirmOpen && (
        <DialogFrame size="compact" onClose={() => setDisconnectConfirmOpen(false)} title="연결 해제">
          <DestructiveActionConfirm
            confirmLabel="연결 해제"
            description={<>저장된 인증 정보를 지웁니다. 다시 쓰려면 인증 정보를 새로 입력해야 합니다.</>}
            loading={disconnectPending}
            loadingLabel="연결 해제 중"
            onCancel={() => setDisconnectConfirmOpen(false)}
            onConfirm={() => void disconnect()}
            subject={provider.display_name}
          />
        </DialogFrame>
      )}</DialogPresence>
    </>
  );
}
