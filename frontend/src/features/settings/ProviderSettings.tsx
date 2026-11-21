import { type Translate, useT } from "../../i18n";
import { ProvidersSkeleton } from "./SettingsSkeleton";
import { faArrowUpRightFromSquare, faChevronDown, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";

import { getSearchSourceOptions, listProviders, updateProvider } from "../../api/providers";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, FormField, Notice, OverflowText, Reveal, SecretInput, SettingsSection, Switch } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { getCategoryLabel, providerDisplayName } from "../../lib/mediaDefinitions";
import type { MediaCategory } from "../../types/media";
import { queryKeys } from "../../lib/queryKeys";
import type { Provider, ProviderPatch } from "../../types/providers";
import { cx } from "../../lib/cx";
import { CatalogSettingsSection } from "./CatalogSettings";
import settingsStyles from "./settings.module.css";
import providerStyles from "./provider-settings.module.css";

type CredentialField = { key: string; label: string };
type ProviderConfiguration = {
  credentialDescription?: string;
  credentialFields?: CredentialField[];
  credentialRequirement?: "all" | "any";
  helpLink?: { href: string; label: string };
};

const providerConfigurations = (t: Translate): Record<string, ProviderConfiguration> => ({
  tmdb: {
    credentialDescription: t("settings.providers.tmdbDescription"),
    credentialFields: [
      { key: "api_key", label: t("settings.providers.apiKey") },
      { key: "access_token", label: t("settings.providers.readAccessToken") }
    ],
    credentialRequirement: "any",
    helpLink: {
      href: "https://www.themoviedb.org/settings/api",
      label: t("settings.providers.apiKeyHelp")
    }
  },
  igdb: {
    credentialFields: [
      { key: "client_id", label: "Client ID" },
      { key: "client_secret", label: "Client Secret" }
    ],
    helpLink: {
      href: "https://dev.twitch.tv/console/apps",
      label: t("settings.providers.clientHelp")
    }
  },
  "kakao-books": {
    credentialFields: [{ key: "rest_api_key", label: t("settings.providers.restApiKey") }],
    helpLink: {
      href: "https://developers.kakao.com/console/app",
      label: t("settings.providers.restApiKeyHelp")
    }
  },
  yes24: {
    credentialFields: [{ key: "api_key", label: t("settings.providers.apiKey") }],
    helpLink: {
      href: "https://developers.yes24.com/",
      label: t("settings.providers.apiKeyHelp")
    }
  },
  "national-library-korea": {
    credentialFields: [{ key: "cert_key", label: t("settings.providers.certificationKey") }],
    helpLink: {
      href: "https://www.nl.go.kr/NL/contents/N31101020000.do",
      label: t("settings.providers.certificationHelp")
    }
  },
  myanimelist: {
    credentialDescription: t("settings.providers.myAnimeListDescription"),
    credentialFields: [{ key: "client_id", label: "Client ID" }],
    helpLink: {
      href: "https://myanimelist.net/apiconfig",
      label: t("settings.providers.clientHelp")
    }
  }
});

