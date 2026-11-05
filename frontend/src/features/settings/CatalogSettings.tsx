import { useT, type Translate } from "../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getCatalogSettings, updateCatalogSettings } from "../../api/providers";
import { useToast } from "../../components/feedback/Toast";
import { SettingsRows, SettingsSection, SettingsSelectRow } from "../../components/ui";
import { queryKeys } from "../../lib/queryKeys";
import type { CatalogSettings, MetadataCountry, MetadataLanguage } from "../../types/providers";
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
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.providers.catalogSettings });
      const previous = queryClient.getQueryData<CatalogSettings>(queryKeys.providers.catalogSettings);
      queryClient.setQueryData(queryKeys.providers.catalogSettings, next);
      return { previous };
    },
    onError: (error, _next, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.providers.catalogSettings, context.previous);
      showToast(error.message || t("settings.catalog.saveFailed"), "error");
    },
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKeys.providers.catalogSettings, saved);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.search }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.catalog }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.catalogStructure }),
        queryClient.invalidateQueries({ queryKey: queryKeys.discover() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.characters.all }),
        // The login screen's poster picker lists TMDB titles in the metadata language.
        queryClient.invalidateQueries({ queryKey: queryKeys.authPosters.ranking() })
      ]);
    }
  });
  const settings = settingsQuery.data;

  return (
    <SettingsSection className={settingsStyles.selectSettingsSection} plain={embedded} title={embedded ? undefined : t("settings.catalog.title")}>
      <SettingsRows>
        <SettingsSelectRow
          disabled={!settings || mutation.isPending}
          label={embedded ? t("settings.catalog.metadataLanguage") : t("settings.general.language")}
          onChange={(value) => settings && mutation.mutate({ ...settings, metadata_language: value as MetadataLanguage })}
          options={settings ? metadataLanguageOptions(t) : loadingOptions}
          value={settings?.metadata_language ?? ""}
        />
        <SettingsSelectRow
          disabled={!settings || mutation.isPending}
          label={embedded ? t("settings.catalog.metadataCountry") : t("settings.catalog.country")}
          onChange={(value) => settings && mutation.mutate({ ...settings, metadata_country: value as MetadataCountry })}
          options={settings ? metadataCountryOptions(t) : loadingOptions}
          value={settings?.metadata_country ?? ""}
        />
      </SettingsRows>
    </SettingsSection>
  );
}
