import { emptyContributors } from "../../lib/mediaDefinitions";
import type { MediaMetadata } from "../../types/media";
import type { MediaStructure } from "../../types/library";

export function seasonOverview(
  title: string,
  posterUrl: string,
  metadata: MediaMetadata,
  number: string | number,
  group?: MediaStructure["groups"][number]
) {
  return {
    title: `${title} · ${group?.title || `시즌 ${number}`}`,
    posterUrl: group?.poster_url || posterUrl,
    year: group?.release_date ? Number(group.release_date.slice(0, 4)) || null : null,
    total: group?.item_count ?? null,
    metadata: {
      ...metadata,
      description: group?.description || "",
      release_date: group?.release_date || "",
      end_date: group?.end_date || "",
      episode_count: group?.item_count ?? null,
      media_status: group?.media_status || "",
      average_score: group?.average_score ?? null,
      media_format: "",
      source: "",
      // People and companies describe the series, not one season.
      // A season shows its own average runtime and no series-wide language.
      catalog: {
        ...metadata.catalog,
        contributors: emptyContributors("unavailable"),
        screen: metadata.catalog.screen ? {
          received: group?.runtime ? ["runtime"] : [], runtime: group?.runtime ?? null, original_language: null, format: null,
          status: null, broadcast_season: null, episode_count: null, released_at: null, ended_at: null
        } : metadata.catalog.screen
      },
      season: "",
      season_year: null
    } satisfies MediaMetadata
  };
}
