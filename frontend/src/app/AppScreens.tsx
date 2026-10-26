import { DetailSkeleton } from "../features/detail/DetailSkeleton";
import { lazy, Suspense } from "react";

import { workKey } from "../lib/mediaDefinitions";
import type { AppLibraryModel } from "./libraryModel";
import { detailScreenForItem, detailScreenForRecord, type Navigate, type Screen } from "./routing";
import type { LibraryRecord } from "../types/library";
import type { SearchResult } from "../types/media";
import type { User } from "../types/auth";
import type { UserPreferences } from "../types/preferences";
import { LoadingState } from "../components/ui";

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
const ReplayScreen = lazy(() => import("../features/stats/ReplayScreen").then((module) => ({ default: module.ReplayScreen })));
const ToolsScreen = lazy(() => import("../features/tools/ToolsScreen").then((module) => ({ default: module.ToolsScreen })));
const CollageScreen = lazy(() => import("../features/tools/CollageScreen").then((module) => ({ default: module.CollageScreen })));
const NotFoundScreen = lazy(() => import("../features/errors/NotFoundScreen").then((module) => ({ default: module.NotFoundScreen })));

type AppScreensProps = {
  catalogEntry?: LibraryRecord;
  detailEntry?: LibraryRecord;
  libraryLoading: boolean;
  model: AppLibraryModel;
  navigate: Navigate;
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibraryRecord) => void;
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
  return (
    <Suspense fallback={<LoadingState label="화면을 불러오는 중입니다" screen />}>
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
          onOpenCatalog={onOpenCatalog}
          onOpenDiscover={() => navigate({ kind: "discover", mediaType: "movie" })}
          onOpenDetail={onOpenDetail}
          onOpenWork={(work) => navigate(detailScreenForItem(work))}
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
          onOpenDiscover={() => navigate({ kind: "discover", mediaType: screen.mediaType })}
          onOpenDetail={onOpenDetail}
        />
      )}
      {screen.kind === "tv-series" && (
        <TVSeriesScreen
          library={model.allEntries}
          loading={libraryLoading}
          preferences={preferences}
          onOpenDiscover={() => navigate({ kind: "discover", mediaType: "tv" })}
          onOpenSeason={(row, season) => navigate({ ...detailScreenForItem(row.item), season })}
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
          key={workKey(screen.result)}
          initialSeason={screen.season}
          library={model.library}
          preferences={preferences}
          result={screen.result}
          onOpenCatalog={onOpenCatalog}
          onOpenDetail={(entryId, entry) => entry && screen.season !== undefined
            ? navigate({ ...detailScreenForItem(entry.item), season: screen.season })
            : onOpenDetail(entryId, entry)}
          onSeasonChanged={(season) => navigate({ ...screen, season })}
        />
      )}
      {screen.kind === "detail" && detailEntry && (
        <DetailScreen
          key={detailEntry.item.id}
          mediaId={detailEntry.item.id}
          initialSeason={screen.season}
          preferences={preferences}
          onOpenCatalog={onOpenCatalog}
          onSeasonChanged={(season, preserveScroll) => navigate({ ...detailScreenForItem(detailEntry.item), season }, false, { preserveScroll })}
          onRemoved={() => navigate({ kind: "home" }, true)}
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
          mediaId={catalogEntry.item.id}
          initialSeason={screen.season}
          preferences={preferences}
          onOpenCatalog={onOpenCatalog}
          onSeasonChanged={(season, preserveScroll) => navigate({ ...detailScreenForItem(catalogEntry.item), season }, false, { preserveScroll })}
          onRemoved={() => navigate({ kind: "home" }, true)}
        />
      )}
      {screen.kind === "calendar" && (
        <CalendarScreen
          month={screen.month}
          preferences={preferences}
          view={screen.view}
          onChange={(month, view) => navigate({ kind: "calendar", month, view })}
          onOpenWork={(work) => navigate(detailScreenForItem(work))}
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
          onOpenWork={(work) => navigate(detailScreenForItem(work))}
        />
      )}
      {screen.kind === "timeline" && <TimelineScreen onOpenWork={(work, seasonNumber) => navigate(detailScreenForRecord(work, seasonNumber))} preferences={preferences} />}
      {screen.kind === "stats" && (
        <StatsScreen entriesById={model.entriesById} onOpenReplay={() => navigate({ kind: "replay" })} preferences={preferences} />
      )}
      {screen.kind === "tools" && !screen.tool && <ToolsScreen onOpenTool={(tool) => navigate({ kind: "tools", tool })} />}
      {screen.kind === "tools" && screen.tool === "collage" && (
        <CollageScreen library={model.library} loadingLibrary={libraryLoading} preferences={preferences} />
      )}
      {screen.kind === "replay" && (
        <ReplayScreen
          entriesById={model.entriesById}
          onChangeYear={(year) => navigate({ kind: "replay", year }, true)}
          onOpenWork={(row) => navigate(detailScreenForItem(row.item))}
          preferences={preferences}
          year={screen.year ?? new Date().getFullYear()}
        />
      )}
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
