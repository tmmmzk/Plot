import { type PlainMessageKey, useT } from "../../i18n";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getAuthPosterManifest } from "../../api/admin";
import type { Tool } from "../../app/routing";
import { PosterWall } from "../../components/poster/PosterWall";
import { PageHeading, PageScreen } from "../../components/ui";
import { AUTH_POSTER_MANIFEST_CACHE_TTL_MS } from "../../lib/cache";
import { queryKeys } from "../../lib/queryKeys";
import styles from "./tools.module.css";

const toolCards: Array<{ tool: Tool; title: PlainMessageKey; description: PlainMessageKey }> = [
  { tool: "collage", title: "app.titles.collage", description: "tools.cards.description" }
];
// Different posters the banner asks for at most; its other slots repeat them, from the cache.
const bannerPosterCount = 8;

export function ToolsScreen({ onOpenTool }: { onOpenTool: (tool: Tool) => void }) {
  const t = useT();
  // The sign-in screen's posters, kept steady between renders so the wall does not shuffle again.
  const postersQuery = useQuery({ queryKey: queryKeys.authPosters.public, queryFn: getAuthPosterManifest, staleTime: AUTH_POSTER_MANIFEST_CACHE_TTL_MS });
  const posters = useMemo(() => postersQuery.data?.posters.slice(0, bannerPosterCount) ?? [], [postersQuery.data]);
  return (
    <PageScreen utility>
      <PageHeading title={t("app.nav.tools")} />
      <div className={styles.toolGrid}>
        {toolCards.map((card) => (
          <button className={styles.toolCard} key={card.tool} onClick={() => onOpenTool(card.tool)} type="button">
            {!!posters.length && (
              <span className={styles.toolPosters}>
                <PosterWall className={styles.toolWall} columnCount={8} rowCount={3} sources={posters} />
              </span>
            )}
            <span className={styles.toolText}><strong>{t(card.title)}</strong><span>{t(card.description)}</span></span>
          </button>
        ))}
      </div>
    </PageScreen>
  );
}
