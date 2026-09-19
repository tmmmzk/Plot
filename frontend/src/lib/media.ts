import {
  faBook,
  faBookOpen,
  faBookmark,
  faCheck,
  faCircleQuestion,
  faFilm,
  faGamepad,
  faHouse,
  faPause,
  faPlay,
  faTv,
  faWandMagicSparkles,
  faXmark
} from "@fortawesome/free-solid-svg-icons";

import type {
  HomeSectionKey,
  HomeSectionPreference,
  DiscoverMediaType,
  LibraryItem,
  LibrarySummary,
  MediaMetadata,
  MediaType,
  RelatedMedia,
  SearchResult,
  UserPreferences
} from "../types";

export type LibrarySort = "recent" | "title" | "release" | "progress";
export type TrackingStatus = "planned" | "in_progress" | "completed" | "paused" | "dropped";

export const mediaTypes: Array<{ value: DiscoverMediaType; label: string; icon: typeof faHouse }> = [
  { value: "movie", label: "영화", icon: faFilm },
  { value: "tv", label: "TV", icon: faTv },
  { value: "anime", label: "애니메이션", icon: faWandMagicSparkles },
  { value: "manga", label: "만화", icon: faBookOpen },
  { value: "game", label: "게임", icon: faGamepad },
  { value: "book", label: "도서", icon: faBook }
];

export const mediaTypeLabels: Record<MediaType, string> = {
  movie: "영화",
  tv: "TV",
  anime: "애니메이션",
  manga: "만화",
  game: "게임",
  book: "도서",
  comic: "코믹",
  boardgame: "보드게임"
};

export const statusLabels: Record<TrackingStatus, string> = {
  planned: "계획됨",
  in_progress: "진행 중",
  completed: "완료",
  paused: "중단",
  dropped: "그만둠"
};

export const statusOrder: TrackingStatus[] = ["in_progress", "planned", "completed", "paused", "dropped"];

export const defaultPreferences: UserPreferences = {
  theme: "system",
  setup_completed: true,
  search_sources: {},
  date_format: "yyyy-mm-dd",
  time_format: "24h",
  week_starts_on: "monday",
  locale: "ko-KR",
  set_finished_on_complete: true,
  set_started_on_progress: true,
  complete_all_tv_seasons: false,
  library_grouping: "status",
  duplicate_display: "latest",
  library_sort: "recent",
  related_link_behavior: "internal",
  avatar_data_url: "",
  home_background_url: "",
  home_sections: [
    { key: "in_progress", limit: 12 },
    { key: "planned", limit: 12 },
    { key: "recent", limit: 12 }
  ]
};

export const homeSectionOptions: Array<{ key: HomeSectionKey; label: string }> = [
  { key: "in_progress", label: "진행 중" },
  { key: "planned", label: "계획됨" },
  { key: "recent", label: "최근 업데이트" },
  { key: "completed", label: "최근 완료" },
  { key: "highly_rated", label: "높은 점수" },
  { key: "movie", label: "영화" },
  { key: "tv", label: "TV" },
  { key: "anime", label: "애니메이션" },
  { key: "manga", label: "만화" },
  { key: "game", label: "게임" },
  { key: "book", label: "도서" }
];

export const mediaFormatLabels: Record<string, string> = {
  TV: "TV 시리즈",
  TV_SHORT: "단편 TV",
  MOVIE: "극장판",
  SPECIAL: "스페셜",
  OVA: "OVA",
  ONA: "ONA",
  MUSIC: "뮤직",
  MANGA: "만화",
  NOVEL: "소설",
  ONE_SHOT: "단편",
  "Main Game": "본편",
  "DLC Addon": "DLC",
  Expansion: "확장팩",
  "Standalone Expansion": "독립 확장팩",
  Bundle: "번들",
  Remake: "리메이크",
  Remaster: "리마스터",
  Port: "이식판"
};

export const mediaStatusLabels: Record<string, string> = {
  FINISHED: "완결",
  RELEASING: "방영 중",
  NOT_YET_RELEASED: "방영 예정",
  CANCELLED: "취소됨",
  HIATUS: "휴재"
};

