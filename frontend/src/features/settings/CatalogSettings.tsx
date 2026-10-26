import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getCatalogSettings, updateCatalogSettings } from "../../api/providers";
import { useToast } from "../../components/feedback/Toast";
import { SettingsRows, SettingsSection, SettingsSelectRow } from "../../components/ui";
import { queryKeys } from "../../lib/queryKeys";
import type { CatalogSettings, MetadataCountry, MetadataLanguage } from "../../types/providers";
import settingsStyles from "./settings.module.css";

const metadataLanguageOptions: ReadonlyArray<readonly [MetadataLanguage, string]> = [
  ["ko", "한국어"],
  ["en", "영어"],
  ["ja", "일본어"]
];

const metadataCountryOptions: ReadonlyArray<readonly [MetadataCountry, string]> = [
  ["KR", "한국"],
  ["US", "미국"],
  ["JP", "일본"]
];

// Blank until loaded, so the section keeps its place instead of pushing the providers down.
const loadingOptions: ReadonlyArray<readonly [string, string]> = [["", ""]];

/**
 * One language and country for the whole catalog, since every user sees the same stored works. Works already
 * stored keep theirs until they are refreshed.
 */
export function CatalogSettingsSection({ embedded = false }: { embedded?: boolean }) {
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
      showToast(error.message || "작품 정보 설정을 저장하지 못했습니다", "error");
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
    <SettingsSection className={settingsStyles.selectSettingsSection} plain={embedded} title={embedded ? undefined : "작품 정보"}>
      <SettingsRows>
        <SettingsSelectRow
          disabled={!settings || mutation.isPending}
          label={embedded ? "작품 정보 언어" : "언어"}
          onChange={(value) => settings && mutation.mutate({ ...settings, metadata_language: value as MetadataLanguage })}
          options={settings ? metadataLanguageOptions : loadingOptions}
          value={settings?.metadata_language ?? ""}
        />
        <SettingsSelectRow
          disabled={!settings || mutation.isPending}
          label={embedded ? "작품 정보 국가" : "국가"}
          onChange={(value) => settings && mutation.mutate({ ...settings, metadata_country: value as MetadataCountry })}
          options={settings ? metadataCountryOptions : loadingOptions}
          value={settings?.metadata_country ?? ""}
        />
      </SettingsRows>
    </SettingsSection>
  );
}
