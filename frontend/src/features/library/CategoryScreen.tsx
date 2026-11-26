import { useT } from "../../i18n";
import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { updatePreferences } from "../../api/auth";
import { getLibraryCounts, type LibraryView } from "../../api/library";
import { preferencesMutationScope } from "../../lib/preferences";
import { cx } from "../../lib/cx";
import { queryKeys } from "../../lib/queryKeys";
import { type PosterGridGroup, VirtualPosterGrid } from "../../components/poster/VirtualPosterGrid";
import { PosterGridSkeleton } from "../../components/poster/PosterSkeleton";
import { ActionButton, Notice, PageHeading, PageScreen } from "../../components/ui";
import libraryStyles from "./library.module.css";
import { getTrackingNumbers } from "../../lib/librarySelectors";
import { getCategoryLabel, getStatusLabel, statusOrder } from "../../lib/mediaDefinitions";
import type { LibraryRecord } from "../../types/library";
import type { MediaCategory } from "../../types/media";
import type { UserPreferences, UserPreferencesPatch } from "../../types/preferences";

import { LibrarySearchField, useLibrarySearch, type LibrarySearch } from "./LibrarySearch";
import { LibraryViewControls } from "./LibraryViewControls";
import { LibraryEmptyState } from "./LibraryEmptyState";
import { useLibraryPages } from "./useLibraryPages";

export function CategoryScreen({
  category,
  onOpenDiscover,
  onOpenDetail,
  onSearchTextChange,
  preferences,
  searchText
}: {
  category: MediaCategory;
  /** The title search box's text, which the address holds. */
  searchText: string;
  onSearchTextChange: (text: string) => void;
  onOpenDiscover: () => void;
  onOpenDetail: (entryId: number, entry?: LibraryRecord) => void;
  preferences: UserPreferences;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  // The title search finds cards the screen has not drawn, which the browser's own search cannot.
  const { box, query } = useLibrarySearch(t("library.category.search", { category: getCategoryLabel(t, category) }), searchText, onSearchTextChange);
  const view: LibraryView = {
    category,
    sort: preferences.library_sort ?? "recent",
    grouping: preferences.library_grouping ?? "status",
    duplicates: preferences.duplicate_display ?? "latest",
    locale: preferences.locale,
    query
  };
  const { query: pagesQuery, rows: visible, loadMore, retry, empty } = useLibraryPages(view);
  const countsQuery = useQuery({ queryKey: queryKeys.library.counts, queryFn: ({ signal }) => getLibraryCounts(signal), refetchOnWindowFocus: true });
  const count = countsQuery.data?.[category];
  // The cards answer the box's text only once the search has caught up with it and its pages have come.
  const current = query === searchText.trim() && !pagesQuery.isPlaceholderData;
  // The whole category is empty, not just a search of it; a search that finds nothing asks the count.
  const libraryEmpty = empty && (!query || count?.cards === 0);
  const noMatches = empty && !libraryEmpty && current;
  const search: LibrarySearch = { ...box, status: noMatches ? t("library.category.noMatches") : "" };
  const trackingNumbers = useMemo(() => view.duplicates === "all" ? getTrackingNumbers(visible) : undefined, [view.duplicates, visible]);
  const preferenceMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: (patch: UserPreferencesPatch) => updatePreferences(patch),
    onSuccess: (updated) => queryClient.setQueryData(queryKeys.preferences, updated)
  });
  // Each status once, in the server's order within it; a card whose status changed joins its new status at once.
  const groups = useMemo<PosterGridGroup[]>(
    () => view.grouping === "status"
      ? statusOrder.map((status) => ({ key: status, title: getStatusLabel(t, status), items: visible.filter((row) => row.status === status) })).filter((group) => group.items.length)
      : [{ key: "all", items: visible }],
    [t, view.grouping, visible]
  );

  return (
    <PageScreen className={cx(libraryStyles.emptyStateScreen, libraryStyles.categoryScreen)}>
      <PageHeading
        actions={<LibraryViewControls duplicateDisplay={view.duplicates} grouping={view.grouping} search={libraryEmpty ? undefined : search} sortBy={view.sort} onDuplicateDisplayChange={(value) => preferenceMutation.mutate({ duplicate_display: value })} onGroupingChange={(value) => preferenceMutation.mutate({ library_grouping: value })} onSortChange={(value) => preferenceMutation.mutate({ library_sort: value })} />}
        subtitle={count && (view.duplicates === "all" && count.records !== count.cards ? t("library.category.recordCount", { count: count.cards, records: count.records }) : t("lists.add.itemCount", { count: count.cards }))}
        title={getCategoryLabel(t, category)}
      />
      {!libraryEmpty && <div className={libraryStyles.compactSearch}><LibrarySearchField search={search} /></div>}
      {libraryEmpty && (
        <LibraryEmptyState
          description={t("library.category.emptyDescription", { category: getCategoryLabel(t, category) })}
          onOpenDiscover={onOpenDiscover}
          title={t("library.category.emptyTitle", { category: getCategoryLabel(t, category) })}
        />
      )}
      {noMatches && <Notice>{t("library.category.noMatches")}</Notice>}
      {(pagesQuery.isPending || pagesQuery.isPlaceholderData && !visible.length) && <PosterGridSkeleton count={12} />}
      {/* Also while the pages read so far have nothing to show and more follow, so it asks for them. */}
      {pagesQuery.data && !empty && (
        // Another search's or order's cards, kept until this one's come, are dimmed so the wait shows.
        <div aria-busy={!current || undefined} className={libraryStyles.results}>
        <VirtualPosterGrid
          groups={groups}
          preferences={preferences}
          showDateMetadata
          showPlaythrough={view.duplicates === "latest"}
          showStatusIcon={view.grouping === "none"}
          showStatusSummary={view.grouping === "none"}
          trackingNumbers={trackingNumbers}
          onOpenDetail={onOpenDetail}
          onReachEnd={loadMore}
        />
        </div>
      )}
      {pagesQuery.isError && (
        <div className={libraryStyles.loadError}>
          <Notice state="error">{pagesQuery.error.message}</Notice>
          <ActionButton size="compact" onClick={retry}>{t("app.retry")}</ActionButton>
        </div>
      )}
      {preferenceMutation.error && <Notice state="error">{preferenceMutation.error.message}</Notice>}
    </PageScreen>
  );
}
