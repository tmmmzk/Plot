import { useT } from "../../i18n";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { updatePreferences } from "../../api/auth";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { PosterGrid, PosterShelf } from "../../components/poster/PosterCards";
import { Notice, PageHeading, PageScreen } from "../../components/ui";
import libraryStyles from "./library.module.css";
import { dateTime } from "../../lib/format";
import { compareWorkSeasons, getLatestEntries, getProgressPercent, getTrackingNumbers } from "../../lib/librarySelectors";
import { type LibrarySort, getCategoryLabel, getStatusLabel, statusOrder } from "../../lib/mediaDefinitions";
import type { LibraryRecord } from "../../types/library";
import type { MediaCategory } from "../../types/media";
import type { UserPreferences, UserPreferencesPatch } from "../../types/preferences";

import { LibraryViewControls } from "./LibraryViewControls";
import { LibraryEmptyState } from "./LibraryEmptyState";

export function CategoryScreen({
  library,
  category,
  onOpenDiscover,
  onOpenDetail,
  preferences
}: {
  library: LibraryRecord[];
  category: MediaCategory;
  onOpenDiscover: () => void;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const sortBy: LibrarySort = preferences.library_sort ?? "recent";
  const grouping = preferences.library_grouping ?? "status";
  const duplicateDisplay = preferences.duplicate_display ?? "latest";
  const allOfType = library.filter((row) => row.item.classification.effective === category);
  const uniqueOfType = getLatestEntries(allOfType);
  const visible = (duplicateDisplay === "all" ? allOfType : uniqueOfType)
    .sort((a, b) => {
      if (sortBy === "title") return a.item.title.localeCompare(b.item.title, preferences.locale) || compareWorkSeasons(a, b);
      if (sortBy === "release") return (b.item.release_year ?? 0) - (a.item.release_year ?? 0) || a.item.title.localeCompare(b.item.title) || compareWorkSeasons(a, b);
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
        subtitle={duplicateDisplay === "all" && allOfType.length !== uniqueOfType.length ? t("library.category.recordCount", { count: uniqueOfType.length, records: allOfType.length }) : t("lists.add.itemCount", { count: uniqueOfType.length })}
        title={getCategoryLabel(t, category)}
      />
      {!allOfType.length && (
        <LibraryEmptyState
          description={t("library.category.emptyDescription", { category: getCategoryLabel(t, category) })}
          onOpenDiscover={onOpenDiscover}
          title={t("library.category.emptyTitle", { category: getCategoryLabel(t, category) })}
        />
      )}
      {!!visible.length && grouping === "status" && grouped.map((group) => (
        <PosterShelf
          emptyLabel=""
          items={group.items}
          key={group.status}
          layout="grid"
          preferences={preferences}
          showDateMetadata
          showStatusSummary={false}
          title={getStatusLabel(t, group.status)}
          trackingNumbers={duplicateDisplay === "all" ? trackingNumbers : undefined}
          showPlaythrough={duplicateDisplay === "latest"}
          onOpenDetail={onOpenDetail}
        />
      ))}
      {!!visible.length && grouping === "none" && (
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
