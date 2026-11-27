import { lazy, Suspense, useCallback, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { ApiError } from "../api/client";
import { AppLayout } from "../components/layout/AppLayout";
import { AuthScreen, BootScreen, ServiceErrorScreen } from "../features/auth/AuthScreen";
import { LoadingState } from "../components/ui";
import { setSignedIn } from "../lib/authSession";
import { findCatalogEntry } from "../lib/librarySelectors";
import { catalogCategory } from "../lib/mediaDefinitions";
import { useTheme } from "../lib/theme";
import { useLanguagePreference, useT } from "../i18n";
import type { AppBootstrap } from "../types/bootstrap";
import type { LibraryRecord } from "../types/library";
import type { SearchResult } from "../types/media";
import { appRedirect, detailTarget } from "./appNavigation";
import { AppScreens } from "./AppScreens";
import { useScreenNavigation } from "./routing";
import { useAppBootstrap, useAuthenticatedAppData } from "./useAppData";
import { rememberRecordAddress, useDetailEntry } from "./useDetailEntry";

const SetupScreen = lazy(() => import("../features/setup/SetupScreen").then((module) => ({ default: module.SetupScreen })));

function App() {
  const bootstrapQuery = useAppBootstrap();
  useTheme(undefined, !bootstrapQuery.data);

  if (bootstrapQuery.isPending || bootstrapQuery.isFetching && !bootstrapQuery.data) {
    return <BootScreen />;
  }
  if (bootstrapQuery.error && (!(bootstrapQuery.error instanceof ApiError) || bootstrapQuery.error.status !== 401)) {
    // A page from an older release cannot read this one's answers, so trying again means loading the new page.
    const outdated = bootstrapQuery.error instanceof ApiError && bootstrapQuery.error.outdated;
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
  const queryClient = useQueryClient();
  const detail = useDetailEntry(queryClient, screen);
  const detailEntry = detail.entry;

  // From here a request refused for having no session means the session ended, and sign-in takes over.
  useEffect(() => {
    setSignedIn(true);
    return () => setSignedIn(false);
  }, []);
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
      detailEntry,
      catalogEntry
    });
    // The same screen under its right address, such as after the work's category changes, stays where it is.
    if (redirect) navigate(redirect, true, { preserveScroll: redirect.kind === screen.kind });
  }, [catalogEntry, detailEntry, navigate, preferences.setup_completed, screen, user.is_staff]);

  useTheme(preferences.theme ?? "system");
  useLanguagePreference(preferences.language);
  const t = useT();

  const openDetail = useCallback((entryId: number, entry?: LibraryRecord) => {
    // The card's row opens its screen at once, without asking for the address it gives.
    if (entry) rememberRecordAddress(queryClient, entry);
    navigate(detailTarget(entryId, entry));
  }, [navigate, queryClient]);
  const openCatalog = useCallback((result: SearchResult) => {
    const existing = findCatalogEntry(result, libraryModel.library);
    if (existing) {
      openDetail(existing.id, existing);
      return;
    }
    navigate({ kind: "catalog", result });
  }, [libraryModel.library, navigate, openDetail]);

  if (screen.kind === "setup" || !preferences.setup_completed) {
    return (
      <Suspense fallback={<LoadingState label={t("app.loading.setup")} screen />}>
        <SetupScreen
          isStaff={user.is_staff}
          preferences={preferences}
          onFinish={() => navigate({ kind: "home" }, true)}
        />
      </Suspense>
    );
  }

  // The category of the work on screen, from what is known of the work and never from its address.
  const workCategory = catalogResult ? catalogCategory(catalogResult) : detailEntry?.item.classification.effective ?? "";
  const activeSearchCategory = screen.kind === "category" || screen.kind === "search" || screen.kind === "discover"
    ? screen.category
    : workCategory;

  return (
    <AppLayout
      activeSearchCategory={activeSearchCategory}
      workCategory={workCategory}
      backgroundFetchCount={backgroundFetchCount}
      onNavigate={navigate}
      preferences={preferences}
      preferencesUpdatedAt={preferencesQuery.dataUpdatedAt}
      screen={screen}
      username={user.username}
    >
      <AppScreens
        catalogEntry={catalogEntry}
        detailEntry={detailEntry}
        model={libraryModel}
        libraryStatus={{ loaded: libraryQuery.data !== undefined, error: libraryQuery.error, onRetry: () => void libraryQuery.refetch() }}
        detailStatus={detail}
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
