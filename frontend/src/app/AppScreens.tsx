import { lazy, Suspense } from "react";

import { workKey } from "../lib/mediaDefinitions";
import type { AppLibraryModel } from "./libraryModel";
import { screenReadsLibrary } from "./appNavigation";
import { detailScreenForItem, detailScreenForRecord, seasonScreenForItem, type Navigate, type Screen } from "./routing";
import { screenTitle } from "./screenTitle";
import type { LibraryRecord } from "../types/library";
import type { SearchResult } from "../types/media";
import type { User } from "../types/auth";
import type { UserPreferences } from "../types/preferences";
import { ActionButton, DocumentTitle, LoadingState, Notice } from "../components/ui";
import { useT } from "../i18n";

const HomeScreen = lazy(() => import("../features/home/HomeScreen").then((module) => ({ default: module.HomeScreen })));
const DiscoverScreen = lazy(() => import("../features/discover/DiscoverScreen").then((module) => ({ default: module.DiscoverScreen })));
const CategoryScreen = lazy(() => import("../features/library/CategoryScreen").then((module) => ({ default: module.CategoryScreen })));
const SearchScreen = lazy(() => import("../features/library/SearchScreen").then((module) => ({ default: module.SearchScreen })));
const CatalogDetailScreen = lazy(() => import("../features/detail/CatalogDetailScreen").then((module) => ({ default: module.CatalogDetailScreen })));
const CalendarScreen = lazy(() => import("../features/calendar/CalendarScreen").then((module) => ({ default: module.CalendarScreen })));
const TimelineScreen = lazy(() => import("../features/timeline/TimelineScreen").then((module) => ({ default: module.TimelineScreen })));
const ListsScreen = lazy(() => import("../features/lists/ListsScreen").then((module) => ({ default: module.ListsScreen })));
const DetailScreen = lazy(() => import("../features/detail/DetailScreen").then((module) => ({ default: module.DetailScreen })));
const SeasonScreen = lazy(() => import("../features/detail/SeasonScreen").then((module) => ({ default: module.SeasonScreen })));
const SettingsScreen = lazy(() => import("../features/settings/SettingsScreen").then((module) => ({ default: module.SettingsScreen })));
const StatsScreen = lazy(() => import("../features/stats/StatsScreen").then((module) => ({ default: module.StatsScreen })));
const ReplayScreen = lazy(() => import("../features/stats/ReplayScreen").then((module) => ({ default: module.ReplayScreen })));
const ToolsScreen = lazy(() => import("../features/tools/ToolsScreen").then((module) => ({ default: module.ToolsScreen })));
const CollageScreen = lazy(() => import("../features/tools/CollageScreen").then((module) => ({ default: module.CollageScreen })));
const NotFoundScreen = lazy(() => import("../features/errors/NotFoundScreen").then((module) => ({ default: module.NotFoundScreen })));