export const sourceLabels: Record<string, string> = {
  ORIGINAL: "오리지널",
  MANGA: "만화 원작",
  LIGHT_NOVEL: "라이트 노벨 원작",
  VISUAL_NOVEL: "비주얼 노벨 원작",
  VIDEO_GAME: "게임 원작",
  NOVEL: "소설 원작",
  WEB_NOVEL: "웹소설 원작",
  GAME: "게임 원작",
  COMIC: "코믹 원작",
  OTHER: "기타"
};

export const providerNames: Record<string, string> = {
  tmdb: "TMDB",
  anilist: "AniList",
  igdb: "IGDB",
  "kakao-books": "Kakao Books",
  yes24: "YES24",
  "naver-books": "Naver Books",
  "open-library": "Open Library",
  "national-library-korea": "국립중앙도서관"
};

export const emptyMediaMetadata: MediaMetadata = {
  description: "",
  backdrop_url: "",
  genres: [],
  media_format: "",
  media_status: "",
  source: "",
  studios: [],
  average_score: null,
  duration_minutes: null,
  season: "",
  season_year: null,
  characters: [],
  release_date: "",
  end_date: "",
  creators: [],
  publishers: [],
  platforms: [],
  language: "",
  isbn: "",
  episode_count: null,
  chapter_count: null,
  volume_count: null,
  page_count: null,
  time_to_beat_hastily_hours: null,
  time_to_beat_normally_hours: null,
  time_to_beat_completely_hours: null,
  time_to_beat_count: null,
  progress_unit: "item"
};


export function getMediaCounts(library: LibrarySummary[]) {
  return mediaTypes.reduce<Record<string, number>>((counts, type) => {
    counts[type.value] = library.filter((item) => (item.library_category || item.media_type) === type.value).length;
    return counts;
  }, {});
}

export function getHomeSectionItems(library: LibrarySummary[], section: HomeSectionPreference) {
  const byUpdated = (items: LibrarySummary[]) => [...items].sort((a, b) => dateTime(b.updated_at) - dateTime(a.updated_at));
  if (section.key === "in_progress" || section.key === "planned" || section.key === "completed") {
    return byUpdated(library.filter((item) => item.status === section.key));
  }
  if (section.key === "recent") {
    return byUpdated(library);
  }
  if (section.key === "highly_rated") {
    return [...library].filter((item) => item.score !== null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || dateTime(b.updated_at) - dateTime(a.updated_at));
  }
  return byUpdated(library.filter((item) => (item.library_category || item.media_type) === section.key));
}

export function getHomeSectionLabel(key: HomeSectionKey) {
  return homeSectionOptions.find((option) => option.key === key)?.label ?? key;
}

export function getLatestEntriesByMedia(entries: LibrarySummary[]) {
  const latestByMedia = new Map<number, LibrarySummary>();
  entries.forEach((entry) => {
    const current = latestByMedia.get(entry.media_id);
    const isLaterTracking = !current
      || entry.playthrough > current.playthrough
      || (entry.playthrough === current.playthrough && (
        dateTime(entry.updated_at) > dateTime(current.updated_at)
        || (entry.updated_at === current.updated_at && entry.id > current.id)
      ));
    if (isLaterTracking) {
      latestByMedia.set(entry.media_id, entry);
    }
  });
  return [...latestByMedia.values()];
}

export function getTrackingNumbers(entries: LibrarySummary[]) {
  const numbers = new Map<number, number>();
  entries.forEach((entry) => numbers.set(entry.id, entry.playthrough || entry.repeats || 1));
  return numbers;
}

