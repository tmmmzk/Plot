import { useMutation, useQueryClient } from "@tanstack/react-query";

import { updatePreferences } from "../../api/auth";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { PosterGrid, PosterShelf } from "../../components/poster/PosterCards";
import { Notice, PageHeading, PageScreen, PosterShelfSkeleton } from "../../components/ui";
import libraryStyles from "./library.module.css";
import { dateTime } from "../../lib/format";
import { getLatestEntries, getProgressPercent, getTrackingNumbers } from "../../lib/librarySelectors";
import { type LibrarySort, getMediaTypeLabel, getStatusLabel, statusOrder } from "../../lib/mediaDefinitions";
import type { LibraryRecord } from "../../types/library";
import type { MediaType } from "../../types/media";
import type { UserPreferences, UserPreferencesPatch } from "../../types/preferences";

import { LibraryViewControls } from "./LibraryViewControls";
import { LibraryEmptyState } from "./LibraryEmptyState";

function bySeason(a: LibraryRecord, b: LibraryRecord) {
  return (a.scope.season_number ?? 0) - (b.scope.season_number ?? 0) || a.scope.playthrough - b.scope.playthrough;
}

export function CategoryScreen({
  library,
  loading,
  mediaType,
  onOpenDiscover,
  onOpenDetail,
  preferences
}: {
  library: LibraryRecord[];
  loading: boolean;
  mediaType: MediaType;
  onOpenDiscover: () => void;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const sortBy: LibrarySort = preferences.library_sort ?? "recent";
  const grouping = preferences.library_grouping ?? "status";
  const duplicateDisplay = preferences.duplicate_display ?? "latest";
  const allOfType = library.filter((row) => row.item.classification.effective === mediaType);
  const uniqueOfType = getLatestEntries(allOfType);
  const visible = (duplicateDisplay === "all" ? allOfType : uniqueOfType)
    .sort((a, b) => {
      if (sortBy === "title") return a.item.title.localeCompare(b.item.title, preferences.locale) || bySeason(a, b);
      if (sortBy === "release") return (b.item.release_year ?? 0) - (a.item.release_year ?? 0) || a.item.title.localeCompare(b.item.title) || bySeason(a, b);
      if (sortBy === "progress") return getProgressPercent(b) - getProgressPercent(a) || dateTime(b.updated_at) - dateTime(a.updated_at);
      return dateTime(b.updated_at) - dateTime(a.updated_at);
    });
  const trackingNumbers = getTrackingNumbers(allOfType);
  const preferenceMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: (patch: UserPreferencesPatch) => updatePreferences(patch),
    onSuccess: (updated) => queryClient.setQueryData(queryKeys.preferences, updated)
  });
  const grouped = statusOrder
    .map((status) => ({ status, items: visible.filter((item) => item.status === status) }))
    .filter((group) => group.items.length > 0);

  return (
    <PageScreen className={libraryStyles.emptyStateScreen}>
      <PageHeading
        actions={<LibraryViewControls duplicateDisplay={duplicateDisplay} grouping={grouping} sortBy={sortBy} onDuplicateDisplayChange={(value) => preferenceMutation.mutate({ duplicate_display: value })} onGroupingChange={(value) => preferenceMutation.mutate({ library_grouping: value })} onSortChange={(value) => preferenceMutation.mutate({ library_sort: value })} />}
        subtitle={loading ? "라이브러리를 불러오는 중" : duplicateDisplay === "all" && allOfType.length !== uniqueOfType.length ? `${uniqueOfType.length}개 항목 · ${allOfType.length}개 기록` : `${uniqueOfType.length}개 항목`}
        title={getMediaTypeLabel(mediaType)}
      />
      {loading && <PosterShelfSkeleton count={10} layout="grid" showStatusMetadata />}
      {!loading && !allOfType.length && (
        <LibraryEmptyState
          description={`${getMediaTypeLabel(mediaType)} 둘러보기에서 작품을 찾아 라이브러리에 추가해 보세요.`}
          onOpenDiscover={onOpenDiscover}
          title={`${getMediaTypeLabel(mediaType)} 라이브러리가 비어 있어요`}
        />
      )}
      {!loading && !!visible.length && grouping === "status" && grouped.map((group) => (
        <PosterShelf
          emptyLabel=""
          items={group.items}
          key={group.status}
          layout="grid"
          loading={false}
          preferences={preferences}
          showDateMetadata
          showStatusSummary={false}
          title={getStatusLabel(group.status)}
          trackingNumbers={duplicateDisplay === "all" ? trackingNumbers : undefined}
          showPlaythrough={duplicateDisplay === "latest"}
          onOpenDetail={onOpenDetail}
        />
      ))}
      {!loading && !!visible.length && grouping === "none" && (
        <PosterGrid
          items={visible}
          preferences={preferences}
          trackingNumbers={duplicateDisplay === "all" ? trackingNumbers : undefined}
          showPlaythrough={duplicateDisplay === "latest"}
          onOpenDetail={onOpenDetail}
        />
      )}
      {preferenceMutation.error && <Notice state="error">{preferenceMutation.error.message}</Notice>}
    </PageScreen>
  );
}
