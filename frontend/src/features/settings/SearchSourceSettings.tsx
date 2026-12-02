import { type Translate, useT } from "../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getSearchSourceOptions } from "../../api/providers";
import { updatePreferences } from "../../api/auth";
import { useToast } from "../../components/feedback/Toast";
import { preferencesMutationScope } from "../../lib/preferences";
import { Description, LoadError, LoadingSpinner, SettingsSection, Switch } from "../../components/ui";
import { getCategoryLabel, providerDisplayName } from "../../lib/mediaDefinitions";
import { putChanged } from "../../lib/mutationQueue";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaCategory } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import settingsStyles from "./settings.module.css";

const sourceDescriptions = (t: Translate): Partial<Record<MediaCategory, Record<string, string>>> => ({
  movie: { anilist: t("settings.searchSources.movieAnime") },
  anime: { tmdb: t("settings.searchSources.tvAnime") },
  manga: { "kakao-books": t("settings.searchSources.classifyOnAdd"), yes24: t("settings.searchSources.mangaClassification") },
  book: { anilist: t("settings.searchSources.lightNovel") }
});

export function SearchSourceSettings({ preferences }: { preferences: UserPreferences }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const optionsQuery = useQuery({
    queryKey: queryKeys.providers.searchSourceOptions,
    queryFn: ({ signal }) => getSearchSourceOptions(signal)
  });
  const mutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: ({ category, sources }: { category: MediaCategory; sources: string[] }) => (
      updatePreferences({ search_sources: { [category]: sources } })
    ),
    onSuccess: async (updated) => {
      await putChanged(queryClient, queryKeys.preferences, () => updated);
      await queryClient.invalidateQueries({ queryKey: queryKeys.providers.search });
    },
    onError: (error) => showToast(error.message, "error")
  });

  return (
    <SettingsSection
      title={t("settings.searchSources.title")}
      description={t("settings.searchSources.description")}
    >
      {optionsQuery.isPending && <LoadingSpinner label={t("settings.searchSources.loading")} />}
      {optionsQuery.error && <LoadError disabled={optionsQuery.isFetching} message={optionsQuery.error.message} onRetry={() => void optionsQuery.refetch()} />}
      <div className={settingsStyles.searchSourceGroups}>
        {optionsQuery.data?.map((category) => {
          const selected = preferences.search_sources?.[category.media_type] ?? category.default_sources;
          const label = getCategoryLabel(t, category.media_type);
          return (
            <fieldset className={settingsStyles.searchSourceGroup} key={category.media_type}>
              <legend>{label}</legend>
              <div className={settingsStyles.searchSourceList}>
                {category.sources.map((source) => (
                  <div className={settingsStyles.searchSourceRow} key={source.provider_key}>
                    <div className={settingsStyles.searchSourceCopy}>
                      <strong>{providerDisplayName(t, source)}</strong>
                      {sourceDescriptions(t)[category.media_type]?.[source.provider_key] && (
                        <span>{sourceDescriptions(t)[category.media_type]?.[source.provider_key]}</span>
                      )}
                      {!source.available && <span>{t("settings.searchSources.unavailable")}</span>}
                    </div>
                    <Switch
                      checked={selected.includes(source.provider_key)}
                      disabled={mutation.isPending || (!source.available && !selected.includes(source.provider_key))}
                      label={t("settings.searchSources.enabledLabel", { category: label, source: providerDisplayName(t, source) })}
                      onChange={(event) => mutation.mutate({
                        category: category.media_type,
                        sources: event.target.checked
                          ? [...selected, source.provider_key]
                          : selected.filter((key) => key !== source.provider_key)
                      })}
                    />
                  </div>
                ))}
              </div>
              {selected.length === 0 && <Description className={settingsStyles.searchSourceEmpty}>{t("settings.searchSources.empty")}</Description>}
            </fieldset>
          );
        })}
      </div>
    </SettingsSection>
  );
}