export function mergeMediaMetadata(base?: Partial<MediaMetadata>, detail?: Partial<MediaMetadata>): MediaMetadata {
  const merged = { ...emptyMediaMetadata, ...(base ?? {}) };
  if (!detail) return merged;
  const textKeys: Array<keyof MediaMetadata> = [
    "description", "backdrop_url", "media_format", "media_status", "source", "season", "release_date", "end_date", "language", "isbn", "progress_unit", "library_category", "classification_basis",
    "publication_format", "edition_statement", "volume_label", "series_title", "edition_title", "availability_status"
  ];
  const listKeys: Array<keyof MediaMetadata> = ["genres", "studios", "characters", "creators", "publishers", "platforms"];
  textKeys.forEach((key) => {
    if (detail[key]) (merged[key] as MediaMetadata[typeof key]) = detail[key] as MediaMetadata[typeof key];
  });
  listKeys.forEach((key) => {
    const value = detail[key];
    if (Array.isArray(value) && value.length) (merged[key] as unknown[]) = value;
  });
  const numberKeys: Array<keyof MediaMetadata> = [
    "average_score", "duration_minutes", "season_year", "episode_count", "chapter_count", "volume_count", "page_count",
    "time_to_beat_hastily_hours", "time_to_beat_normally_hours", "time_to_beat_completely_hours", "time_to_beat_count", "score_scale"
  ];
  numberKeys.forEach((key) => {
    if (detail[key] !== null && detail[key] !== undefined) (merged[key] as number | null) = detail[key] as number;
  });
  return merged;
}

export function mergeProviderRaw(
  searchRaw: Record<string, unknown>,
  detailRaw?: Record<string, unknown>
): Record<string, unknown> {
  return { ...searchRaw, ...(detailRaw ?? {}) };
}

export function getCatalogDetailRows(result: SearchResult, metadata: MediaMetadata) {
  return getDetailRows({ ...metadata, provider: result.provider_key, media_type: result.media_type, release_year: result.year, total: result.total });
}

export function getMediaTypeLabel(mediaType: string) {
  return mediaTypeLabels[mediaType as MediaType] ?? mediaType;
}