export function ProviderSettings({ embedded = false, onNavigationBlockedChange }: {
  /** Inside the setup steps, which supply their own heading and panel. */
  embedded?: boolean;
  onNavigationBlockedChange?: (blocked: boolean) => void;
} = {}) {
  const t = useT();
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
  const searchCategories = new Map<string, MediaCategory[]>();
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
      showToast(error.message || t("settings.providers.saveFailed"), "error");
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

  const providerSection = (
    <SettingsSection
      className={providerStyles.settings}
      description={embedded ? undefined : t("settings.providers.description")}
      plain={embedded}
      title={embedded ? undefined : t("settings.tabs.providers")}
    >
      {(providersQuery.isLoading || searchSourcesQuery.isLoading) && <ProvidersSkeleton />}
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
  // The setup steps lay out their own content.
  if (embedded) return <><CatalogSettingsSection embedded />{providerSection}</>;

  return (
    <div className={settingsStyles.tabPanel}>
      <CatalogSettingsSection />
      {providerSection}
    </div>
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
  categories: MediaCategory[];
  provider: Provider;
  updatesDisabled: boolean;
  /** What is being saved for this provider, so only the control that asked for it shows the wait. */
  pendingPatch?: ProviderPatch;
  onDirtyChange: (key: string, dirty: boolean) => void;
  onUpdate: (patch: ProviderPatch) => Promise<Provider>;
}) {
  const t = useT();
  const configuration = providerConfigurations(t)[provider.provider_key];
  const credentialFields = configuration?.credentialFields ?? [];
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);
  const firstCredentialRef = useRef<HTMLInputElement>(null);
  const [focusCredentials, setFocusCredentials] = useState(false);
  const { showToast } = useToast();
  const updatePending = Boolean(pendingPatch);
  const savePending = Boolean(pendingPatch?.credentials);
  const disconnectPending = Boolean(pendingPatch?.clear_credentials);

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
  const hasConfiguration = credentialFields.length > 0;
  const hasIncompleteCredentialDraft = hasCredentialChanges && !provider.credentials_configured && !credentialDraftIsComplete;
  const changed = hasCredentialChanges;
  const categoryLabel = categories.map((value) => getCategoryLabel(t, value)).join(" · ");
  useEffect(() => {
    onDirtyChange(provider.provider_key, changed);
    return () => onDirtyChange(provider.provider_key, false);
  }, [changed, onDirtyChange, provider.provider_key]);
  const resetDraft = () => {
    setCredentials({});
  };
  const saveConfiguration = async () => {
    if (hasIncompleteCredentialDraft) return;
    const nextCredentials = Object.fromEntries(
      credentialFields.map((field) => [field.key, credentials[field.key]?.trim() ?? ""]).filter(([, value]) => value)
    );
    const patch: ProviderPatch = {};
    if (Object.keys(nextCredentials).length) patch.credentials = nextCredentials;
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
      showToast(t("settings.providers.disconnected", { provider: providerDisplayName(t, provider) }));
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
      <OverflowText as="strong" tooltip={providerDisplayName(t, provider)}>{providerDisplayName(t, provider)}</OverflowText>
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
              label={t("settings.providers.enabledLabel", { provider: providerDisplayName(t, provider) })}
              onChange={(event) => toggleEnabled(event.target.checked)}
            />
          </div>
        </header>
        {hasConfiguration && (
          <Reveal id={detailsId} open={expanded}>
            <form className={providerStyles.details} onSubmit={submitConfiguration}>
              <div className={providerStyles.credentials}>
                {configuration?.credentialDescription && (
                  <p className={providerStyles.credentialDescription}>{configuration.credentialDescription}</p>
                )}
                <div className={providerStyles.credentialFields}>
                  {credentialFields.map((field, index) => (
                    <FormField key={field.key} label={field.label}>
                      {(controlId) => (
                        <SecretInput
                          disabled={updatesDisabled}
                          id={controlId}
                          ref={index === 0 ? firstCredentialRef : undefined}
                          onChange={(event) => {
                            setCredentials((current) => ({
                              ...current,
                              [field.key]: event.target.value
                            }));
                          }}
                          stored={provider.credentials_configured}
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
              <div className={providerStyles.detailActions}>
                {provider.credentials_configured && (
                  <ActionButton
                    disabled={updatesDisabled}
                    onClick={() => setDisconnectConfirmOpen(true)}
                    size="compact"
                    type="button"
                    variant="danger"
                  >
                    <FontAwesomeIcon icon={faTrashCan} />
                    {t("settings.providers.disconnect")}
                  </ActionButton>
                )}
                <div>
                  <ActionButton disabled={updatesDisabled || !changed} onClick={resetDraft} size="compact" type="button">
                    {t("common.dialogConfirm.cancel")}
                  </ActionButton>
                  <ActionButton
                    disabled={updatesDisabled || !changed || hasIncompleteCredentialDraft}
                    loading={savePending}
                    loadingLabel={t("common.artworkCropStage.saving")}
                    size="compact"
                    type="submit"
                    variant="primary"
                  >
                    {t("common.artworkFocusStage.save")}
                  </ActionButton>
                </div>
              </div>
            </form>
          </Reveal>
        )}
      </article>
      <DialogPresence>{disconnectConfirmOpen && (
        <DialogFrame size="compact" onClose={() => setDisconnectConfirmOpen(false)} title={t("settings.providers.disconnectTitle")}>
          <DestructiveActionConfirm
            confirmLabel={t("settings.providers.disconnect")}
            description={<>{t("settings.providers.disconnectDescription")}</>}
            loading={disconnectPending}
            loadingLabel={t("settings.providers.disconnecting")}
            onCancel={() => setDisconnectConfirmOpen(false)}
            onConfirm={() => void disconnect()}
            subject={providerDisplayName(t, provider)}
          />
        </DialogFrame>
      )}</DialogPresence>
    </>
  );
}
