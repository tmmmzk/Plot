import { useT, type Translate } from "../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getCatalogSettings, updateCatalogSettings } from "../../api/providers";
import { useToast } from "../../components/feedback/Toast";
import { LoadError, SettingsRows, SettingsSection, SettingsSelectRow } from "../../components/ui";
import { queryKeys } from "../../lib/queryKeys";
import type { CatalogSettings, MetadataCountry, MetadataLanguage } from "../../types/providers";
import { readProviderResultsAgain } from "./providerResults";
import settingsStyles from "./settings.module.css";

const metadataLanguageOptions = (t: Translate): ReadonlyArray<readonly [MetadataLanguage, string]> => [
  ["ko", t("settings.catalog.korean")],
  ["en", t("settings.catalog.english")],
  ["ja", t("settings.catalog.japanese")]
];

const metadataCountryOptions = (t: Translate): ReadonlyArray<readonly [MetadataCountry, string]> => [
  ["KR", t("settings.catalog.korea")],
  ["US", t("settings.catalog.unitedStates")],
  ["JP", t("settings.catalog.japan")]
];

// Blank until loaded, so the section keeps its place instead of pushing the providers down.
const loadingOptions: ReadonlyArray<readonly [string, string]> = [["", ""]];

/**
 * One language and country for the whole catalog, since every user sees the same stored works. Works already
 * stored keep theirs until they are refreshed.
 */
export function CatalogSettingsSection({ embedded = false }: { embedded?: boolean }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const settingsQuery = useQuery({ queryKey: queryKeys.providers.catalogSettings, queryFn: getCatalogSettings });
  const mutation = useMutation({
    mutationFn: updateCatalogSettings,
    // A read already on its way left before the save, so it is dropped rather than let land over the answer.
    onMutate: () => queryClient.cancelQueries({ queryKey: queryKeys.providers.catalogSettings }),
    onError: (error) => showToast(error.message || t("settings.catalog.saveFailed"), "error"),
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKeys.providers.catalogSettings, saved);
      await Promise.all([
        readProviderResultsAgain(queryClient),
        queryClient.invalidateQueries({ queryKey: queryKeys.characters.all }),
        // The login screen's poster picker lists TMDB titles in the metadata language.
        queryClient.invalidateQueries({ queryKey: queryKeys.authPosters.ranking() })
      ]);
    }
  });
  const settings = settingsQuery.data;
  // The picked value shows while its save is on its way; the cache keeps the saved one until the answer.
  const shown: CatalogSettings | undefined = mutation.isPending ? mutation.variables : settings;

  return (
    <SettingsSection className={settingsStyles.selectSettingsSection} plain={embedded} title={embedded ? undefined : t("settings.catalog.title")}>
      <SettingsRows>
        <SettingsSelectRow
          disabled={!settings || mutation.isPending}
          label={embedded ? t("settings.catalog.metadataLanguage") : t("settings.general.language")}
          onChange={(value) => settings && mutation.mutate({ ...settings, metadata_language: value as MetadataLanguage })}
          options={settings ? metadataLanguageOptions(t) : loadingOptions}
          value={shown?.metadata_language ?? ""}
        />
        <SettingsSelectRow
          disabled={!settings || mutation.isPending}
          label={embedded ? t("settings.catalog.metadataCountry") : t("settings.catalog.country")}
          onChange={(value) => settings && mutation.mutate({ ...settings, metadata_country: value as MetadataCountry })}
          options={settings ? metadataCountryOptions(t) : loadingOptions}
          value={shown?.metadata_country ?? ""}
        />
      </SettingsRows>
      {!settings && settingsQuery.isError && (
        <LoadError message={settingsQuery.error.message} onRetry={() => void settingsQuery.refetch()} />
      )}
    </SettingsSection>
  );
}
