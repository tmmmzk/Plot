import { emptyCatalog, emptyContributors } from "../../lib/mediaDefinitions";
import type { Catalog, CatalogCredits } from "../../types/media";
import type { MediaStructure, StructureItem } from "../../types/library";

type Group = MediaStructure["groups"][number];

// TMDB's season 0 holds a series' specials, whatever it is called.
export function seasonNumberLabel(number: string | number) {
  return Number(number) === 0 ? "스페셜" : `시즌 ${number}`;
}

const nameKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");

// The provider's name for a season, shown beside its number only when it says something more. TMDB calls a
// season it has no name for "시즌 N" (or an untranslated "Season N"), and many names are the work's title with or
// without the number; a name left with nothing once the number and the title are taken out adds nothing.
// A name that leads with its own number ("시즌 01 : 이스트 블루 편") is shown without it, since the number is
// beside it. The rest of a name is shown as the provider wrote it.
export function seasonName(group: Pick<Group, "number" | "title">, workTitles: (string | null | undefined)[]) {
  if (group.number === null || group.number === 0) return null;
  const numbered = new RegExp(`^(?:시즌|season|series)\\s*0*${group.number}(?!\\d)`, "i");
  const name = group.title.trim().replace(new RegExp(`${numbered.source}[\\s:：\\-–—]*`, "i"), "").trim();
  let rest = nameKey(name);
  const title = workTitles.map((value) => nameKey(value ?? "")).find((value) => value && rest.startsWith(value));
  if (title) rest = rest.slice(title.length);
  rest = rest.replace(numbered, "").replace(new RegExp(`^0*${group.number}$`), "");
  return rest ? name : null;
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
  // Its own cast, where the provider gives one.
  credits?: CatalogCredits | null;
  // Its own response has arrived or failed, so nothing more about it is on the way.
  settled: boolean;
};

export function seasonData(
  structure: MediaStructure | undefined,
  requested: { data?: MediaStructure; isError: boolean },
  season: string
): SeasonData {
  // A response for another season (the work's default one, say) says nothing of this season's episodes.
  const own = requested.data?.selected_group === season ? requested.data : undefined;
  return {
    listed: structure?.groups.find((group) => group.id === season),
    detail: own?.groups.find((group) => group.id === season),
    items: own?.items,
    credits: own?.credits,
    settled: !!own || requested.isError
  };
}

export type SeasonLoading = ReturnType<typeof seasonOverview>["loading"];

// The work keeps its title; the season's number and provider name are presented separately. Nothing of the
// series stands in for the season: what has not arrived is reported as loading, not filled in.
export function seasonOverview(
  title: string,
  posterUrl: string,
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
    year: released && released.precision !== "text" ? Number(released.value.slice(0, 4)) : null,
    total: group?.item_count ?? null,
    loading: {
      poster: !listed,
      score: !listed,
      // The list leaves out the synopsis TMDB has only in another language; the season's own response adds it.
      synopsis: !listed || (!season.listed?.description && !season.settled),
      // Status, end date and runtime are worked out from the episodes.
      facts: !season.settled,
      cast: !season.settled
    },
    // The season's own cast; a season without one shows none rather than the series'.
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