export function getSearchResultSummary(
  result: SearchResult,
  searchCategory: MediaType | "",
  showProvider = false
): string {
  const { metadata } = result;
  const category = result.library_category || result.media_type;
  const compact = (value: string) => value.replace(/\s+/g, "").toLowerCase();
  const title = compact(result.title);
  const edition = metadata.edition_statement?.trim() || "";
  let volume = metadata.volume_label?.trim() || "";
  const volumeNumber = volume.match(/^(\d+)\s*권?$/);
  if (volumeNumber) {
    const number = Number(volumeNumber[1]);
    volume = new RegExp(`(^|\\D)0*${number}(\\D|$)`).test(result.title) ? "" : `${number}권`;
  }
  const details = [
    /개정|증보|합본|세트|큰\s*글[자씨]|축약|완역|특별판|한정판|large\s*print|revised|omnibus/i.test(edition) ? edition : "",
    volume,
    metadata.edition_title,
    result.provider_key === "igdb" && metadata.media_format !== "Main Game"
      ? mediaFormatLabels[metadata.media_format] : "",
    result.subtitle,
  ].filter((value): value is string => !!value?.trim() && !title.includes(compact(value)));
  const parts = [
    category !== searchCategory ? getMediaTypeLabel(category) : "",
    ...details,
    result.year ? String(result.year) : "",
    showProvider ? result.provider_name || result.provider_key : "",
  ];
  const seen = new Set<string>();
  return parts.filter((value) => {
    const key = compact(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((value) => value.trim()).join(" · ");
}

export function getStatusLabel(status: string) {
  return statusLabels[status as TrackingStatus] ?? status;
}

export function getStatusIcon(status: string) {
  return {
    planned: faBookmark,
    in_progress: faPlay,
    completed: faCheck,
    paused: faPause,
    dropped: faXmark
  }[status] ?? faCircleQuestion;
}

export function getPosterDate(item: LibrarySummary, preferences: UserPreferences) {
  if (item.status === "completed") {
    return item.finished_on_unknown ? "" : formatDate(item.finished_on ?? item.updated_at, preferences);
  }
  if (item.status === "in_progress") {
    return item.started_on_unknown ? "" : formatDate(item.started_on ?? item.updated_at, preferences);
  }
  if (item.started_on_unknown || item.finished_on_unknown) {
    return "";
  }
  return formatDate(item.started_on ?? item.created_at, preferences);
}

export function isRefreshableProvider(provider: string) {
  return ["anilist", "tmdb", "open-library", "igdb", "yes24", "kakao-books", "national-library-korea"].includes(provider);
}

export function getRelationLabel(relation: string) {
  const labels: Record<string, string> = {
    ADAPTATION: "각색",
    ALTERNATIVE: "대체 버전",
    CHARACTER: "캐릭터",
    COMPILATION: "합본",
    CONTAINS: "수록",
    FRANCHISE: "프랜차이즈",
    OTHER: "연관 작품",
    PARENT: "상위 작품",
    PREQUEL: "이전 작품",
    SEQUEL: "후속 작품",
    SIDE_STORY: "외전",
    SOURCE: "원작",
    SPIN_OFF: "스핀오프",
    SUMMARY: "요약판"
  };
  return labels[relation] ?? relation.replace(/_/g, " ");
}

export function relatedToSearchResult(related: RelatedMedia, provider: string): SearchResult {
  return {
    provider_key: provider,
    provider_name: providerNames[provider] ?? provider,
    provider_id: related.id,
    media_type: related.media_type as MediaType,
    title: related.title,
    subtitle: related.subtitle,
    year: related.release_year,
    poster_url: related.poster_url,
    external_url: related.external_url,
    total: null,
    raw: {},
    metadata: emptyMediaMetadata
  };
}

export function getProgressUnit(item: Pick<LibrarySummary, "media_type" | "progress_unit">) {
  const fallbackUnits: Record<string, LibraryItem["progress_unit"]> = {
    movie: "item",
    tv: "episode",
    anime: "episode",
    manga: "chapter",
    game: "hour",
    book: "page",
    comic: "issue",
    boardgame: "play"
  };
  const unit = item.progress_unit || fallbackUnits[item.media_type] || "item";
  const labels: Record<LibraryItem["progress_unit"], string> = {
    item: "회",
    episode: "에피소드",
    chapter: "챕터",
    issue: "권",
    hour: "시간",
    page: "페이지",
    play: "회"
  };
  return labels[unit];
}

export function getProgressText(item: LibrarySummary) {
  const unit = getProgressUnit(item);
  if (item.media_type === "game" && item.total === null) {
    return formatHours(item.progress);
  }
  if (item.total !== null) {
    return `${unit} ${item.progress} / ${item.total}`;
  }
  return `${unit} ${item.progress}`;
}

export function getRecordProgressText(item: LibrarySummary) {
  const unit = getProgressUnit(item);
  if (item.total !== null) {
    return `${unit} ${item.progress} / ${item.total}`;
  }
  return `${unit} ${item.progress}`;
}

export function getSeasonTrackingSummary(item: LibrarySummary) {
  const status = getStatusLabel(item.status);
  if (item.status === "planned" || item.status === "completed" || item.progress <= 0) {
    return status;
  }
  return `${status} · ${getRecordProgressText(item)}`;
}

export function getPosterSummaryText(
  item: LibrarySummary,
  trackingNumber?: number,
  { includeScore = true, includeStatus = true }: { includeScore?: boolean; includeStatus?: boolean } = {}
) {
  const parts: string[] = [];
  if (item.media_type !== "game" && item.media_type !== "boardgame" && trackingNumber && trackingNumber > 1) {
    parts.push(`${trackingNumber}회차`);
  }
  const progress = getShortProgress(item, { includeStatus });
  if (progress) parts.push(progress);
  if (item.status === "completed" && item.media_type === "game" && item.progress > 0) {
    parts.push(formatHours(item.progress));
  }
  if (includeScore && item.score !== null) parts.push(`${item.score}점`);
  return parts.join(" · ");
}

export function getRecordSectionLabel(mediaType: string) {
  if (mediaType === "book") return "독서 기록";
  if (mediaType === "game" || mediaType === "boardgame") return "플레이 기록";
  return "시청 기록";
}

export function getShortProgress(item: LibrarySummary, { includeStatus = true }: { includeStatus?: boolean } = {}) {
  const status = getStatusLabel(item.status);
  if (item.status === "planned" || item.status === "completed" || item.progress <= 0) return includeStatus ? status : "";
  const progress = getProgressText(item);
  if (item.status === "paused" || item.status === "dropped") return includeStatus ? `${status} · ${progress}` : progress;
  return progress;
}

export function getProgressPercent(item: LibrarySummary) {
  if (!item.total) {
    return item.status === "completed" ? 100 : 0;
  }
  return Math.min(Math.max((item.progress / item.total) * 100, 0), 100);
}

export function clampNumber(value: number, min: number, max?: number) {
  if (Number.isNaN(value)) {
    return min;
  }
  const upper = max ?? value;
  return Math.min(Math.max(value, min), upper);
}

export function formatHourValue(hours: number) {
  return Number.isInteger(hours) ? hours.toFixed(0) : hours.toFixed(1);
}

export function formatHours(hours: number) {
  return `${formatHourValue(hours)}시간`;
}

export function normalizeCommunityScore(score: number | null, scale?: number) {
  if (score === null) return null;
  if (scale && scale > 0) return score * 10 / scale;
  return score > 10 ? score / 10 : score;
}

export function formatAverageScore(score: number | null, scale?: number) {
  const normalized = normalizeCommunityScore(score, scale);
  return normalized === null ? "" : `${normalized.toFixed(1)} / 10`;
}

const languageNames = typeof Intl.DisplayNames === "function"
  ? new Intl.DisplayNames("ko", { type: "language", fallback: "none" })
  : undefined;

export function formatMediaLanguage(language: string, provider: string) {
  const code = language.trim().toLowerCase();
  if (provider !== "tmdb" || !/^[a-z]{2}$/.test(code)) return language;
  return languageNames?.of(code) ?? language;
}

export function getDetailRows(
  item: MediaMetadata & {
    provider: string;
    media_type: string;
    release_year: number | null;
    total: number | null;
    progress?: number;
    season_number?: number | null;
    season_title?: string;
  },
  { includeAverageScore = true }: { includeAverageScore?: boolean } = {}
): Array<[string, string]> {
  const common: Array<[string, string]> = [["카테고리", getMediaTypeLabel(item.library_category || item.media_type)]];
  for (const [label, value] of [
    ["매체", item.publication_format], ["판사항", item.edition_statement], ["권차", item.volume_label],
    ["총서", item.series_title], ["에디션", item.edition_title]
  ]) {
    if (value) common.push([label!, value]);
  }
  let rows: Array<[string, string]> = [];

  if (item.media_type === "book") {
    rows = [
      ["저자", item.creators.join(", ")],
      ["출판사", item.publishers.join(", ")],
      ["출간일", item.release_date || (item.release_year ? `${item.release_year}` : "")],
      ["페이지", item.page_count !== null ? `${item.page_count}` : item.total !== null ? `${item.total}` : ""],
      ["ISBN", item.isbn],
      ["언어", formatMediaLanguage(item.language, item.provider)],
      ["형식", [item.edition_statement, item.publication_format, "도서", "book"].includes(item.media_format) ? "" : mediaFormatLabels[item.media_format] ?? item.media_format]
    ];
  } else if (item.media_type === "manga" || item.media_type === "comic") {
    rows = [
      ["출간 시작", item.release_date || (item.release_year ? `${item.release_year}` : "")],
      ["출간 종료", item.end_date],
      ["연재 상태", item.media_status === "RELEASING" ? "연재 중" : item.media_status === "NOT_YET_RELEASED" ? "출간 예정" : mediaStatusLabels[item.media_status] ?? item.media_status],
      ["형식", mediaFormatLabels[item.media_format] ?? item.media_format],
      ["챕터", item.chapter_count !== null ? `${item.chapter_count}` : ""],
      ["권", item.volume_count !== null ? `${item.volume_count}` : ""],
      ["저자", item.creators.join(", ")],
      ["언어", formatMediaLanguage(item.language, item.provider)],
      ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
    ];
  } else if (item.media_type === "game") {
    rows = [
      ["출시일", item.release_date || (item.release_year ? `${item.release_year}` : "")],
      ["플랫폼", item.platforms.join(", ")],
      ["개발사", item.studios.join(", ")],
      ["배급사", item.publishers.join(", ")],
      ["형식", mediaFormatLabels[item.media_format] ?? item.media_format],
      ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
    ];
  } else if (item.media_type === "movie") {
    rows = [
      ["개봉일", item.release_date || (item.release_year ? `${item.release_year}` : "")],
      ["감독", item.creators.join(", ")],
      ["상태", mediaStatusLabels[item.media_status] ?? item.media_status],
      ["러닝 타임", item.duration_minutes ? `${item.duration_minutes}분` : ""],
      ["제작사", item.studios.join(", ")],
      ["언어", formatMediaLanguage(item.language, item.provider)],
      ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
    ];
  } else {
    rows = [
      ["방영 시작일", item.release_date || (item.release_year ? `${item.release_year}` : "")],
      ["방영 종료일", item.end_date],
      ["시즌", item.season_title || (item.season_year ? `${item.season_year} ${getSeasonLabel(item.season)}`.trim() : getSeasonLabel(item.season))],
      ["방영 상태", mediaStatusLabels[item.media_status] ?? item.media_status],
      ["형식", mediaFormatLabels[item.media_format] ?? item.media_format],
      ["원작", sourceLabels[item.source] ?? item.source],
      ["에피소드", item.episode_count !== null ? `${item.episode_count}` : item.media_type === "tv" || item.media_type === "anime" ? item.total !== null ? `${item.total}` : "" : ""],
      ["챕터", item.chapter_count !== null ? `${item.chapter_count}` : ""],
      ["권", item.volume_count !== null ? `${item.volume_count}` : ""],
      ["러닝 타임", item.duration_minutes ? `${item.duration_minutes}분` : ""],
      ["제작사", item.studios.join(", ")],
      ["제작자", item.creators.join(", ")],
      ["언어", formatMediaLanguage(item.language, item.provider)],
      ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
    ];
  }

  rows = [...common, ...rows];
  return rows.filter(([, value]) => value);
}

export function getSeasonLabel(season: string) {
  const labels: Record<string, string> = {
    WINTER: "겨울",
    SPRING: "봄",
    SUMMER: "여름",
    FALL: "가을"
  };
  return labels[season] ?? "";
}

export function formatDate(value: string | null, preferences: UserPreferences) {
  if (!value) {
    return "";
  }
  const date = calendarDate(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  if (preferences.date_format === "yyyy.mm.dd") {
    return `${year}.${month}.${day}`;
  }
  if (preferences.date_format === "dd/mm/yyyy") {
    return `${day}/${month}/${year}`;
  }
  if (preferences.date_format === "mm/dd/yyyy") {
    return `${month}/${day}/${year}`;
  }
  return `${year}-${month}-${day}`;
}

export function formatDateRange(
  startedOn: string | null,
  finishedOn: string | null,
  preferences: UserPreferences,
  startedUnknown = false,
  finishedUnknown = false
) {
  const started = startedUnknown ? "시작일 미상" : formatDate(startedOn, preferences);
  const finished = finishedUnknown ? "종료일 미상" : formatDate(finishedOn, preferences);
  if (started && finished) {
    return `${started} ~ ${finished}`;
  }
  if (started) {
    return `${started} ~`;
  }
  if (finished) {
    return `~ ${finished}`;
  }
  return "날짜 없음";
}

export function formatLooseDate(value: string, preferences: UserPreferences) {
  const parsed = calendarDate(value);
  return Number.isNaN(parsed.getTime()) ? value : formatDate(value, preferences);
}

export function calendarDate(value: string) {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
  }
  return new Date(value);
}

export function dateTime(value: string | null) {
  if (!value) {
    return 0;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

export function sortTrackingEntries(entries: LibraryItem[]) {
  return [...entries].sort((a, b) => {
    if (b.playthrough !== a.playthrough) {
      return b.playthrough - a.playthrough;
    }
    return dateTime(b.updated_at) - dateTime(a.updated_at)
      || dateTime(b.created_at) - dateTime(a.created_at)
      || b.id - a.id;
  });
}