type AppScreensProps = {
  catalogEntry?: LibraryRecord;
  detailEntry?: LibraryRecord;
  libraryStatus: { loaded: boolean; error: Error | null; onRetry: () => void };
  /** The detail or season screen's address: whether it names a library work, and whether the server found none. */
  detailStatus: { addressed: boolean; missing: boolean; error: Error | null; onRetry: () => void };
  /** A catalog screen's question whether the work is in the library, which it waits for. */
  catalogStatus: { looking: boolean; error: Error | null; onRetry: () => void };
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
  catalogStatus,
  detailEntry,
  detailStatus,
  libraryStatus,
  model,
  navigate,
  onOpenCatalog,
  onOpenDetail,
  preferences,
  screen,
  user
}: AppScreensProps) {
  // Also renews the tab title, which reads the current language, when the language changes.
  const t = useT();
  const seasonEntry = detailEntry ?? catalogEntry;
  // A screen waits for the whole list it still finds works in, for the record its address opens on, or, for a
  // provider's work, for whether the library has it; a work the server did not find shows as missing.
  const waiting = screenReadsLibrary(screen) && !libraryStatus.loaded ? libraryStatus
    : detailStatus.addressed && !detailEntry && !detailStatus.missing ? detailStatus
      : catalogStatus.looking ? catalogStatus : undefined;
  if (waiting) {
    return <>
      <DocumentTitle title={screenTitle(t, screen)} />
      {waiting.error ? (
        <Notice state="error">
          {waiting.error.message}
          <ActionButton size="compact" onClick={waiting.onRetry}>{t("app.retry")}</ActionButton>
        </Notice>
      ) : <LoadingState label={t("app.loading.screen")} screen />}
    </>;
  }
  return <>
    <DocumentTitle title={screenTitle(t, screen, seasonEntry?.item)} />
    <Suspense fallback={<LoadingState label={t("app.loading.screen")} screen />}>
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
          preferences={preferences}
          onOpenCatalog={onOpenCatalog}
          onOpenDiscover={() => navigate({ kind: "discover", category: "movie" })}
          onOpenDetail={onOpenDetail}
          onOpenWork={(work) => navigate(detailScreenForItem(work))}
        />
      )}
      {screen.kind === "discover" && (
        <DiscoverScreen
          category={screen.category}
          onCategoryChange={(category) => navigate({ kind: "discover", category })}
          onOpenCatalog={onOpenCatalog}
        />
      )}
      {screen.kind === "category" && (
        <CategoryScreen
          key={screen.category}
          category={screen.category}
          preferences={preferences}
          searchText={screen.query ?? ""}
          onSearchTextChange={(text) => navigate({ kind: "category", category: screen.category, query: text || undefined }, true, { preserveScroll: true })}
          onOpenDiscover={() => navigate({ kind: "discover", category: screen.category })}
          onOpenDetail={onOpenDetail}
        />
      )}
      {screen.kind === "search" && (
        <SearchScreen
          key={JSON.stringify([screen.query, screen.category, preferences.search_sources])}
          page={screen.page || 1}
          onPageChange={(page) => navigate({ kind: "search", query: screen.query, category: screen.category, page })}
          category={screen.category}
          preferences={preferences}
          query={screen.query}
          onOpenCatalog={onOpenCatalog}
          onOpenDetail={onOpenDetail}
          onOpenEntry={(entry) => navigate({ kind: "detail", category: entry.category, slug: entry.slug })}
        />
      )}
      {screen.kind === "catalog" && !catalogEntry && (
        <CatalogDetailScreen
          key={workKey(screen.result)}
          preferences={preferences}
          result={screen.result}
          onOpenCatalog={onOpenCatalog}
          onOpenDetail={onOpenDetail}
          onOpenSeason={(season) => navigate({ kind: "season", season, target: { kind: "catalog", result: screen.result } })}
        />
      )}
      {screen.kind === "detail" && detailEntry && (
        <DetailScreen
          key={detailEntry.item.id}
          preferences={preferences}
          work={detailEntry.item}
          onOpenCatalog={onOpenCatalog}
          onOpenSeason={(season) => navigate(seasonScreenForItem(detailEntry.item, season))}
          onRemoved={() => navigate({ kind: "home" }, true)}
        />
      )}
      {(screen.kind === "detail" || screen.kind === "season" && screen.target.kind === "library") && !detailEntry && (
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
          key={catalogEntry.item.id}
          preferences={preferences}
          work={catalogEntry.item}
          onOpenCatalog={onOpenCatalog}
          onOpenSeason={(season) => navigate(seasonScreenForItem(catalogEntry.item, season))}
          onRemoved={() => navigate({ kind: "home" }, true)}
        />
      )}
      {screen.kind === "season" && seasonEntry && (
        <SeasonScreen
          key={seasonEntry.item.id}
          target={{ kind: "library", work: seasonEntry.item }}
          season={screen.season}
          preferences={preferences}
          onSeasonChanged={(season) => navigate(seasonScreenForItem(seasonEntry.item, season))}
          onOpenSeries={() => navigate(detailScreenForItem(seasonEntry.item))}
          onOpenCatalog={onOpenCatalog}
          onOpenDetail={onOpenDetail}
          onRemoved={() => navigate({ kind: "home" }, true)}
        />
      )}
      {screen.kind === "season" && screen.target.kind === "catalog" && !seasonEntry && (
        <SeasonScreen
          key={workKey(screen.target.result)}
          target={screen.target}
          season={screen.season}
          preferences={preferences}
          onSeasonChanged={(season) => navigate({ ...screen, season })}
          onOpenSeries={() => screen.target.kind === "catalog" && navigate({ kind: "catalog", result: screen.target.result })}
          onOpenCatalog={onOpenCatalog}
          onOpenDetail={(entryId, added) => added ? navigate(seasonScreenForItem(added.item, screen.season)) : onOpenDetail(entryId)}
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
        <CollageScreen library={model.library} userId={user.id} />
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
  </>;
}
