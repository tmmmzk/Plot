import { faBook, faBookOpen, faBookmark, faCheck, faCircleQuestion, faFilm, faGamepad, faHouse, faPause, faPlay, faTv, faWandMagicSparkles, faXmark } from "@fortawesome/free-solid-svg-icons";
import type { CatalogContributors, DiscoverMediaType, MediaMetadata, MediaType, RelatedMedia, SearchResult } from "../types/media";
import type { HomeSectionKey, UserPreferences } from "../types/preferences";

export type LibrarySort = "recent" | "title" | "release" | "progress";
export type TrackingStatus = "planned" | "in_progress" | "completed" | "paused" | "dropped";
export const mediaTypes: Array<{ value: DiscoverMediaType; label: string; icon: typeof faHouse }> = [
  { value: "movie", label: "영화", icon: faFilm }, { value: "tv", label: "TV", icon: faTv },
  { value: "anime", label: "애니메이션", icon: faWandMagicSparkles }, { value: "manga", label: "만화", icon: faBookOpen },
  { value: "game", label: "게임", icon: faGamepad }, { value: "book", label: "도서", icon: faBook }
];
export const mediaTypeLabels: Record<MediaType, string> = { movie: "영화", tv: "TV", anime: "애니메이션", manga: "만화", game: "게임", book: "도서", comic: "코믹", boardgame: "보드게임" };
export const statusLabels: Record<TrackingStatus, string> = { planned: "계획됨", in_progress: "진행 중", completed: "완료", paused: "중단", dropped: "그만둠" };
export const statusOrder: TrackingStatus[] = ["in_progress", "planned", "completed", "paused", "dropped"];
export const defaultPreferences: UserPreferences = {
  theme: "system", setup_completed: true, search_sources: {}, date_format: "yyyy-mm-dd", time_format: "24h",
  week_starts_on: "monday", locale: "ko-KR", set_finished_on_complete: true, set_started_on_progress: true,
  complete_all_tv_seasons: false, library_grouping: "status", duplicate_display: "latest", library_sort: "recent",
  related_link_behavior: "internal", show_voice_actor_info: true, avatar_data_url: "", home_background_url: "",
  home_sections: [{ key: "in_progress", limit: 12 }, { key: "planned", limit: 12 }, { key: "recent", limit: 12 }]
};
export const homeSectionOptions: Array<{ key: HomeSectionKey; label: string }> = [
  { key: "in_progress", label: "진행 중" }, { key: "planned", label: "계획됨" }, { key: "recent", label: "최근 업데이트" },
  { key: "completed", label: "최근 완료" }, { key: "highly_rated", label: "높은 점수" }, { key: "movie", label: "영화" },
  { key: "tv", label: "TV" }, { key: "anime", label: "애니메이션" }, { key: "manga", label: "만화" },
  { key: "game", label: "게임" }, { key: "book", label: "도서" }
];
export const mediaFormatLabels: Record<string, string> = {
  TV: "TV 시리즈", TV_SHORT: "단편 TV", MOVIE: "극장판", SPECIAL: "스페셜", OVA: "OVA", ONA: "ONA", MUSIC: "뮤직",
  MANGA: "만화", NOVEL: "소설", ONE_SHOT: "단편", "Main Game": "본편", "DLC Addon": "DLC", Expansion: "확장팩",
  "Standalone Expansion": "독립 확장팩", "Expanded Game": "확장판", Bundle: "번들", Remake: "리메이크", Remaster: "리마스터", Port: "이식판",
  Mod: "모드", Episode: "에피소드", Season: "시즌", Pack: "팩", Update: "업데이트", Fork: "포크"
};
export const mediaStatusLabels: Record<string, string> = { FINISHED: "완결", RELEASING: "방영 중", NOT_YET_RELEASED: "방영 예정", CANCELLED: "취소됨", HIATUS: "휴재" };
export const sourceLabels: Record<string, string> = { ORIGINAL: "오리지널", MANGA: "만화 원작", LIGHT_NOVEL: "라이트 노벨 원작", VISUAL_NOVEL: "비주얼 노벨 원작", VIDEO_GAME: "게임 원작", NOVEL: "소설 원작", WEB_NOVEL: "웹소설 원작", GAME: "보드·카드 게임 원작", COMIC: "코믹 원작", DOUJINSHI: "동인지 원작", ANIME: "애니메이션 원작", LIVE_ACTION: "실사 원작", MULTIMEDIA_PROJECT: "미디어 믹스", PICTURE_BOOK: "그림책 원작", OTHER: "기타" };
export const providerNames: Record<string, string> = { tmdb: "TMDB", anilist: "AniList", igdb: "IGDB", "kakao-books": "Kakao Books", yes24: "YES24", "naver-books": "Naver Books", "open-library": "Open Library", "national-library-korea": "국립중앙도서관" };
export function emptyContributors(availability: CatalogContributors["people"]["availability"]): CatalogContributors {
  return { people: { items: [], sources: {}, availability }, companies: { items: [], sources: {}, availability } };
}
export const emptyMediaMetadata: MediaMetadata = {
  description: "", backdrop_url: "", genres: [], media_format: "", media_status: "", source: "", average_score: null,
  duration_minutes: null, season: "", season_year: null, catalog: { publication: null, credits: { character_participations: { items: [], coverage: "unknown", language_filter: null, availability: "not_requested" }, performances: { items: [], coverage: "unknown", language_filter: null, availability: "not_requested" } }, contributors: emptyContributors("not_requested") }, release_date: "", end_date: "",
  platforms: [], language: "", episode_count: null,
  time_to_beat_hastily_hours: null, time_to_beat_normally_hours: null, time_to_beat_completely_hours: null, time_to_beat_count: null, progress_unit: "item"
};
export function getMediaTypeLabel(mediaType: string) { return mediaTypeLabels[mediaType as MediaType] ?? mediaType; }
export function getPublicationTotal(mediaType: string, metadata: MediaMetadata): number | null {
  const publication = metadata.catalog.publication;
  const value = mediaType === "book" ? publication?.edition?.pages : mediaType === "manga" ? publication?.chapters : undefined;
  return value && value.basis !== "estimate" && value.value > 0 ? value.value : null;
}
export function getStatusLabel(status: string) { return statusLabels[status as TrackingStatus] ?? status; }
export function getStatusIcon(status: string) { return { planned: faBookmark, in_progress: faPlay, completed: faCheck, paused: faPause, dropped: faXmark }[status] ?? faCircleQuestion; }
export function getHomeSectionLabel(key: HomeSectionKey) { return homeSectionOptions.find((option) => option.key === key)?.label ?? key; }
export function isRefreshableProvider(provider: string) { return ["anilist", "tmdb", "open-library", "igdb", "yes24", "kakao-books", "national-library-korea"].includes(provider); }
export function getRelationLabel(relation: string) {
  const labels: Record<string, string> = { ADAPTATION: "각색", ALTERNATIVE: "대체 버전", CHARACTER: "캐릭터", COMPILATION: "합본", CONTAINS: "수록", FRANCHISE: "프랜차이즈", OTHER: "연관 작품", PARENT: "상위 작품", PREQUEL: "이전 작품", SEQUEL: "후속 작품", SIDE_STORY: "외전", SOURCE: "원작", SPIN_OFF: "스핀오프", SUMMARY: "요약판" };
  return labels[relation] ?? relation.replace(/_/g, " ");
}
export function getSeasonLabel(season: string) { return ({ WINTER: "겨울", SPRING: "봄", SUMMER: "여름", FALL: "가을" } as Record<string, string>)[season] ?? ""; }
export function relatedToSearchResult(related: RelatedMedia, provider: string): SearchResult {
  return { provider_key: provider, provider_name: providerNames[provider] ?? provider, provider_id: related.id, media_type: related.media_type as MediaType, title: related.title, subtitle: related.subtitle, original_title: related.original_title, year: related.release_year, poster_url: related.poster_url, external_url: related.external_url, total: null, raw: {}, metadata: emptyMediaMetadata };
}
