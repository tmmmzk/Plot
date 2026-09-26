import { lazy, Suspense } from "react";

import { mediaTypes } from "../lib/mediaDefinitions";
import type { AppLibraryModel } from "./libraryModel";
import { detailScreenForItem, type Navigate, type Screen } from "./routing";
import type { LibrarySummary } from "../types/library";
import type { SearchResult } from "../types/media";
import type { User } from "../types/auth";
import type { UserPreferences } from "../types/preferences";
import { DetailSkeleton, LoadingSpinner } from "../components/ui";

const HomeScreen = lazy(() => import("../features/home/HomeScreen").then((module) => ({ default: module.HomeScreen })));
const DiscoverScreen = lazy(() => import("../features/discover/DiscoverScreen").then((module) => ({ default: module.DiscoverScreen })));
const CategoryScreen = lazy(() => import("../features/library/CategoryScreen").then((module) => ({ default: module.CategoryScreen })));
const SearchScreen = lazy(() => import("../features/library/SearchScreen").then((module) => ({ default: module.SearchScreen })));
const TVSeriesScreen = lazy(() => import("../features/library/TVSeriesScreen").then((module) => ({ default: module.TVSeriesScreen })));
const CatalogDetailScreen = lazy(() => import("../features/detail/CatalogDetailScreen").then((module) => ({ default: module.CatalogDetailScreen })));
const CalendarScreen = lazy(() => import("../features/calendar/CalendarScreen").then((module) => ({ default: module.CalendarScreen })));
const TimelineScreen = lazy(() => import("../features/timeline/TimelineScreen").then((module) => ({ default: module.TimelineScreen })));
const ListsScreen = lazy(() => import("../features/lists/ListsScreen").then((module) => ({ default: module.ListsScreen })));
const DetailScreen = lazy(() => import("../features/detail/DetailScreen").then((module) => ({ default: module.DetailScreen })));
const SettingsScreen = lazy(() => import("../features/settings/SettingsScreen").then((module) => ({ default: module.SettingsScreen })));
const StatsScreen = lazy(() => import("../features/stats/StatsScreen").then((module) => ({ default: module.StatsScreen })));
const NotFoundScreen = lazy(() => import("../features/errors/NotFoundScreen").then((module) => ({ default: module.NotFoundScreen })));

type AppScreensProps = {
  catalogEntry?: LibrarySummary;
  detailEntry?: LibrarySummary;
  libraryLoading: boolean;
  model: AppLibraryModel;
  navigate: Navigate;
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  preferences: UserPreferences;
  screen: Screen;
  user: User;
};

