import { emptyContributors } from "../../lib/mediaDefinitions";
import type { Catalog, PublicationDate, ReleaseCode, ReleaseStatus } from "../../types/media";
import type { MediaStructure } from "../../types/library";

type Group = MediaStructure["groups"][number];

// Season groups still carry dates and status words; their facts are shown as a catalog of the season.
const seasonStatusCodes: Record<string, ReleaseCode> = { FINISHED: "finished", RELEASING: "ongoing", NOT_YET_RELEASED: "upcoming" };

function seasonDate(value: string | undefined): PublicationDate | null {
  if (!value) return null;
  const precision = /^\d{4}-\d{2}-\d{2}$/.test(value) ? "day" : /^\d{4}-\d{2}$/.test(value) ? "month" : /^\d{4}$/.test(value) ? "year" : "text";
  return { value, precision, basis: "reported" };
}

function seasonStatus(value: string | undefined): ReleaseStatus | null {
  return value ? { code: seasonStatusCodes[value] ?? null, source_text: value } : null;
}

export function seasonOverview(
  title: string,
  posterUrl: string,
  catalog: Catalog,
  number: string | number,
  group?: Group
) {
  const overview = catalog.overview;
  return {
    title: `${title} · ${group?.title || `시즌 ${number}`}`,
    posterUrl: group?.poster_url || posterUrl,
    year: group?.release_date ? Number(group.release_date.slice(0, 4)) || null : null,
    total: group?.item_count ?? null,
    catalog: {
      ...catalog,
      // People and companies describe the series, not one season.
      contributors: emptyContributors("unavailable"),
      // A season keeps the series' genres and backdrop; its synopsis and score are its own. TMDB rates seasons out of 10.
      overview: {
        received: ["description", "rating", "source_material"],
        description: group?.description || null,
        genres: overview?.genres ?? [],
        rating: group?.average_score != null ? { value: group.average_score, scale: 10 } : null,
        source_material: null,
        backdrop_url: overview?.backdrop_url ?? null
      },
      // A season shows its own average runtime and no series-wide language.
      screen: catalog.screen ? {
        received: ["runtime", "status", "episode_count", "released_at", "ended_at"],
        runtime: group?.runtime ?? null, original_language: null, format: null, broadcast_season: null,
        status: seasonStatus(group?.media_status), episode_count: group?.item_count ?? null,
        released_at: seasonDate(group?.release_date), ended_at: seasonDate(group?.end_date)
      } : catalog.screen
    } satisfies Catalog
  };
}
