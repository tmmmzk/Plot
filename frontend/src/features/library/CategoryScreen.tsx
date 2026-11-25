import { useT } from "../../i18n";
import { useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { updatePreferences } from "../../api/auth";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { type PosterGridGroup, VirtualPosterGrid } from "../../components/poster/VirtualPosterGrid";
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
  // Sorting runs again only when the library or the view changes, not while the grid scrolls.
  const { allOfType, uniqueOfType, visible, trackingNumbers } = useMemo(() => {
    const allOfType = library.filter((row) => row.item.classification.effective === category);
    const uniqueOfType = getLatestEntries(allOfType);
    const visible = (duplicateDisplay === "all" ? [...allOfType] : uniqueOfType)
      .sort((a, b) => {
        if (sortBy === "title") return a.item.title.localeCompare(b.item.title, preferences.locale) || compareWorkSeasons(a, b);
        if (sortBy === "release") return (b.item.release_year ?? 0) - (a.item.release_year ?? 0) || a.item.title.localeCompare(b.item.title) || compareWorkSeasons(a, b);
        if (sortBy === "progress") return getProgressPercent(b) - getProgressPercent(a) || dateTime(b.updated_at) - dateTime(a.updated_at);
        return dateTime(b.updated_at) - dateTime(a.updated_at);
      });
    return { allOfType, uniqueOfType, visible, trackingNumbers: duplicateDisplay === "all" ? getTrackingNumbers(allOfType) : undefined };
  }, [category, duplicateDisplay, library, preferences.locale, sortBy]);
  const preferenceMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: (patch: UserPreferencesPatch) => updatePreferences(patch),
    onSuccess: (updated) => queryClient.setQueryData(queryKeys.preferences, updated)
  });
  const groups = useMemo<PosterGridGroup[]>(() => grouping === "status"
    ? statusOrder
      .map((status) => ({ key: status, title: getStatusLabel(t, status), items: visible.filter((item) => item.status === status) }))
      .filter((group) => group.items.length > 0)
    : [{ key: "all", items: visible }], [grouping, t, visible]);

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
      {!!visible.length && (
        <VirtualPosterGrid
          groups={groups}
          preferences={preferences}
          showDateMetadata
          showPlaythrough={duplicateDisplay === "latest"}
          showStatusIcon={grouping === "none"}
          showStatusSummary={grouping === "none"}
          trackingNumbers={trackingNumbers}
          onOpenDetail={onOpenDetail}
        />
      )}
      {preferenceMutation.error && <Notice state="error">{preferenceMutation.error.message}</Notice>}
    </PageScreen>
  );
}
