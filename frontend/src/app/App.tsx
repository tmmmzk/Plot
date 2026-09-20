import { FontAwesomeIcon } from "../components/ui/FontAwesomeIcon";
import { faCalendarDays, faChartSimple, faClockRotateLeft, faCompass, faGear, faHouse, faListUl } from "@fortawesome/free-solid-svg-icons";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useIsFetching, useQuery } from "@tanstack/react-query";

import { ApiError, getAppBootstrap, getMe, getPreferences, listLibrary } from "../api";
import { SidebarProfile, TopSearchBar } from "../components/layout/AppChrome";
import { AuthScreen, BootScreen, ServiceErrorScreen } from "../features/auth/AuthScreen";
import { defaultPreferences, getLatestEntriesByMedia, getMediaCounts, mediaTypes } from "../lib/media";
import { MobileChrome } from "../components/layout/MobileChrome";
import { detailScreenForItem, screenPath, useScreenNavigation } from "./routing";
import type { AppBootstrap, LibrarySummary, MediaType, SearchResult } from "../types";
import { BackgroundRefreshIndicator, DetailSkeleton, LoadingSpinner, Notice } from "../components/ui";
import { useTheme } from "../lib/theme";
import { queryKeys } from "../lib/queryKeys";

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
const SetupScreen = lazy(() => import("../features/setup/SetupScreen").then((module) => ({ default: module.SetupScreen })));

function App() {
  const bootstrapQuery = useQuery<AppBootstrap | null>({
    queryKey: ["bootstrap"],
    queryFn: ({ signal }) => getAppBootstrap(signal)
  });
  useTheme(undefined, !bootstrapQuery.data);

  if (bootstrapQuery.isPending || bootstrapQuery.isFetching && !bootstrapQuery.data) {
    return <BootScreen />;
  }

  if (bootstrapQuery.error && (!(bootstrapQuery.error instanceof ApiError) || bootstrapQuery.error.status !== 401)) {
    return <ServiceErrorScreen message={bootstrapQuery.error.message} onRetry={() => bootstrapQuery.refetch()} />;
  }

  if (!bootstrapQuery.data || bootstrapQuery.error instanceof ApiError && bootstrapQuery.error.status === 401) {
    return <AuthScreen />;
  }

  return <AuthenticatedApp key={bootstrapQuery.data.user.id} initialData={bootstrapQuery.data} />;
}

