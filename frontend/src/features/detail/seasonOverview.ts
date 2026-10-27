import { emptyContributors } from "../../lib/mediaDefinitions";
import type { Catalog } from "../../types/media";
import type { MediaStructure } from "../../types/library";

type Group = MediaStructure["groups"][number];

export function seasonNumberLabel(number: string | number) {
  return `시즌 ${number}`;
}

// The work keeps its title; the season's number and provider name are presented separately.
export function seasonOverview(
  title: string,
  posterUrl: string,
  catalog: Catalog,
  group?: Group
) {
  const overview = catalog.overview;
  const released = group?.released_at;
  return {
    title,
    posterUrl: group?.poster_url || posterUrl,
    year: released && released.precision !== "text" ? Number(released.value.slice(0, 4)) : null,
    total: group?.item_count ?? null,
    catalog: {
      ...catalog,
      // People and companies describe the series, not one season.
      contributors: emptyContributors("unavailable"),
      // A season keeps the series' genres; its synopsis and score are its own.
      overview: {
        description: group?.description || null,
        genres: overview?.genres ?? [],
        rating: group?.rating ?? null,
        source_material: null
      },
      // A season shows its own average runtime and no series-wide language. Its status is worked out
      // from the episodes' air dates, so it has no provider wording of its own.
      screen: catalog.screen ? {
        runtime: group?.runtime ?? null, original_language: null, format: null, broadcast_season: null,
        status: group?.status ? { code: group.status, source_text: group.status } : null, episode_count: group?.item_count ?? null,
        released_at: released ?? null, ended_at: group?.ended_at ?? null
      } : catalog.screen
    } satisfies Catalog
  };
}
