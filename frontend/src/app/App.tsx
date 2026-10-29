import { lazy, Suspense, useCallback, useEffect } from "react";

import { ApiError } from "../api/client";
import { AppLayout } from "../components/layout/AppLayout";
import { AuthScreen, BootScreen, ServiceErrorScreen } from "../features/auth/AuthScreen";
import { LoadingState } from "../components/ui";
import { findCatalogEntry } from "../lib/librarySelectors";
import { mediaTypes } from "../lib/mediaDefinitions";
import { useTheme } from "../lib/theme";
import type { AppBootstrap } from "../types/bootstrap";
import type { LibraryRecord } from "../types/library";
import type { MediaType, SearchResult } from "../types/media";
import { appRedirect, detailTarget, findDetailEntry } from "./appNavigation";
import { AppScreens } from "./AppScreens";
import { useScreenNavigation } from "./routing";
import { useAppBootstrap, useAuthenticatedAppData } from "./useAppData";

const SetupScreen = lazy(() => import("../features/setup/SetupScreen").then((module) => ({ default: module.SetupScreen })));

function App() {
  const bootstrapQuery = useAppBootstrap();
  useTheme(undefined, !bootstrapQuery.data);

  if (bootstrapQuery.isPending || bootstrapQuery.isFetching && !bootstrapQuery.data) {
    return <BootScreen />;
  }
  if (bootstrapQuery.error && (!(bootstrapQuery.error instanceof ApiError) || bootstrapQuery.error.status !== 401)) {
    // A page from an older release cannot read this one's answers, so trying again means loading the new page.
    const outdated = bootstrapQuery.error instanceof ApiError && bootstrapQuery.error.code === "contract_mismatch";
    return <ServiceErrorScreen message={bootstrapQuery.error.message} onRetry={() => outdated ? window.location.reload() : bootstrapQuery.refetch()} />;
  }
  if (!bootstrapQuery.data || bootstrapQuery.error instanceof ApiError && bootstrapQuery.error.status === 401) {
    return <AuthScreen />;
  }
  return <AuthenticatedApp key={bootstrapQuery.data.user.id} initialData={bootstrapQuery.data} />;
}

function AuthenticatedApp({ initialData }: { initialData: AppBootstrap }) {
  const {
    backgroundFetchCount,
    libraryModel,
    libraryQuery,
    preferences,
    preferencesQuery,
    user
  } = useAuthenticatedAppData(initialData);
  const { navigate, screen } = useScreenNavigation();
  const detailEntry = findDetailEntry(screen, libraryModel);
  const catalogResult = screen.kind === "catalog" ? screen.result
    : screen.kind === "season" && screen.target.kind === "catalog" ? screen.target.result : undefined;
  const catalogEntry = catalogResult ? findCatalogEntry(catalogResult, libraryModel.library) : undefined;

  useEffect(() => {
    const redirect = appRedirect({
      pathname: window.location.pathname,
      search: window.location.search,
      screen,
      setupCompleted: preferences.setup_completed,
      isStaff: user.is_staff,
      libraryLoaded: libraryQuery.data !== undefined,
      entriesById: libraryModel.entriesById,
      detailEntry,
      catalogEntry
    });
    if (redirect) navigate(redirect, true);
  }, [catalogEntry, detailEntry, libraryModel.entriesById, libraryQuery.data, navigate, preferences.setup_completed, screen, user.is_staff]);

  useTheme(preferences.theme ?? "system");

  const openDetail = useCallback((entryId: number, entry?: LibraryRecord) => {
    navigate(detailTarget(entryId, entry, libraryModel.entriesById));
  }, [libraryModel.entriesById, navigate]);
  const openCatalog = useCallback((result: SearchResult) => {
    const existing = findCatalogEntry(result, libraryModel.library);
    if (existing) {
      navigate(detailTarget(existing.id, existing, libraryModel.entriesById));
      return;
    }
    navigate({ kind: "catalog", result });
  }, [libraryModel.entriesById, libraryModel.library, navigate]);

  if (screen.kind === "setup" || !preferences.setup_completed) {
    return (
      <Suspense fallback={<LoadingState label="초기 설정을 불러오는 중입니다" screen />}>
        <SetupScreen
          isStaff={user.is_staff}
          preferences={preferences}
          onFinish={() => navigate({ kind: "home" }, true)}
        />
      </Suspense>
    );
  }

  const detailMediaType = catalogResult
    ? catalogResult.context_category || catalogResult.classification?.automatic || catalogResult.media_type
    : screen.kind === "detail"
      ? detailEntry?.item.classification.effective || screen.mediaType
      : screen.kind === "season" ? detailEntry?.item.classification.effective || "tv" : "";
  const activeSearchMediaType = screen.kind === "category"
    ? screen.mediaType
    : screen.kind === "search"
      ? screen.mediaType
      : screen.kind === "discover"
        ? screen.mediaType
        : mediaTypes.some((type) => type.value === detailMediaType)
          ? detailMediaType as MediaType
          : "";

  return (
    <AppLayout
      activeSearchMediaType={activeSearchMediaType}
      backgroundFetchCount={backgroundFetchCount}
      counts={libraryModel.counts}
      onNavigate={navigate}
      preferences={preferences}
      preferencesUpdatedAt={preferencesQuery.dataUpdatedAt}
      screen={screen}
      username={user.username}
    >
      <AppScreens
        catalogEntry={catalogEntry}
        detailEntry={detailEntry}
        // A list fetched again after failing has no rows yet either, so it is still loading rather than missing the work.
        libraryLoading={libraryQuery.data === undefined && libraryQuery.isFetching}
        model={libraryModel}
        navigate={navigate}
        onOpenCatalog={openCatalog}
        onOpenDetail={openDetail}
        preferences={preferences}
        screen={screen}
        user={user}
      />
    </AppLayout>
  );
}

export default App;
