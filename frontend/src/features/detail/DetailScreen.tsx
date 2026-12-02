import { useT } from "../../i18n";
import { useState } from "react";

import { summaryToSearchResult } from "../../lib/mediaDefinitions";
import { LoadError, PageScreen } from "../../components/ui";
import type { LibraryItem } from "../../types/library";
import type { SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { LibraryDetailContent } from "./LibraryDetailContent";
import { LibraryStructureSection } from "./LibraryStructureSection";
import { createLibraryDetailModel, libraryDetailLoading } from "./detailModels";
import { useLibraryDetailData } from "./useDetailData";

export function DetailScreen({ onOpenCatalog, onRemoved, onOpenSeason, preferences, work }: {
  onOpenCatalog: (result: SearchResult) => void;
  onRemoved: () => void;
  onOpenSeason: (season: string) => void;
  preferences: UserPreferences;
  work: LibraryItem;
}) {
  const t = useT();
  const [activityOpen, setActivityOpen] = useState(false);
  const data = useLibraryDetailData(work, undefined, activityOpen);
  const { baseQuery, eventsQuery, groupQuery, itemQuery, structure, trackingsQuery } = data;
  const item = itemQuery.data;
  if (itemQuery.error || !item) {
    return <PageScreen><LoadError disabled={itemQuery.isFetching} message={itemQuery.error?.message ?? t("detail.loading.failed")} onRetry={() => void itemQuery.refetch()} /></PageScreen>;
  }
  const model = createLibraryDetailModel(t, { item, records: trackingsQuery.data ?? [], events: eventsQuery.data ?? [], structure });
  return (
    <LibraryDetailContent
      activityOpen={activityOpen} onActivityOpenChange={setActivityOpen}
      createDisabled={item.media_type === "tv" && !model.seasonOptions.length}
      data={data} item={item} model={model} preferences={preferences}
      loading={libraryDetailLoading(item, { details: itemQuery.isPlaceholderData, records: trackingsQuery.isPending })}
      onOpenCatalog={onOpenCatalog} onRemoved={onRemoved}
      recordCreation={{ parentEntryId: model.seriesRecord?.id, seasonOptions: model.seasonOptions }}
    >
      <LibraryStructureSection
        error={baseQuery.error?.message}
        fetching={groupQuery.isFetching} item={item} loading={baseQuery.isLoading}
        onRetry={() => void baseQuery.refetch()} retrying={baseQuery.isFetching}
        preferences={preferences} seasonTrackings={trackingsQuery.data ?? []}
        structure={structure} onOpenSeason={onOpenSeason} onOpenRelated={(work) => onOpenCatalog(summaryToSearchResult(work))}
      />
    </LibraryDetailContent>
  );
}
