import type { MediaMetadata, Publication, SearchResult } from "../../types/media";
import type { LibraryClassification } from "../../types/library";
import { formatAverageScore, formatLanguage, formatPublicationDate, formatPublicationQuantity } from "../../lib/format";
import { emptyMediaMetadata, getMediaTypeLabel, getSeasonLabel, mediaFormatLabels, mediaStatusLabels, sourceLabels } from "../../lib/mediaDefinitions";

function mergePublication(previous: Publication | null, incoming: Publication | null | undefined, provider?: string): Publication | null {
  if (incoming == null) return previous;
  const selected = previous?.edition;
  let edition = incoming.edition;
  // Work responses must not replace a selected edition or borrow facts from another edition.
  if (selected?.id && (provider === "open-library" || edition?.id) && edition?.id !== selected.id) {
    edition = selected;
  } else if (edition) {
    edition = { ...selected, ...edition };
  }
  return { ...previous, ...incoming, ...(edition === undefined ? {} : { edition }) };
}

export function mergeMediaMetadata(base?: Partial<MediaMetadata>, detail?: Partial<MediaMetadata>, provider?: string): MediaMetadata {
  const merged = { ...emptyMediaMetadata, ...(base ?? {}) }; if (!detail) return merged;
  const textKeys: Array<keyof MediaMetadata> = ["description", "backdrop_url", "media_format", "media_status", "source", "season", "release_date", "end_date", "language", "progress_unit", "library_category", "classification_basis", "edition_title"];
  const listKeys: Array<keyof MediaMetadata> = ["genres", "studios", "creators", "publishers", "platforms"];
  textKeys.forEach((key) => { if (detail[key]) (merged[key] as MediaMetadata[typeof key]) = detail[key] as MediaMetadata[typeof key]; });
  listKeys.forEach((key) => { const value = detail[key]; if (Array.isArray(value) && value.length) (merged[key] as unknown[]) = value; });
  const numberKeys: Array<keyof MediaMetadata> = ["average_score", "duration_minutes", "season_year", "episode_count", "time_to_beat_hastily_hours", "time_to_beat_normally_hours", "time_to_beat_completely_hours", "time_to_beat_count", "score_scale"];
  numberKeys.forEach((key) => { if (detail[key] !== null && detail[key] !== undefined) (merged[key] as number | null) = detail[key] as number; });
  if (detail.catalog) {
    const credits = detail.catalog.credits;
    merged.catalog = { publication: mergePublication(merged.catalog.publication ?? null, detail.catalog.publication, provider), credits: {
      character_participations: credits.character_participations.availability === "not_requested" ? merged.catalog.credits.character_participations : credits.character_participations,
      performances: credits.performances.availability === "not_requested" ? merged.catalog.credits.performances : credits.performances
    } };
  }
  return merged;
}
export function mergeProviderRaw(searchRaw: Record<string, unknown>, detailRaw?: Record<string, unknown>) { return { ...searchRaw, ...(detailRaw ?? {}) }; }
export function getCatalogDetailRows(result: SearchResult, metadata: MediaMetadata) { return getDetailRows({ ...metadata, title: result.title, provider: result.provider_key, media_type: result.media_type, release_year: result.year, total: result.total }); }

export function getDetailRows(item: MediaMetadata & { classification?: LibraryClassification; title?: string; provider: string; media_type: string; release_year: number | null; total: number | null; progress?: number; season_number?: number | null; season_title?: string }, { includeAverageScore = true }: { includeAverageScore?: boolean } = {}): Array<[string, string]> {
  const common: Array<[string, string]> = [["카테고리", getMediaTypeLabel(item.classification?.effective ?? (item.library_category || item.media_type))]];
  if (["book", "manga", "comic"].includes(item.media_type)) {
    const publication = item.catalog.publication; const edition = publication?.edition;
    const rows: Array<[string, string]> = [
      ["저자", item.creators.join(", ")],
      [item.media_type === "book" ? "최초 출간" : "출간 시작", formatPublicationDate(publication?.first_published_at)],
      ["출간 종료", formatPublicationDate(publication?.last_published_at)],
      [edition?.published_at?.basis === "scheduled" ? "출간 예정" : item.provider === "open-library" ? "판본 출간일" : "출간일", formatPublicationDate(edition?.published_at)],
      ["출간 연도", !publication?.first_published_at && !edition?.published_at && item.release_year != null ? String(item.release_year) : ""],
      ["판본 제목", edition?.title && edition.title !== item.title ? edition.title : ""], ["판본 부제", edition?.subtitle ?? ""],
      ["출판사", edition?.publishers?.join(", ") ?? ""], ["언어", edition?.languages?.map(formatLanguage).join(", ") ?? ""],
      ["ISBN", edition?.isbns?.join(", ") ?? ""], ["페이지", formatPublicationQuantity(edition?.pages ?? publication?.estimated_pages)],
      ["챕터", formatPublicationQuantity(publication?.chapters)], ["권수", formatPublicationQuantity(publication?.volumes)],
      ["매체", edition?.format ?? ""], ["제본", edition?.binding ?? ""], ["물리 사양", edition?.physical_description ?? ""],
      ["판사항", edition?.statement ?? ""], ["권차", edition?.volume_label ?? ""], ["총서", edition?.series_title ?? ""],
      ["판매 상태", edition?.availability ?? ""], ["주제어", publication?.subjects?.join(", ") ?? ""]
    ];
    if (item.media_type === "manga" || item.media_type === "comic") rows.push(
      ["연재 상태", item.media_status === "RELEASING" ? "연재 중" : item.media_status === "NOT_YET_RELEASED" ? "출간 예정" : mediaStatusLabels[item.media_status] ?? item.media_status],
      ["형식", mediaFormatLabels[item.media_format] ?? item.media_format],
      ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
    );
    return [...common, ...rows].filter(([, value]) => value);
  }
  if (item.edition_title) common.push(["에디션", item.edition_title]);
  let rows: Array<[string, string]>;
  if (item.media_type === "game") rows = [
    ["출시일", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["플랫폼", item.platforms.join(", ")], ["개발사", item.studios.join(", ")],
    ["배급사", item.publishers.join(", ")], ["형식", mediaFormatLabels[item.media_format] ?? item.media_format], ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  else if (item.media_type === "movie") rows = [
    ["개봉일", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["감독", item.creators.join(", ")], ["상태", mediaStatusLabels[item.media_status] ?? item.media_status],
    ["러닝 타임", item.duration_minutes ? `${item.duration_minutes}분` : ""], ["제작사", item.studios.join(", ")], ["언어", formatLanguage(item.language)],
    ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  else rows = [
    ["방영 시작일", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["방영 종료일", item.end_date],
    ["시즌", item.season_title || (item.season_year ? `${item.season_year} ${getSeasonLabel(item.season)}`.trim() : getSeasonLabel(item.season))],
    ["방영 상태", mediaStatusLabels[item.media_status] ?? item.media_status], ["형식", mediaFormatLabels[item.media_format] ?? item.media_format], ["원작", sourceLabels[item.source] ?? item.source],
    ["에피소드", item.episode_count !== null ? `${item.episode_count}` : item.media_type === "tv" || item.media_type === "anime" ? item.total !== null ? `${item.total}` : "" : ""],
    ["러닝 타임", item.duration_minutes ? `${item.duration_minutes}분` : ""], ["제작사", item.studios.join(", ")], ["제작자", item.creators.join(", ")],
    ["언어", formatLanguage(item.language)], ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  return [...common, ...rows].filter(([, value]) => value);
}
