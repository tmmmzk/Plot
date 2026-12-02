import { type ReactNode, useMemo, useState } from "react";

import type { Navigate, Screen } from "../../app/routing";
import { useLibraryCounts } from "../../lib/libraryCounts";
import type { MediaCategory } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { HomeBackground } from "../artwork/HomeBackground";
import { OverArtworkContext } from "../artwork/overArtwork";
import { BackgroundRefreshIndicator } from "../ui";
import { DesktopSidebar, TopSearchBar } from "./AppChrome";
import { MobileChrome } from "./MobileChrome";
import styles from "./app-layout.module.css";

export function AppLayout({
  activeSearchCategory,
  workCategory,
  backgroundFetchCount,
  children,
  onNavigate,
  preferences,
  preferencesUpdatedAt,
  screen,
  username
}: {
  activeSearchCategory: MediaCategory | "";
  workCategory: MediaCategory | "";
  backgroundFetchCount: number;
  children: ReactNode;
  onNavigate: Navigate;
  preferences: UserPreferences;
  preferencesUpdatedAt: number;
  screen: Screen;
  username: string;
}) {
  // The menu's count of each category's cards.
  const libraryCounts = useLibraryCounts().data;
  const counts = useMemo(
    () => Object.fromEntries(Object.entries(libraryCounts ?? {}).map(([category, count]) => [category, count.cards])),
    [libraryCounts]
  );
  const [failedBackground, setFailedBackground] = useState<{ dataUpdatedAt: number; url: string } | null>(null);
  const showHomeBackground = screen.kind === "home"
    && Boolean(preferences.home_background_url)
    && (
      !failedBackground
      || failedBackground.url !== preferences.home_background_url
      || failedBackground.dataUpdatedAt !== preferencesUpdatedAt
    );
  const initialQuery = screen.kind === "search" ? screen.query : "";
  const search = (query: string, category: MediaCategory | "") => {
    onNavigate({ kind: "search", query, category });
  };

  return (
    <div className={styles.shell}>
      {backgroundFetchCount > 0 && <BackgroundRefreshIndicator />}
      <DesktopSidebar
        avatar={preferences.avatar_data_url}
        counts={counts}
        onNavigate={onNavigate}
        screen={screen}
        username={username}
        workCategory={workCategory}
      />
      <MobileChrome
        activeCategory={activeSearchCategory}
        avatar={preferences.avatar_data_url}
        counts={counts}
        initialQuery={initialQuery}
        screen={screen}
        username={username}
        workCategory={workCategory}
        onNavigate={onNavigate}
        onSearch={search}
      />

      <main className={styles.workspace} data-home-background={showHomeBackground ? "" : undefined}>
        {showHomeBackground && (
          <HomeBackground
            onError={() => setFailedBackground({
                dataUpdatedAt: preferencesUpdatedAt,
                url: preferences.home_background_url
              })}
            src={preferences.home_background_url}
          />
        )}
        <div className={styles.searchChrome}>
          <TopSearchBar
            activeCategory={activeSearchCategory}
            initialQuery={initialQuery}
            onSearch={search}
          />
        </div>
        <div className={styles.screenFrame}><OverArtworkContext value={showHomeBackground}>{children}</OverArtworkContext></div>
      </main>
    </div>
  );
}
