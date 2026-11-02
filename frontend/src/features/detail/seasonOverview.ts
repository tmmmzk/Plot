import { emptyCatalog, emptyContributors } from "../../lib/mediaDefinitions";
import type { Catalog, CatalogCredits } from "../../types/media";
import type { MediaStructure, StructureItem } from "../../types/library";

type Group = MediaStructure["groups"][number];

// The provider's name for a season, shown under its number where it says something of its own. Only the
// names that say nothing are left out: TMDB's own "시즌 N" (or an untranslated "Season N") for a season it has no
// name for, and the work's own title. Every other name is shown as the provider wrote it.
export function seasonName(group: Pick<Group, "number" | "title">, workTitles: (string | null | undefined)[]) {
  const name = group.title.trim();
  if (group.number === null || group.number === 0 || !name) return null;
  if (name === `시즌 ${group.number}` || name.toLowerCase() === `season ${group.number}`) return null;
  return workTitles.some((title) => title?.trim() === name) ? null : name;
}

// What a season page knows of its season. The series' list of seasons already gives each one's name, poster,
// synopsis, score, air date and episode count; the season's own response adds its episodes and what they tell
// (whether it has finished, when, and how long an episode runs).
export type SeasonData = {
  // The season as the list gives it, once the list has arrived.
  listed?: Group;
  // The season as its own response gives it.
  detail?: Group;
  items?: StructureItem[];
  // Its own response has arrived or failed, so nothing more about it is on the way.
  settled: boolean;
  // Its own cast, read apart from its response, and whether that has arrived or failed.
  credits?: CatalogCredits;
  castSettled: boolean;
};

type Read<T> = { data?: T; isError: boolean };

export function seasonData(structure: MediaStructure | undefined, requested: Read<MediaStructure>, cast: Read<CatalogCredits>, season: string): SeasonData {
  // A response for another season (the work's default one, say) says nothing of this season's episodes.
  const own = requested.data?.selected_group === season ? requested.data : undefined;
  return {
    listed: structure?.groups.find((group) => group.id === season),
    detail: own?.groups.find((group) => group.id === season),
    items: own?.items,
    settled: !!own || requested.isError,
    credits: cast.data,
    castSettled: !!cast.data || cast.isError
  };
}

export type SeasonLoading = ReturnType<typeof seasonOverview>["loading"];

// The work keeps its title; the season's number and provider name are presented separately. Nothing of the
// series stands in for the season: what has not arrived is reported as loading, not filled in.
export function seasonOverview(
  title: string,
  posterUrl: string,
  // Null while the series' details are still on their way.
  seriesPointColor: string | null,
  catalog: Catalog,
  season: SeasonData
) {
  const overview = catalog.overview;
  const group = season.detail ?? season.listed;
  const released = group?.released_at;
  const listed = !!season.listed;
  return {
    title,
    // A season TMDB has no poster for shows the series' poster, once that is known to be so.
    posterUrl: group?.poster_url || posterUrl,
    // The colour of the poster shown, so a season's waits for its response; null while it is on its way, and "" once
    // there is none.
    pointColor: !listed || (group?.poster_url && !season.settled) ? null : season.detail?.point_color || seriesPointColor,
    year: released && released.precision !== "text" ? Number(released.value.slice(0, 4)) : null,
    total: group?.item_count ?? null,
    loading: {
      poster: !listed,
      score: !listed,
      // The list leaves out the synopsis TMDB has only in another language; the season's own response adds it.
      synopsis: !listed || (!season.listed?.description && !season.settled),
      // Status, end date and runtime are worked out from the episodes.
      facts: !season.settled,
      cast: !season.castSettled
    },
    // The season's own cast; a season without one, or whose cast failed, shows none rather than the series'.
    credits: season.credits ?? emptyCatalog.credits,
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
