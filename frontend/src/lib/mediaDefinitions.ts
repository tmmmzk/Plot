import { artworkConfig } from "./artwork";
import { type Translate } from "../i18n";
import { faBook, faBookOpen, faBookmark, faCheck, faCircleQuestion, faFilm, faGamepad, faHouse, faPause, faPlay, faTv, faWandMagicSparkles, faXmark } from "@fortawesome/free-solid-svg-icons";
import type { Catalog, CatalogContributors, CatalogPreview, ItemSummary, MediaCategory, ProgressUnit, RelationCode, ReleaseCode, ReleaseStatus, SearchResult, StoredMediaType } from "../types/media";
import type { HomeSectionKey, UserPreferences } from "../types/preferences";

export type LibrarySort = "recent" | "title" | "release" | "progress";
export type TrackingStatus = "planned" | "in_progress" | "completed" | "paused" | "dropped";
export const mediaCategories = (t: Translate): Array<{ value: MediaCategory; label: string; icon: typeof faHouse }> => ([
  { value: "movie", label: t("media.categories.movie"), icon: faFilm }, { value: "tv", label: t("media.categories.tv"), icon: faTv },
  { value: "anime", label: t("media.categories.anime"), icon: faWandMagicSparkles }, { value: "manga", label: t("media.categories.manga"), icon: faBookOpen },
  { value: "game", label: t("media.categories.game"), icon: faGamepad }, { value: "book", label: t("media.categories.book"), icon: faBook }
]);
export const categoryLabels = (t: Translate): Record<MediaCategory, string> => ({ movie: t("media.categories.movie"), tv: t("media.categories.tv"), anime: t("media.categories.anime"), manga: t("media.categories.manga"), game: t("media.categories.game"), book: t("media.categories.book") });
// The server's unit for each kind, for a work whose details have not loaded yet.
export const progressUnits: Record<string, ProgressUnit> = { movie: "item", tv: "episode", anime: "episode", manga: "chapter", game: "hour", book: "page" };
export const statusLabels = (t: Translate): Record<TrackingStatus, string> => ({ planned: t("media.statuses.planned"), in_progress: t("media.statuses.inProgress"), completed: t("media.statuses.completed"), paused: t("media.statuses.paused"), dropped: t("media.statuses.dropped") });
export const statusOrder: TrackingStatus[] = ["in_progress", "planned", "completed", "paused", "dropped"];
// The muted colours charts give each status, the same in both themes: the stats screen's and the rating sites' spreads.
export const statusChartColors: Record<TrackingStatus, string> = {
  planned: "#b7aa91", in_progress: "#778a9c", completed: "#7d9182", paused: "#a4a4a4", dropped: "#a68383"
};
export const defaultPreferences: UserPreferences = {
  theme: "system", setup_completed: true, search_sources: {}, date_format: "yyyy-mm-dd", time_format: "24h",
  week_starts_on: "monday", language: "ko", set_finished_on_complete: true, set_started_on_progress: true,
  complete_all_tv_seasons: false, library_grouping: "status", duplicate_display: "latest", library_sort: "recent",
  related_link_behavior: "internal", show_voice_actor_info: true, avatar_data_url: "", home_background_url: "",
  home_sections: [{ key: "in_progress", limit: 12 }, { key: "planned", limit: 12 }, { key: "recent", limit: 12 }]
};
export const homeSectionOptions = (t: Translate): Array<{ key: HomeSectionKey; label: string }> => ([
  { key: "in_progress", label: t("media.homeSections.inProgress") }, { key: "planned", label: t("media.homeSections.planned") }, { key: "recent", label: t("media.homeSections.recent") },
  { key: "completed", label: t("media.homeSections.completed") }, { key: "highly_rated", label: t("media.homeSections.highlyRated") }, { key: "movie", label: t("media.homeSections.movie") },
  { key: "tv", label: t("media.homeSections.tv") }, { key: "anime", label: t("media.homeSections.anime") }, { key: "manga", label: t("media.homeSections.manga") },
  { key: "game", label: t("media.homeSections.game") }, { key: "book", label: t("media.homeSections.book") }
]);
export const mediaFormatLabels = (t: Translate): Record<string, string> => ({
  TV: t("media.formats.tv"), TV_SHORT: t("media.formats.tvShort"), MOVIE: t("media.formats.movie"), SPECIAL: t("media.formats.special"), OVA: t("media.formats.ova"), ONA: t("media.formats.ona"), MUSIC: t("media.formats.music"),
  MANGA: t("media.formats.manga"), NOVEL: t("media.formats.novel"), ONE_SHOT: t("media.formats.oneShot"), "Main Game": t("media.formats.mainGame"), "DLC Addon": t("media.formats.dlcAddon"), Expansion: t("media.formats.expansion"),
  "Standalone Expansion": t("media.formats.standaloneExpansion"), "Expanded Game": t("media.formats.expandedGame"), Bundle: t("media.formats.bundle"), Remake: t("media.formats.remake"), Remaster: t("media.formats.remaster"), Port: t("media.formats.port"),
  Mod: t("media.formats.mod"), Episode: t("media.formats.episode"), Season: t("media.formats.season"), Pack: t("media.formats.pack"), Update: t("media.formats.update"), Fork: t("media.formats.fork")
});
// Release codes in each kind's words; a status no code covers shows the provider's wording.
const releaseStatusLabels = (t: Translate) => ({
  broadcast: { ongoing: t("media.releaseStatuses.broadcast.ongoing"), finished: t("media.releaseStatuses.broadcast.finished"), upcoming: t("media.releaseStatuses.broadcast.upcoming"), cancelled: t("media.releaseStatuses.broadcast.cancelled"), hiatus: t("media.releaseStatuses.broadcast.hiatus") },
  movie: { ongoing: t("media.releaseStatuses.movie.ongoing"), finished: t("media.releaseStatuses.movie.finished"), upcoming: t("media.releaseStatuses.movie.upcoming"), cancelled: t("media.releaseStatuses.movie.cancelled"), hiatus: t("media.releaseStatuses.movie.hiatus") },
  serial: { ongoing: t("media.releaseStatuses.serial.ongoing"), finished: t("media.releaseStatuses.serial.finished"), upcoming: t("media.releaseStatuses.serial.upcoming"), cancelled: t("media.releaseStatuses.serial.cancelled"), hiatus: t("media.releaseStatuses.serial.hiatus") },
  // IGDB's early access is ongoing; alpha, beta and rumored games are upcoming.
  game: { ongoing: t("media.releaseStatuses.game.ongoing"), finished: t("media.releaseStatuses.game.finished"), upcoming: t("media.releaseStatuses.game.upcoming"), cancelled: t("media.releaseStatuses.game.cancelled"), hiatus: t("media.releaseStatuses.game.hiatus") }
} satisfies Record<string, Record<ReleaseCode, string>>);
export function getReleaseStatusLabel(t: Translate, status: ReleaseStatus | null | undefined, kind: keyof ReturnType<typeof releaseStatusLabels>) {
  if (!status) return "";
  return status.code ? releaseStatusLabels(t)[kind][status.code] : status.source_text;
}
export const sourceLabels = (t: Translate): Record<string, string> => ({ ORIGINAL: t("media.sources.original"), MANGA: t("media.sources.manga"), LIGHT_NOVEL: t("media.sources.lightNovel"), VISUAL_NOVEL: t("media.sources.visualNovel"), VIDEO_GAME: t("media.sources.videoGame"), NOVEL: t("media.sources.novel"), WEB_NOVEL: t("media.sources.webNovel"), GAME: t("media.sources.game"), COMIC: t("media.sources.comic"), DOUJINSHI: t("media.sources.doujinshi"), ANIME: t("media.sources.anime"), LIVE_ACTION: t("media.sources.liveAction"), MULTIMEDIA_PROJECT: t("media.sources.multimediaProject"), PICTURE_BOOK: t("media.sources.pictureBook"), OTHER: t("media.sources.other") });
// The server's genre keys (backend apps/providers/genres.py); a genre no table knows comes as the provider named it.
const genreLabels = (t: Translate): Record<string, string> => ({
  action: t("media.genres.action"), adventure: t("media.genres.adventure"), animation: t("media.genres.animation"), comedy: t("media.genres.comedy"), crime: t("media.genres.crime"), documentary: t("media.genres.documentary"),
  drama: t("media.genres.drama"), family: t("media.genres.family"), fantasy: t("media.genres.fantasy"), history: t("media.genres.history"), horror: t("media.genres.horror"), music: t("media.genres.music"), mystery: t("media.genres.mystery"),
  romance: t("media.genres.romance"), sci_fi: t("media.genres.sciFi"), tv_movie: t("media.genres.tvMovie"), thriller: t("media.genres.thriller"), war: t("media.genres.war"), western: t("media.genres.western"), kids: t("media.genres.kids"),
  news: t("media.genres.news"), reality: t("media.genres.reality"), soap: t("media.genres.soap"), talk: t("media.genres.talk"), politics: t("media.genres.politics"), ecchi: t("media.genres.ecchi"), hentai: t("media.genres.hentai"),
  mahou_shoujo: t("media.genres.mahouShoujo"), mecha: t("media.genres.mecha"), psychological: t("media.genres.psychological"), slice_of_life: t("media.genres.sliceOfLife"), sports: t("media.genres.sports"),
  supernatural: t("media.genres.supernatural"), arcade: t("media.genres.arcade"), card_and_board: t("media.genres.cardAndBoard"), fighting: t("media.genres.fighting"), hack_and_slash: t("media.genres.hackAndSlash"),
  indie: t("media.genres.indie"), moba: t("media.genres.moba"), pinball: t("media.genres.pinball"), platformer: t("media.genres.platformer"), point_and_click: t("media.genres.pointAndClick"), puzzle: t("media.genres.puzzle"),
  quiz: t("media.genres.quiz"), racing: t("media.genres.racing"), real_time_strategy: t("media.genres.realTimeStrategy"), rpg: t("media.genres.rpg"), shooter: t("media.genres.shooter"), simulation: t("media.genres.simulation"),
  strategy: t("media.genres.strategy"), tactical: t("media.genres.tactical"), turn_based_strategy: t("media.genres.turnBasedStrategy"), visual_novel: t("media.genres.visualNovel")
});
export function getGenreLabel(t: Translate, genre: string) { return genreLabels(t)[genre] ?? genre; }
const providerNames = (t: Translate): Record<string, string> => ({ tmdb: t("media.providers.tmdb"), anilist: t("media.providers.anilist"), igdb: t("media.providers.igdb"), "kakao-books": t("media.providers.kakaoBooks"), yes24: t("media.providers.yes24"), "naver-books": t("media.providers.naverBooks"), "open-library": t("media.providers.openLibrary"), "national-library-korea": t("media.providers.nationalLibraryKorea"), myanimelist: t("media.providers.myanimelist") });
export function getProviderName(t: Translate, provider: string) { return providerNames(t)[provider] ?? provider; }
// A provider's name as the server lists it, in the screen's language where the dictionary names it.
export function providerDisplayName(t: Translate, provider: { provider_key: string; display_name: string }) {
  return providerNames(t)[provider.provider_key] ?? provider.display_name;
}
// One work at its provider, for list keys and for finding it among other results.
export function workKey(work: Pick<ItemSummary, "media_type"> & { source: Pick<ItemSummary["source"], "provider" | "id"> }) { return `${work.source.provider}:${work.media_type}:${work.source.id}`; }
export function emptyContributors(availability: CatalogContributors["people"]["availability"]): CatalogContributors {
  return { people: { items: [], sources: {}, availability }, companies: { items: [], sources: {}, availability } };
}
// A work opened before its details load; domains it lacks are not known yet.
export const emptyCatalog: Catalog = {
  publication: null,
  credits: {
    characters: { items: [], total: 0, coverage: "unknown", availability: "not_requested" },
    performers: { items: [], total: 0, coverage: "unknown", availability: "not_requested" }
  },
  contributors: emptyContributors("not_requested")
};
export const emptyPreview: CatalogPreview = { edition: null, volume: null, game_type: null, version_title: null, platforms: [], creators: [] };
export function unloadedCatalogFacts(mediaType: StoredMediaType) { return { preview: emptyPreview, progress_unit: progressUnits[mediaType] ?? "item" }; }
export function getCategoryLabel(t: Translate, category: MediaCategory) { return categoryLabels(t)[category]; }
/** A stored type a link names, which is the one thing that makes one outside the server's responses. */
export function storedMediaType(value: MediaCategory) { return value as string as StoredMediaType; }
/** A stored type taken for a category, the last resort for a work nobody has filed. */
export function storedAsCategory(mediaType: StoredMediaType) { return mediaType as string as MediaCategory; }
/** The category a work outside the library shows under: the screen's it was opened from, or the server's. `media_type` only names the provider's kind of record, */
export function catalogCategory(result: Pick<SearchResult, "classification" | "context_category" | "media_type">): MediaCategory { return result.context_category || result.classification?.automatic || storedAsCategory(result.media_type); }
export function getPublicationTotal(mediaType: StoredMediaType, catalog: Catalog): number | null {
  const publication = catalog.publication;
  const value = mediaType === "book" ? publication?.edition?.pages : mediaType === "manga" ? publication?.chapters : undefined;
  return value && value.basis !== "estimate" && value.value > 0 ? value.value : null;
}
export function getStatusLabel(t: Translate, status: string) { return statusLabels(t)[status as TrackingStatus] ?? status; }
export function getStatusIcon(status: string) { return { planned: faBookmark, in_progress: faPlay, completed: faCheck, paused: faPause, dropped: faXmark }[status] ?? faCircleQuestion; }
export function getHomeSectionLabel(t: Translate, key: HomeSectionKey) { return homeSectionOptions(t).find((option) => option.key === key)?.label ?? key; }
const relationLabels = (t: Translate): Record<RelationCode, string> => ({
  ADAPTATION: t("media.relations.adaptation"), ALTERNATIVE: t("media.relations.alternative"), CHARACTER: t("media.relations.character"), COMPILATION: t("media.relations.compilation"), CONTAINS: t("media.relations.contains"), OTHER: t("media.relations.other"), PARENT: t("media.relations.parent"),
  PREQUEL: t("media.relations.prequel"), SEQUEL: t("media.relations.sequel"), SIDE_STORY: t("media.relations.sideStory"), SOURCE: t("media.relations.source"), SPIN_OFF: t("media.relations.spinOff"), SUMMARY: t("media.relations.summary"), RECOMMENDATION: t("media.relations.recommendation"),
  COLLECTION: t("media.relations.collection"), SERIES: t("media.relations.series"), FRANCHISE: t("media.relations.franchise"), VERSION: t("media.relations.version"), VERSION_PARENT: t("media.relations.versionParent"), PARENT_GAME: t("media.relations.parentGame"), DLC: t("media.relations.dlc"),
  EXPANSION: t("media.relations.expansion"), STANDALONE_EXPANSION: t("media.relations.standaloneExpansion"), REMAKE: t("media.relations.remake"), REMASTER: t("media.relations.remaster"), PORT: t("media.relations.port"), BUNDLE: t("media.relations.bundle")
});
export function getRelationLabel(t: Translate, relation: RelationCode) { return relationLabels(t)[relation]; }
// A TV season by its number; TMDB's season 0 holds a series' specials, whatever it is called.
export function seasonNumberLabel(t: Translate, number: string | number) { return Number(number) === 0 ? t("media.seasons.special") : t("media.seasons.number", { number }); }
// An episode's title, or its number for one its provider gives no name.
export function episodeTitle(t: Translate, episode: { title: string; number: number | null }) {
  if (episode.title) return episode.title;
  return episode.number !== null ? t("detail.structure.episode", { number: episode.number }) : t("detail.structure.unnamedEpisode");
}
// Episodes released together: "1~8" when they run on, otherwise each of them. Episode codes ("E01–E08") keep the
// en dash in every language, as the codes themselves are English.
export function episodeNumbersLabel(t: Translate, numbers: number[], code?: (number: number) => string) {
  const format = code ?? String;
  const consecutive = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1);
  if (numbers.length > 1 && consecutive) {
    const [min, max] = [format(numbers[0]), format(numbers[numbers.length - 1])];
    return code ? `${min}–${max}` : t("common.format.numberRange", { min, max });
  }
  return numbers.map(format).join(", ");
}
// What goes before an episode's own name: "시즌 2 에피소드 3", "Season 2, Episode 3", "Special Episode 3".
export function episodeSeasonPrefix(t: Translate, number: string | number) {
  return Number(number) === 0 ? t("media.seasons.specialPrefix") : t("media.seasons.numberPrefix", { number });
}
export function getSeasonLabel(t: Translate, season: string) { return ({ WINTER: t("media.seasons.winter"), SPRING: t("media.seasons.spring"), SUMMER: t("media.seasons.summer"), FALL: t("media.seasons.fall") } as Record<string, string>)[season] ?? ""; }
// A work another screen points at, opened on the catalog screen; the screen fetches its facts.
export function summaryToSearchResult(work: ItemSummary): SearchResult {
  return {
    title: work.title, original_title: work.original_title, media_type: work.media_type, classification: work.classification, release_year: work.release_year, source: work.source,
    images: { poster: work.images.poster, backdrop: { url: "" } }, total: null, ...unloadedCatalogFacts(work.media_type)
  };
}

export function getArtworkLabel(t: Translate, kind: keyof typeof artworkConfig) { return t(artworkConfig[kind].label); }