export function AppScreens({
  catalogEntry,
  detailEntry,
  libraryLoading,
  model,
  navigate,
  onOpenCatalog,
  onOpenDetail,
  preferences,
  screen,
  user
}: AppScreensProps) {
  const categoryDiscoverMediaType = screen.kind === "category"
    ? mediaTypes.find((type) => type.value === screen.mediaType)?.value
    : undefined;

  return (
    <Suspense fallback={<div className="screenCodeLoading"><LoadingSpinner label="화면을 불러오는 중입니다" /></div>}>
      {screen.kind === "not-found" && (
        <NotFoundScreen
          posterItems={model.library}
          onOpenDetail={onOpenDetail}
          onOpenCatalog={onOpenCatalog}
          onBack={() => window.history.back()}
          onGoHome={() => navigate({ kind: "home" })}
        />
      )}
      {screen.kind === "home" && (
        <HomeScreen
          library={model.library}
          loading={libraryLoading}
          preferences={preferences}
          seasonLibrary={model.seasonEntries}
          onOpenDiscover={() => navigate({ kind: "discover", mediaType: "movie" })}
          onOpenDetail={onOpenDetail}
        />
      )}
      {screen.kind === "discover" && (
        <DiscoverScreen
          mediaType={screen.mediaType}
          onMediaTypeChange={(mediaType) => navigate({ kind: "discover", mediaType })}
          onOpenCatalog={onOpenCatalog}
        />
      )}
      {screen.kind === "category" && (
        <CategoryScreen
          library={model.parentEntries}
          loading={libraryLoading}
          mediaType={screen.mediaType}
          preferences={preferences}
          onOpenDiscover={categoryDiscoverMediaType
            ? () => navigate({ kind: "discover", mediaType: categoryDiscoverMediaType })
            : undefined}
          onOpenDetail={onOpenDetail}
        />
      )}
      {screen.kind === "tv-series" && (
        <TVSeriesScreen
          library={model.allEntries}
          loading={libraryLoading}
          preferences={preferences}
          onOpenDiscover={() => navigate({ kind: "discover", mediaType: "tv" })}
          onOpenSeason={(item, season) => navigate({ ...detailScreenForItem(item), season })}
        />
      )}
      {screen.kind === "search" && (
        <SearchScreen
          key={JSON.stringify([screen.query, screen.mediaType, preferences.search_sources])}
          page={screen.page || 1}
          onPageChange={(page) => navigate({ kind: "search", query: screen.query, mediaType: screen.mediaType, page })}
          library={model.library}
          mediaType={screen.mediaType}
          preferences={preferences}
          query={screen.query}
          onOpenCatalog={onOpenCatalog}
          onOpenDetail={onOpenDetail}
        />
      )}
      {screen.kind === "catalog" && !catalogEntry && (
        <CatalogDetailScreen
          key={`${screen.result.provider_key}:${screen.result.media_type}:${screen.result.provider_id}`}
          initialSeason={screen.season}
          library={model.library}
          preferences={preferences}
          result={screen.result}
          onOpenCatalog={onOpenCatalog}
          onOpenDetail={(entryId, entry) => entry && screen.season !== undefined
            ? navigate({ ...detailScreenForItem(entry), season: screen.season })
            : onOpenDetail(entryId, entry)}
          onSeasonChanged={(season) => navigate({ ...screen, season })}
        />
      )}
      {screen.kind === "detail" && detailEntry && (
        <DetailScreen
          key={detailEntry.id}
          entryId={detailEntry.id}
          initialSeason={screen.season}
          preferences={preferences}
          onOpenCatalog={onOpenCatalog}
          onSeasonChanged={(season, preserveScroll) => navigate({ ...detailScreenForItem(detailEntry), season }, false, { preserveScroll })}
          onEntryChanged={(nextEntry) => nextEntry === null
            ? navigate({ kind: "home" }, true)
            : navigate(detailScreenForItem(nextEntry), true)}
        />
      )}
      {screen.kind === "detail" && !detailEntry && libraryLoading && <DetailSkeleton />}
      {screen.kind === "detail" && !detailEntry && !libraryLoading && (
        <NotFoundScreen
          kind="library-item"
          posterItems={model.library}
          onOpenDetail={onOpenDetail}
          onOpenCatalog={onOpenCatalog}
          onBack={() => window.history.back()}
          onGoHome={() => navigate({ kind: "home" })}
        />
      )}
      {screen.kind === "catalog" && catalogEntry && (
        <DetailScreen
          entryId={catalogEntry.id}
          initialSeason={screen.season}
          preferences={preferences}
          onOpenCatalog={onOpenCatalog}
          onSeasonChanged={(season, preserveScroll) => navigate({ ...detailScreenForItem(catalogEntry), season }, false, { preserveScroll })}
          onEntryChanged={(nextEntry) => nextEntry === null
            ? navigate({ kind: "home" }, true)
            : navigate(detailScreenForItem(nextEntry), true)}
        />
      )}
      {screen.kind === "calendar" && (
        <CalendarScreen
          month={screen.month}
          preferences={preferences}
          view={screen.view}
          onChange={(month, view) => navigate({ kind: "calendar", month, view })}
          onOpenDetail={onOpenDetail}
        />
      )}
      {screen.kind === "lists" && (
        <ListsScreen
          key={screen.listId ?? "index"}
          library={model.library}
          listId={screen.listId}
          loadingLibrary={libraryLoading}
          preferences={preferences}
          startEditingRules={screen.editRules}
          onNavigate={(listId, options) => navigate({ kind: "lists", listId, editRules: options?.editRules })}
          onOpenCatalog={onOpenCatalog}
          onOpenDetail={onOpenDetail}
        />
      )}
      {screen.kind === "timeline" && <TimelineScreen onOpenDetail={onOpenDetail} preferences={preferences} />}
      {screen.kind === "stats" && <StatsScreen library={model.library} preferences={preferences} trackingEntries={model.statsEntries} />}
      {screen.kind === "settings" && (
        <SettingsScreen
          activeTab={screen.tab}
          preferences={preferences}
          user={user}
          onTabChange={(tab) => navigate({ kind: "settings", tab })}
        />
      )}
    </Suspense>
  );
}
