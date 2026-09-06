import { faArrowUpRightFromSquare, faKey, faRotate, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useMemo, useState } from "react";

import { healthcheckProvider, listProviders, updateProvider } from "../../api";
import { useToast } from "../../components/feedback/Toast";
import {
  ActionButton,
  FormField,
  IconButton,
  LoadingSpinner,
  Notice,
  ProvidersSkeleton,
  Switch
} from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { getMediaTypeLabel, getProviderHealthLabel } from "../../lib/media";
import type { Provider, ProviderPatch } from "../../types";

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

export function ProviderSettings() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const providersQuery = useQuery({ queryKey: ["providers"], queryFn: listProviders });
  const updateProviderCache = (updated: Provider) => {
    queryClient.setQueryData<Provider[]>(["providers"], (providers) =>
      providers?.map((provider) => (provider.provider_key === updated.provider_key ? updated : provider))
    );
  };
  const updateMutation = useMutation({
    mutationKey: providerUpdateMutationKey,
    mutationFn: ({ providerKey, patch }: { providerKey: string; patch: ProviderPatch }) =>
      updateProvider(providerKey, patch),
    onMutate: async ({ providerKey, patch }) => {
      if (patch.enabled === undefined) return undefined;
      await queryClient.cancelQueries({ queryKey: ["providers"] });
      const previousProviders = queryClient.getQueryData<Provider[]>(["providers"]);
      const previousProvider = previousProviders?.find((provider) => provider.provider_key === providerKey);
      queryClient.setQueryData<Provider[]>(["providers"], (providers) =>
        providers?.map((provider) =>
          provider.provider_key === providerKey ? { ...provider, enabled: patch.enabled! } : provider
        )
      );
      return { previousProvider };
    },
    onError: (error, { providerKey }, context) => {
      const previousProvider = context?.previousProvider;
      if (previousProvider) {
        queryClient.setQueryData<Provider[]>(["providers"], (providers) =>
          providers?.map((provider) => (provider.provider_key === providerKey ? previousProvider : provider))
        );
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

  return (
    <section className="providerSettings">
      <div className="providerHeading">
        <h2>제공자</h2>
      </div>
      {providersQuery.isLoading && <ProvidersSkeleton rows={5} />}
      {providersQuery.error && <Notice state="error">{providersQuery.error.message}</Notice>}
      <div className="providerList">
        {[...(providersQuery.data ?? [])]
          .sort((a, b) => a.priority - b.priority)
          .map((provider) => (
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
    if (next !== provider.priority) onUpdate({ priority: next });
  };
  const commitLocale = () => {
    if (locale !== currentLocale) onUpdate({ settings: { ...provider.settings, locale } });
  };
  const hasCredentialChanges = credentialFields.some((field) => credentials[field.key]?.trim());
  const submitCredentials = (event: FormEvent) => {
    event.preventDefault();
    const updates = Object.fromEntries(
      credentialFields.map((field) => [field.key, credentials[field.key]?.trim() ?? ""]).filter(([, value]) => value)
    );
    if (!Object.keys(updates).length) return;
    onUpdate({ credentials: updates });
    setCredentials({});
  };

  return (
    <article aria-busy={pending} className="providerRow">
      <header>
        <div className="providerIdentityLine">
          <div className="providerIdentity">
            <strong>{provider.display_name}</strong>
            <span>
              {provider.media_types.map(getMediaTypeLabel).join(" · ")}
              {credentialFields.length ? ` · ${provider.credentials_configured ? "연결됨" : "연결 필요"}` : ""}
            </span>
          </div>
          <span className={`providerHealthState health-${provider.last_health_status}`}>
            <i aria-hidden="true" />
            {getProviderHealthLabel(provider.last_health_status)}
            {updatePending && <LoadingSpinner label={`${provider.display_name} 설정 저장 중`} />}
          </span>
        </div>
        <div className="providerHeaderActions">
          <IconButton
            className="providerIconButton"
            disabled={updatePending}
            label="제공자 상태 확인"
            loading={healthPending}
            loadingLabel="제공자 상태 확인 중"
            onClick={onHealthcheck}
            title="상태 확인"
          >
            <FontAwesomeIcon icon={faRotate} />
          </IconButton>
          <ActionButton className="providerManageButton" onClick={() => setExpanded((value) => !value)} size="compact">
            <FontAwesomeIcon icon={faKey} />
            {expanded ? "닫기" : "설정"}
          </ActionButton>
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
            <FormField label="검색 순서">
              {(controlId) => (
                <input
                  className="formControl"
                  disabled={pending}
                  id={controlId}
                  min="0"
                  onBlur={commitPriority}
                  onChange={(event) => setPriority(event.target.value)}
                  type="number"
                  value={priority}
                />
              )}
            </FormField>
            <FormField label="결과 언어">
              {(controlId) => (
                <input
                  className="formControl"
                  disabled={pending}
                  id={controlId}
                  onBlur={commitLocale}
                  onChange={(event) => setLocale(event.target.value)}
                  placeholder="기본값"
                  value={locale}
                />
              )}
            </FormField>
          </div>
          {provider.provider_key === "national-library-korea" && (
            <a
              className="providerHelpLink"
              href="https://www.nl.go.kr/NL/contents/N31101010000.do"
              rel="noreferrer"
              target="_blank"
            >
              인증키 발급 안내
              <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
            </a>
          )}
          {!!credentialFields.length && (
            <form className="providerCredentials" onSubmit={submitCredentials}>
              <div className="providerCredentialFields">
                {credentialFields.map((field) => (
                  <FormField key={field.key} label={field.label}>
                    {(controlId) => (
                      <input
                        autoComplete="new-password"
                        className="formControl"
                        disabled={pending}
                        id={controlId}
                        onChange={(event) =>
                          setCredentials((current) => ({ ...current, [field.key]: event.target.value }))
                        }
                        placeholder={provider.credentials_configured ? "변경하지 않음" : ""}
                        type="password"
                        value={credentials[field.key] ?? ""}
                      />
                    )}
                  </FormField>
                ))}
              </div>
              <div className="providerCredentialActions">
                {provider.credentials_configured && (
                  <ActionButton disabled={pending} onClick={() => onUpdate({ clear_credentials: true })} size="compact">
                    <FontAwesomeIcon icon={faTrashCan} />
                    연결 해제
                  </ActionButton>
                )}
                <ActionButton
                  disabled={pending || !hasCredentialChanges}
                  size="compact"
                  type="submit"
                  variant="primary"
                >
                  <FontAwesomeIcon icon={faKey} />
                  저장
                </ActionButton>
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}
