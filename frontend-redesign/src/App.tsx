import { lazy, Suspense, useEffect, useMemo, useState } from "react";

import { AppShell } from "./components/AppShell";
import { mediaTypes } from "./constants";
import { useLibrary } from "./hooks/useLibrary";
import { usePreferences } from "./hooks/usePreferences";
import { useProviders } from "./hooks/useProviders";
import { DetailScreen } from "./screens/DetailScreen";
import { CategoryScreen, HomeScreen, SearchResultsScreen } from "./screens/LibraryScreens";
import { LogoutScreen, SettingsScreen, SignedOutScreen } from "./screens/UtilityScreens";
import type { MediaType, Screen } from "./types";

const StatsScreen = lazy(() => import("./screens/StatsScreen"));

export default function App() {
  const { catalog, library, state, addToLibrary, updateRecord, deleteRecord } = useLibrary();
  const { preferences, updatePreferences } = usePreferences();
  const { providers, updateProvider, healthcheckProvider } = useProviders();
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [screen]);

  const counts = useMemo(
    () =>
      mediaTypes.reduce<Record<MediaType, number>>(
        (result, type) => ({ ...result, [type.value]: library.filter((item) => item.mediaType === type.value).length }),
        { movie: 0, tv: 0, anime: 0, manga: 0, game: 0, book: 0 }
      ),
    [library]
  );

  const detailItem = screen.kind === "detail" ? catalog.find((item) => item.id === screen.mediaId) : undefined;
  const searchMediaType =
    screen.kind === "category"
      ? screen.mediaType
      : screen.kind === "search"
        ? screen.mediaType
        : screen.kind === "detail" && detailItem
          ? detailItem.mediaType
          : preferences.defaultSearchType;
  const searchQuery = screen.kind === "search" ? screen.query : "";
  const openDetail = (mediaId: string) => setScreen({ kind: "detail", mediaId });

  if (signedOut) {
    return (
      <SignedOutScreen
        onReturn={() => {
          setSignedOut(false);
          setScreen({ kind: "home" });
        }}
      />
    );
  }

  return (
    <AppShell
      counts={counts}
      screen={screen}
      searchMediaType={searchMediaType}
      searchQuery={searchQuery}
      motionEnabled={preferences.motionEnabled}
      onNavigate={setScreen}
      onSearch={(query, mediaType) => setScreen({ kind: "search", query, mediaType })}
    >
      {screen.kind === "home" && <HomeScreen library={library} state={state} onOpen={openDetail} />}
      {screen.kind === "category" && (
        <CategoryScreen library={library} mediaType={screen.mediaType} state={state} onOpen={openDetail} />
      )}
      {screen.kind === "search" && (
        <SearchResultsScreen
          catalog={catalog}
          library={library}
          mediaType={screen.mediaType}
          query={screen.query}
          providers={providers}
          onAdd={addToLibrary}
          onOpen={openDetail}
        />
      )}
      {screen.kind === "detail" && detailItem && (
        <DetailScreen
          item={detailItem}
          records={state.records[detailItem.id] ?? []}
          onDeleteRecord={(recordId) => {
            const isLastRecord = (state.records[detailItem.id] ?? []).length <= 1;
            deleteRecord(detailItem.id, recordId);
            if (isLastRecord) {
              setScreen({ kind: "home" });
            }
          }}
          onUpdateRecord={(record) => updateRecord(detailItem.id, record)}
        />
      )}
      {screen.kind === "stats" && (
        <Suspense fallback={<section className="pageScreen statsScreen"><p className="emptyState">통계를 불러오는 중...</p></section>}>
          <StatsScreen library={library} state={state} />
        </Suspense>
      )}
      {screen.kind === "settings" && (
        <SettingsScreen
          preferences={preferences}
          providers={providers}
          onChange={updatePreferences}
          onHealthcheckProvider={healthcheckProvider}
          onUpdateProvider={updateProvider}
        />
      )}
      {screen.kind === "logout" && (
        <LogoutScreen onCancel={() => setScreen({ kind: "home" })} onLogout={() => setSignedOut(true)} />
      )}
    </AppShell>
  );
}
