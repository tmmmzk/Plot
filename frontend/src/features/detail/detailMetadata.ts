import type { MediaMetadata, SearchResult } from "../../types/media";
import { formatAverageScore } from "../../lib/format";
import { emptyMediaMetadata, getMediaTypeLabel, getSeasonLabel, mediaFormatLabels, mediaStatusLabels, sourceLabels } from "../../lib/mediaDefinitions";

export function mergeMediaMetadata(base?: Partial<MediaMetadata>, detail?: Partial<MediaMetadata>): MediaMetadata {
  const merged = { ...emptyMediaMetadata, ...(base ?? {}) }; if (!detail) return merged;
  const textKeys: Array<keyof MediaMetadata> = ["description", "backdrop_url", "media_format", "media_status", "source", "season", "release_date", "end_date", "language", "isbn", "progress_unit", "library_category", "classification_basis", "publication_format", "edition_statement", "volume_label", "series_title", "edition_title", "availability_status"];
  const listKeys: Array<keyof MediaMetadata> = ["genres", "studios", "characters", "creators", "publishers", "platforms"];
  textKeys.forEach((key) => { if (detail[key]) (merged[key] as MediaMetadata[typeof key]) = detail[key] as MediaMetadata[typeof key]; });
  listKeys.forEach((key) => { const value = detail[key]; if (Array.isArray(value) && value.length) (merged[key] as unknown[]) = value; });
  const numberKeys: Array<keyof MediaMetadata> = ["average_score", "duration_minutes", "season_year", "episode_count", "chapter_count", "volume_count", "page_count", "time_to_beat_hastily_hours", "time_to_beat_normally_hours", "time_to_beat_completely_hours", "time_to_beat_count", "score_scale"];
  numberKeys.forEach((key) => { if (detail[key] !== null && detail[key] !== undefined) (merged[key] as number | null) = detail[key] as number; });
  return merged;
}
export function mergeProviderRaw(searchRaw: Record<string, unknown>, detailRaw?: Record<string, unknown>) { return { ...searchRaw, ...(detailRaw ?? {}) }; }
export function getCatalogDetailRows(result: SearchResult, metadata: MediaMetadata) { return getDetailRows({ ...metadata, provider: result.provider_key, media_type: result.media_type, release_year: result.year, total: result.total }); }

const languageNames = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames("ko", { type: "language", fallback: "none" }) : undefined;
export function formatMediaLanguage(language: string, provider: string) { const code = language.trim().toLowerCase(); return provider === "tmdb" && /^[a-z]{2}$/.test(code) ? languageNames?.of(code) ?? language : language; }
export function getDetailRows(item: MediaMetadata & { provider: string; media_type: string; release_year: number | null; total: number | null; progress?: number; season_number?: number | null; season_title?: string }, { includeAverageScore = true }: { includeAverageScore?: boolean } = {}): Array<[string, string]> {
  const common: Array<[string, string]> = [["카테고리", getMediaTypeLabel(item.library_category || item.media_type)]];
  for (const [label, value] of [["매체", item.publication_format], ["판사항", item.edition_statement], ["권차", item.volume_label], ["총서", item.series_title], ["에디션", item.edition_title]]) if (value) common.push([label!, value]);
  let rows: Array<[string, string]>;
  if (item.media_type === "book") rows = [
    ["저자", item.creators.join(", ")], ["출판사", item.publishers.join(", ")], ["출간일", item.release_date || (item.release_year ? `${item.release_year}` : "")],
    ["페이지", item.page_count !== null ? `${item.page_count}` : item.total !== null ? `${item.total}` : ""], ["ISBN", item.isbn], ["언어", formatMediaLanguage(item.language, item.provider)],
    ["형식", [item.edition_statement, item.publication_format, "도서", "book"].includes(item.media_format) ? "" : mediaFormatLabels[item.media_format] ?? item.media_format]
  ];
  else if (item.media_type === "manga" || item.media_type === "comic") rows = [
    ["출간 시작", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["출간 종료", item.end_date],
    ["연재 상태", item.media_status === "RELEASING" ? "연재 중" : item.media_status === "NOT_YET_RELEASED" ? "출간 예정" : mediaStatusLabels[item.media_status] ?? item.media_status],
    ["형식", mediaFormatLabels[item.media_format] ?? item.media_format], ["챕터", item.chapter_count !== null ? `${item.chapter_count}` : ""],
    ["권", item.volume_count !== null ? `${item.volume_count}` : ""], ["저자", item.creators.join(", ")], ["언어", formatMediaLanguage(item.language, item.provider)],
    ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  else if (item.media_type === "game") rows = [
    ["출시일", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["플랫폼", item.platforms.join(", ")], ["개발사", item.studios.join(", ")],
    ["배급사", item.publishers.join(", ")], ["형식", mediaFormatLabels[item.media_format] ?? item.media_format], ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  else if (item.media_type === "movie") rows = [
    ["개봉일", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["감독", item.creators.join(", ")], ["상태", mediaStatusLabels[item.media_status] ?? item.media_status],
    ["러닝 타임", item.duration_minutes ? `${item.duration_minutes}분` : ""], ["제작사", item.studios.join(", ")], ["언어", formatMediaLanguage(item.language, item.provider)],
    ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  else rows = [
    ["방영 시작일", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["방영 종료일", item.end_date],
    ["시즌", item.season_title || (item.season_year ? `${item.season_year} ${getSeasonLabel(item.season)}`.trim() : getSeasonLabel(item.season))],
    ["방영 상태", mediaStatusLabels[item.media_status] ?? item.media_status], ["형식", mediaFormatLabels[item.media_format] ?? item.media_format], ["원작", sourceLabels[item.source] ?? item.source],
    ["에피소드", item.episode_count !== null ? `${item.episode_count}` : item.media_type === "tv" || item.media_type === "anime" ? item.total !== null ? `${item.total}` : "" : ""],
    ["챕터", item.chapter_count !== null ? `${item.chapter_count}` : ""], ["권", item.volume_count !== null ? `${item.volume_count}` : ""],
    ["러닝 타임", item.duration_minutes ? `${item.duration_minutes}분` : ""], ["제작사", item.studios.join(", ")], ["제작자", item.creators.join(", ")],
    ["언어", formatMediaLanguage(item.language, item.provider)], ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  return [...common, ...rows].filter(([, value]) => value);
}
