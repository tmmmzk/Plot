import type { Catalog, CatalogContributors, CompanyContribution, Overview, PersonContribution, PartialDate, ScreenDetails, SearchResult } from "../../types/media";
import type { LibraryClassification } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { formatAverageScore, formatLanguage, formatPartialDate, formatPublicationQuantity } from "../../lib/format";
import { getMediaTypeLabel, getReleaseStatusLabel, getSeasonLabel, mediaFormatLabels, sourceLabels } from "../../lib/mediaDefinitions";

// People who made the work, as the library's creator filter counts them; translators and the like are not.
const creativeRoles = new Set<string>(["director", "screenplay", "writer", "original_creator", "creator", "author", "artist", "editor", "creative_other"]);

const personRoleLabels: Record<PersonContribution["roles"][number], string> = {
  director: "감독", screenplay: "각본", writer: "글", original_creator: "원작", creator: "기획", author: "저",
  artist: "그림", editor: "엮음", creative_other: "제작", translator: "번역", supervisor: "감수", other: "기타"
};

function peopleWith(contributors: CatalogContributors, roles: string[]) {
  return contributors.people.items.filter((item) => item.roles.some((role) => roles.includes(role))).map((item) => item.person.name).join(", ");
}

function companiesWith(contributors: CatalogContributors, roles: CompanyContribution["roles"][number][]) {
  return contributors.companies.items.filter((item) => item.roles.some((role) => roles.includes(role))).map((item) => item.name).join(", ");
}

// "후지모토 타츠키 (글·그림)"; a plain author or a name without a role needs no label.
function bookCreators(contributors: CatalogContributors) {
  return contributors.people.items
    .filter((item) => !item.roles.length || item.roles.some((role) => creativeRoles.has(role)))
    .map((item) => {
      const roles = item.roles.filter((role) => creativeRoles.has(role));
      return roles.length && roles.join() !== "author" ? `${item.person.name} (${roles.map((role) => personRoleLabels[role]).join("·")})` : item.person.name;
    })
    .join(", ");
}

// People already listed as creators are not repeated here.
function otherContributors(contributors: CatalogContributors) {
  return contributors.people.items
    .filter((item) => item.roles.includes("other") && !item.roles.some((role) => creativeRoles.has(role)))
    .map((item) => item.source_roles.length ? `${item.person.name} (${item.source_roles.join("·")})` : item.person.name)
    .join(", ");
}

// One episode's runtime says little about the others, so it is kept for the stats but not shown.
function runtimeRow(screen: ScreenDetails | null | undefined): [string, string] {
  const runtime = screen?.runtime;
  if (!runtime || runtime.basis === "sample") return ["러닝타임", ""];
  return ["러닝타임", `${runtime.scope === "episode" ? "회당 " : ""}${runtime.minutes}분`];
}

export function getCatalogDetailRows(result: SearchResult & { catalog: Catalog; season_title?: string }, preferences: UserPreferences) {
  return getDetailRows({ catalog: result.catalog, library_category: result.classification?.automatic, title: result.title, season_title: result.season_title, provider: result.source.provider, media_type: result.media_type, release_year: result.release_year, total: result.total }, preferences, { includeAverageScore: false });
}

function releaseDate(date: PartialDate | null | undefined, year: number | null, preferences: UserPreferences) {
  return formatPartialDate(date, preferences) || (year ? `${year}` : "");
}

function ratingRow(overview: Overview | null | undefined, include: boolean): [string, string] {
  const rating = include ? overview?.rating : null;
  return ["평균 점수", rating ? formatAverageScore(rating.value, rating.scale) : ""];
}

function formatRow(value: string | null | undefined): [string, string] {
  return ["형식", value ? mediaFormatLabels[value] ?? value : ""];
}

export type DetailRowsSource = {
  catalog: Catalog; provider: string; media_type: string; release_year: number | null; total: number | null;
  classification?: LibraryClassification; library_category?: string; title?: string; season_title?: string;
};