function AuthenticatedApp({ initialData }: { initialData: AppBootstrap }) {
  const [failedBackground, setFailedBackground] = useState<{ dataUpdatedAt: number; url: string } | null>(null);
  const meQuery = useQuery({ queryKey: ["me"], queryFn: getMe, initialData: initialData.user });
  const libraryQuery = useQuery({ queryKey: queryKeys.library.all, queryFn: ({ signal }) => listLibrary(signal), initialData: initialData.library });
  const preferencesQuery = useQuery({ queryKey: queryKeys.preferences, queryFn: getPreferences, initialData: initialData.preferences });
  const backgroundFetchCount = useIsFetching({
    predicate: (query) => query.state.fetchStatus === "fetching" && query.state.dataUpdatedAt > 0
  });
  const { navigate, screen } = useScreenNavigation();
  const allLibraryEntries = libraryQuery.data ?? [];
  const { parentLibraryEntries, seasonLibraryEntries, statsTrackingEntries, library, counts, entriesById } = useMemo(() => {
    const parentLibraryEntries = allLibraryEntries.filter((item) => item.season_number === null);
    const seasonLibraryEntries = allLibraryEntries.filter((item) => item.season_number !== null);
    const tvParentIdsWithSeason = new Set(
      allLibraryEntries.flatMap((item) => item.parent_entry_id === null ? [] : [item.parent_entry_id])
    );
    const statsTrackingEntries = allLibraryEntries.filter((item) => (
      item.media_type === "tv"
        ? item.season_number !== null || !tvParentIdsWithSeason.has(item.id)
        : item.season_number === null
    ));
    const library = getLatestEntriesByMedia(parentLibraryEntries);
    return {
      parentLibraryEntries,
      seasonLibraryEntries,
      statsTrackingEntries,
      library,
      counts: getMediaCounts(library),
      entriesById: new Map(allLibraryEntries.map((item) => [item.id, item]))
    };
  }, [allLibraryEntries]);
  const catalogExisting = screen.kind === "catalog"
    ? library.find(
      (item) => item.provider === screen.result.provider_key
        && item.provider_id === screen.result.provider_id
        && item.media_type === screen.result.media_type
    )
    : undefined;
  const detailEntry = screen.kind === "detail"
    ? screen.entryId
      ? entriesById.get(screen.entryId)
      : library.find((item) => item.media_type === screen.mediaType && item.slug === screen.slug)
    : undefined;
  const preferences = preferencesQuery.data ?? defaultPreferences;

  useEffect(() => {
    if (meQuery.data && (window.location.pathname === "/login" || window.location.pathname === "/register")) {
      navigate({ kind: "home" }, true);
    }
  }, [meQuery.data, navigate]);

  useEffect(() => {
    if (meQuery.data && screen.kind === "settings" && ["providers", "users"].includes(screen.tab) && !meQuery.data.is_staff) {
      navigate({ kind: "settings", tab: "account" }, true);
    }
  }, [meQuery.data, navigate, screen]);

  useEffect(() => {
    if (screen.kind !== "detail" || !detailEntry || !libraryQuery.data) return;
    if (screen.slug && !window.location.pathname.startsWith("/library/")) return;
    navigate(detailScreenForItem(detailEntry), true);
  }, [detailEntry, libraryQuery.data, navigate, screen]);

  useEffect(() => {
    if (screen.kind === "category" && window.location.pathname.startsWith("/library/")) {
      navigate(screen, true);
    }
  }, [navigate, screen]);

  useEffect(() => {
    if (!preferences.setup_completed && screen.kind !== "setup") {
      navigate({ kind: "setup" }, true);
    }
  }, [navigate, preferences.setup_completed, screen.kind]);

  useEffect(() => {
    if (screen.kind === "catalog" && catalogExisting) {
      navigate({ ...detailScreenForItem(catalogExisting), season: screen.season }, true);
    } else if (screen.kind === "catalog" && window.location.pathname + window.location.search !== screenPath(screen)) {
      navigate(screen, true);
    }
  }, [catalogExisting, navigate, screen]);

  useTheme(preferences.theme ?? "system");
  const setupRequired = !preferences.setup_completed;
  if (screen.kind === "setup" || setupRequired) {
    return (
      <Suspense fallback={<div className="screenCodeLoading"><LoadingSpinner label="초기 설정을 불러오는 중입니다" /></div>}>
        <SetupScreen
          isStaff={meQuery.data.is_staff}
          preferences={preferences}
          onFinish={() => navigate({ kind: "home" }, true)}
        />
      </Suspense>
    );
  }
  const showHomeBackground = screen.kind === "home"
    && Boolean(preferences.home_background_url)
    && (
      !failedBackground
      || failedBackground.url !== preferences.home_background_url
      || failedBackground.dataUpdatedAt !== preferencesQuery.dataUpdatedAt
    );
  const openDetail = (entryId: number, entry?: LibrarySummary) => {
    const target = entry ?? entriesById.get(entryId);
    if (target?.media_type === "tv" && target.season_number !== null) {
      const parent = target.parent_entry_id === null
        ? undefined
        : entriesById.get(target.parent_entry_id);
      navigate({ ...detailScreenForItem(parent ?? target), season: String(target.season_number) });
      return;
    }
    navigate(target ? detailScreenForItem(target) : { kind: "detail", entryId });
  };
  const openCatalog = (result: SearchResult) => {
    const existing = library.find(
      (item) => item.provider === result.provider_key
        && item.provider_id === result.provider_id
        && item.media_type === result.media_type
    );
    if (existing) {
      openDetail(existing.id, existing);
      return;
    }
    navigate({ kind: "catalog", result });
  };
  const detailMediaType = screen.kind === "detail"
    ? detailEntry?.library_category || detailEntry?.media_type || screen.mediaType
    : screen.kind === "catalog"
      ? screen.result.library_category || screen.result.media_type
      : "";
  const activeSearchMediaType =
    screen.kind === "category"
      ? screen.mediaType
      : screen.kind === "tv-series"
        ? "tv"
      : screen.kind === "search"
        ? screen.mediaType
        : screen.kind === "discover"
          ? screen.mediaType
        : mediaTypes.some((type) => type.value === detailMediaType)
          ? (detailMediaType as MediaType)
          : "";
  const categoryDiscoverMediaType = screen.kind === "category"
    ? mediaTypes.find((type) => type.value === screen.mediaType)?.value
    : undefined;

  return (
    <div className="appShell">
      {backgroundFetchCount > 0 && <BackgroundRefreshIndicator />}
      <aside className="sidebar desktopSidebar" aria-label="Plot 탐색">
        <button className="brandButton" onClick={() => navigate({ kind: "home" })} type="button">
          Plot
        </button>

        <nav className="sidebarNav" aria-label="라이브러리">
          <div className="sidebarPrimaryNav">
            <button className={screen.kind === "home" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "home" })} type="button">
              <span className="navLabel"><FontAwesomeIcon icon={faHouse} />홈</span>
            </button>
            <button className={screen.kind === "discover" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "discover", mediaType: "movie" })} type="button">
              <span className="navLabel"><FontAwesomeIcon icon={faCompass} />둘러보기</span>
            </button>
          </div>
          <div className="categoryNav">
            {mediaTypes.map((type) => (
              <div className={type.value === "tv" ? "categoryNavGroup" : undefined} key={type.value}>
                <button
                  className={screen.kind === "category" && screen.mediaType === type.value ? "navItem active" : "navItem"}
                  onClick={() => navigate({ kind: "category", mediaType: type.value })}
                  type="button"
                >
                  <span className="navLabel"><FontAwesomeIcon icon={type.icon} /><span>{type.label}</span></span>
                  <span className="navCount">{counts[type.value] ?? 0}</span>
                </button>
                {type.value === "tv" && (
                  <button
                    className={screen.kind === "tv-series" ? "navItem navSubItem active" : "navItem navSubItem"}
                    onClick={() => navigate({ kind: "tv-series" })}
                    type="button"
                  >
                    <span className="navLabel"><span className="navBranch" aria-hidden="true" /><span>TV 시리즈</span></span>
                    <span className="navCount">{counts.tv ?? 0}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </nav>
        <nav className="sidebarUtilityNav" aria-label="계정 및 설정">
          <button aria-label="리스트" className={screen.kind === "lists" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "lists" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faListUl} /><span className="utilityNavText">리스트</span></span>
          </button>
          <button aria-label="일정 캘린더" className={screen.kind === "calendar" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "calendar" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faCalendarDays} /><span className="utilityNavText">캘린더</span></span>
          </button>
          <button aria-label="타임라인" className={screen.kind === "timeline" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "timeline" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faClockRotateLeft} /><span className="utilityNavText">타임라인</span></span>
          </button>
          <button aria-label="통계" className={screen.kind === "stats" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "stats" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faChartSimple} /><span className="utilityNavText">통계</span></span>
          </button>
          <button aria-label="설정" className={screen.kind === "settings" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "settings", tab: "account" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faGear} /><span className="utilityNavText">설정</span></span>
          </button>
          <SidebarProfile
            avatar={preferences.avatar_data_url}
            username={meQuery.data.username}
          />
        </nav>
      </aside>

      <MobileChrome
        activeMediaType={activeSearchMediaType}
        avatar={preferences.avatar_data_url}
        counts={counts}
        initialQuery={screen.kind === "search" ? screen.query : ""}
        screen={screen}
        username={meQuery.data.username}
        onNavigate={navigate}
        onSearch={(query, mediaType) => navigate({ kind: "search", query, mediaType })}
      />

      <main className={`workspace${showHomeBackground ? " hasHomeBackground" : ""}`}>
        {showHomeBackground && (
          <div aria-hidden="true" className="homeBackground">
            <img
              alt=""
              key={preferences.home_background_url}
              onError={() => setFailedBackground({
                dataUpdatedAt: preferencesQuery.dataUpdatedAt,
                url: preferences.home_background_url
              })}
              src={preferences.home_background_url}
            />
          </div>
        )}
        <div className="desktopSearchChrome">
          <TopSearchBar
            activeMediaType={activeSearchMediaType}
            initialQuery={screen.kind === "search" ? screen.query : ""}
            onSearch={(query, mediaType) => navigate({ kind: "search", query, mediaType })}
          />
        </div>
        <div className="screenFrame">
          <Suspense fallback={<div className="screenCodeLoading"><LoadingSpinner label="화면을 불러오는 중입니다" /></div>}>
            {screen.kind === "not-found" && (
              <NotFoundScreen
                posterItems={library}
                onOpenDetail={openDetail}
                onOpenCatalog={openCatalog}
                onBack={() => window.history.back()}
                onGoHome={() => navigate({ kind: "home" })}
              />
            )}
            {screen.kind === "home" && (
              <HomeScreen
                library={library}
                loading={libraryQuery.isLoading}
                preferences={preferences}
                seasonLibrary={seasonLibraryEntries}
                onOpenDiscover={() => navigate({ kind: "discover", mediaType: "movie" })}
                onOpenDetail={openDetail}
              />
            )}
            {screen.kind === "discover" && (
              <DiscoverScreen
                mediaType={screen.mediaType}
                onMediaTypeChange={(mediaType) => navigate({ kind: "discover", mediaType })}
                onOpenCatalog={openCatalog}
              />
            )}
            {screen.kind === "category" && (
              <CategoryScreen
                library={parentLibraryEntries}
                loading={libraryQuery.isLoading}
                mediaType={screen.mediaType}
                preferences={preferences}
                onOpenDiscover={categoryDiscoverMediaType
                  ? () => navigate({ kind: "discover", mediaType: categoryDiscoverMediaType })
                  : undefined}
                onOpenDetail={openDetail}
              />
            )}
            {screen.kind === "tv-series" && (
              <TVSeriesScreen
                library={allLibraryEntries}
                loading={libraryQuery.isLoading}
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
                library={library}
                mediaType={screen.mediaType}
                preferences={preferences}
                query={screen.query}
                onOpenCatalog={openCatalog}
                onOpenDetail={openDetail}
              />
            )}
            {screen.kind === "catalog" && !catalogExisting && (
              <CatalogDetailScreen
                key={`${screen.result.provider_key}:${screen.result.media_type}:${screen.result.provider_id}`}
                initialSeason={screen.season}
                library={library}
                preferences={preferences}
                result={screen.result}
                onOpenCatalog={openCatalog}
                onOpenDetail={(entryId, entry) => entry && screen.season !== undefined
                  ? navigate({ ...detailScreenForItem(entry), season: screen.season })
                  : openDetail(entryId, entry)}
                onSeasonChanged={(season) => navigate({ ...screen, season })}
              />
            )}
            {screen.kind === "detail" && detailEntry && (
              <DetailScreen
                key={detailEntry.id}
                entryId={detailEntry.id}
                initialSeason={screen.season}
                preferences={preferences}
                onOpenCatalog={openCatalog}
                onSeasonChanged={(season, preserveScroll) => navigate({ ...detailScreenForItem(detailEntry), season }, false, { preserveScroll })}
                onEntryChanged={(nextEntry) => nextEntry === null
                  ? navigate({ kind: "home" }, true)
                  : navigate(detailScreenForItem(nextEntry), true)}
              />
            )}
            {screen.kind === "detail" && !detailEntry && libraryQuery.isLoading && <DetailSkeleton />}
            {screen.kind === "detail" && !detailEntry && !libraryQuery.isLoading && (
              <NotFoundScreen
                kind="library-item"
                posterItems={library}
                onOpenDetail={openDetail}
                onOpenCatalog={openCatalog}
                onBack={() => window.history.back()}
                onGoHome={() => navigate({ kind: "home" })}
              />
            )}
            {screen.kind === "catalog" && catalogExisting && (
              <DetailScreen
                entryId={catalogExisting.id}
                initialSeason={screen.season}
                preferences={preferences}
                onOpenCatalog={openCatalog}
                onSeasonChanged={(season, preserveScroll) => navigate({ ...detailScreenForItem(catalogExisting), season }, false, { preserveScroll })}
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
                onOpenDetail={openDetail}
              />
            )}
            {screen.kind === "lists" && (
              <ListsScreen
                key={screen.listId ?? "index"}
                library={library}
                listId={screen.listId}
                loadingLibrary={libraryQuery.isLoading}
                preferences={preferences}
                onNavigate={(listId) => navigate({ kind: "lists", listId })}
                onOpenCatalog={openCatalog}
                onOpenDetail={openDetail}
              />
            )}
            {screen.kind === "timeline" && <TimelineScreen onOpenDetail={openDetail} preferences={preferences} />}
            {screen.kind === "stats" && <StatsScreen library={library} preferences={preferences} trackingEntries={statsTrackingEntries} />}
            {screen.kind === "settings" && (
              <SettingsScreen
                activeTab={screen.tab}
                preferences={preferences}
                user={meQuery.data}
                onTabChange={(tab) => navigate({ kind: "settings", tab })}
              />
            )}
          </Suspense>
        </div>
      </main>
    </div>
  );
}

export default App;
