import { useT } from "../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getSearchSourceOptions } from "../../api/providers";
import { updatePreferences } from "../../api/auth";
import { useToast } from "../../components/feedback/Toast";
import { preferencesMutationScope } from "../../lib/preferences";
import { Description, LoadingSpinner, Notice, SettingsSection, Switch } from "../../components/ui";
import { getCategoryLabel } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { MediaCategory } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import settingsStyles from "./settings.module.css";

const sourceDescriptions: Partial<Record<MediaCategory, Record<string, string>>> = {
  movie: { anilist: "극장판 애니메이션" },
  anime: { tmdb: "영화·TV 중 애니메이션 장르" },
  manga: { "kakao-books": "추가할 때 분류 확인", yes24: "만화 분류 기준" },
  book: { anilist: "라이트노벨" }
};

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
      queryClient.setQueryData(queryKeys.preferences, updated);
      await queryClient.invalidateQueries({ queryKey: queryKeys.providers.search });
    },
    onError: (error) => showToast(error.message, "error")
  });

  return (
    <SettingsSection
      title="검색 소스"
      description="카테고리 별로 검색 시 사용할 소스를 선택합니다."
    >
      {optionsQuery.isPending && <LoadingSpinner label="검색 소스 불러오는 중" />}
      {optionsQuery.error && <Notice state="error">{optionsQuery.error.message}</Notice>}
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
                      <strong>{source.display_name}</strong>
                      {sourceDescriptions[category.media_type]?.[source.provider_key] && (
                        <span>{sourceDescriptions[category.media_type]?.[source.provider_key]}</span>
                      )}
                      {!source.available && <span>사용 불가 · 관리자 연결 설정 필요</span>}
                    </div>
                    <Switch
                      checked={selected.includes(source.provider_key)}
                      disabled={mutation.isPending || (!source.available && !selected.includes(source.provider_key))}
                      label={`${label} 검색에 ${source.display_name} 사용`}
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
              {selected.length === 0 && <Description className={settingsStyles.searchSourceEmpty}>이 카테고리는 검색하지 않습니다.</Description>}
            </fieldset>
          );
        })}
      </div>
    </SettingsSection>
  );
}