export function getDetailRows(item: DetailRowsSource, preferences: UserPreferences, { includeAverageScore = true }: { includeAverageScore?: boolean } = {}): Array<[string, string]> {
  const common: Array<[string, string]> = [["카테고리", getMediaTypeLabel(item.classification?.effective ?? (item.library_category || item.media_type))]];
  const { contributors, overview, screen, game, publication } = item.catalog;
  if (["book", "manga"].includes(item.media_type)) {
    const edition = publication?.edition;
    const rows: Array<[string, string]> = [
      ["저자", bookCreators(contributors)], ["번역", peopleWith(contributors, ["translator"])], ["감수", peopleWith(contributors, ["supervisor"])],
      ["기타 참여", otherContributors(contributors)],
      [item.media_type === "book" ? "최초 출간" : "출간 시작", formatPartialDate(publication?.first_published_at, preferences)],
      ["출간 종료", formatPartialDate(publication?.last_published_at, preferences)],
      [edition?.published_at?.basis === "scheduled" ? "출간 예정" : item.provider === "open-library" ? "판본 출간일" : "출간일", formatPartialDate(edition?.published_at, preferences)],
      ["출간 연도", !publication?.first_published_at && !edition?.published_at && item.release_year != null ? String(item.release_year) : ""],
      ["판본 제목", edition?.title && edition.title !== item.title ? edition.title : ""], ["판본 부제", edition?.subtitle ?? ""],
      ["출판사", edition?.publishers?.join(", ") ?? ""], ["언어", edition?.languages?.map(formatLanguage).join(", ") ?? ""],
      ["ISBN", edition?.isbns?.join(", ") ?? ""], ["페이지", formatPublicationQuantity(edition?.pages ?? publication?.estimated_pages)],
      ["챕터", formatPublicationQuantity(publication?.chapters)], ["권수", formatPublicationQuantity(publication?.volumes)],
      ["매체", edition?.format ?? ""], ["제본", edition?.binding ?? ""], ["물리 사양", edition?.physical_description ?? ""],
      ["판사항", edition?.statement ?? ""], ["권차", edition?.volume_label ?? ""], ["총서", edition?.series_title ?? ""],
      ["판매 상태", edition?.availability ?? ""], ["주제어", publication?.subjects?.join(", ") ?? ""]
    ];
    if (item.media_type === "manga") rows.push(
      ["연재 상태", getReleaseStatusLabel(publication?.status, "serial")], formatRow(publication?.work_format), ratingRow(overview, includeAverageScore)
    );
    return [...common, ...rows].filter(([, value]) => value);
  }
  let rows: Array<[string, string]>;
  if (item.media_type === "game") rows = [
    ["출시일", releaseDate(game?.released_at, item.release_year, preferences)], ["출시 상태", getReleaseStatusLabel(game?.status, "game")], ["플랫폼", game?.platforms.join(", ") ?? ""], ["에디션", game?.version_title ?? ""], ["개발사", companiesWith(contributors, ["developer"])],
    ["배급사", companiesWith(contributors, ["publisher"])], ["기타 참여사", companiesWith(contributors, ["other"])], formatRow(game?.game_type), ratingRow(overview, includeAverageScore)
  ];
  else if (item.media_type === "movie") rows = [
    ["개봉일", releaseDate(screen?.released_at, item.release_year, preferences)], ["감독", peopleWith(contributors, ["director"])],
    ["각본", peopleWith(contributors, ["screenplay", "writer"])], ["원작", peopleWith(contributors, ["original_creator"])], ["상태", getReleaseStatusLabel(screen?.status, "movie")],
    runtimeRow(screen), ["제작사", companiesWith(contributors, ["production"])], ["언어", formatLanguage(screen?.original_language ?? "")],
    ratingRow(overview, includeAverageScore)
  ];
  else {
    const season = screen?.broadcast_season;
    const source = overview?.source_material;
    rows = [
      ["방영 시작일", releaseDate(screen?.released_at, item.release_year, preferences)], ["방영 종료일", formatPartialDate(screen?.ended_at, preferences)],
      [item.season_title ? "시즌 이름" : "시즌", item.season_title || (season ? `${season.year ?? ""} ${getSeasonLabel(season.quarter)}`.trim() : "")],
      ["방영 상태", getReleaseStatusLabel(screen?.status, "broadcast")], formatRow(screen?.format), ["원작", source ? sourceLabels[source] ?? source : ""],
      ["에피소드", screen?.episode_count != null ? `${screen.episode_count}` : item.media_type === "tv" || item.media_type === "anime" ? item.total !== null ? `${item.total}` : "" : ""],
      runtimeRow(screen), ["스튜디오", companiesWith(contributors, ["animation_studio"])],
      ["제작사", companiesWith(contributors, ["production"])], ["방송사", companiesWith(contributors, ["network"])], ["기획", peopleWith(contributors, ["creator"])],
      ["언어", formatLanguage(screen?.original_language ?? "")], ratingRow(overview, includeAverageScore)
    ];
  }
  return [...common, ...rows].filter(([, value]) => value);
}
