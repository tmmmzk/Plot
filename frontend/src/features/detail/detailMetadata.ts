import type { Catalog, CatalogContributors, CompanyContribution, GameDetails, Overview, PersonContribution, Publication, PublicationDate, ScreenDetails, SearchResult } from "../../types/media";
import type { LibraryClassification } from "../../types/library";
import { formatAverageScore, formatLanguage, formatPublicationDate, formatPublicationQuantity } from "../../lib/format";
import { getMediaTypeLabel, getReleaseStatusLabel, getSeasonLabel, mediaFormatLabels, sourceLabels } from "../../lib/mediaDefinitions";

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

const personRoleLabels: Record<PersonContribution["roles"][number], string> = {
  director: "감독", screenplay: "각본", writer: "글", original_creator: "원작", creator: "크리에이터", author: "저",
  artist: "그림", editor: "엮음", creative_other: "제작", translator: "번역", supervisor: "감수", other: "기타"
};
const creativeRoles = new Set<string>(["director", "screenplay", "writer", "original_creator", "creator", "author", "artist", "editor", "creative_other"]);

// Like the server, replace only the provider fields the response carries.
function mergeCollection<T extends { source: string }>(
  previous: { items: T[]; sources: Record<string, string>; availability: string },
  incoming: { items: T[]; sources: Record<string, string>; availability: string }
) {
  if (incoming.availability !== "available") return incoming.availability === "not_requested" ? previous : incoming;
  const received = new Set(Object.keys(incoming.sources));
  const kept = previous.items.filter((item) => !received.has(item.source));
  return { ...incoming, items: [...kept, ...incoming.items], sources: { ...previous.sources, ...incoming.sources } };
}

function mergeContributors(previous: CatalogContributors, incoming: CatalogContributors | undefined): CatalogContributors {
  if (!incoming) return previous;
  return {
    people: mergeCollection(previous.people, incoming.people) as CatalogContributors["people"],
    companies: mergeCollection(previous.companies, incoming.companies) as CatalogContributors["companies"]
  };
}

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

// Only fields the response confirmed replace earlier ones; null means the work has no such facts.
function mergeReceived<T extends Overview | ScreenDetails | GameDetails>(previous: T | null | undefined, incoming: T | null | undefined): T | null {
  if (incoming === undefined) return previous ?? null;
  if (!incoming || !previous) return incoming;
  const merged = { ...previous, received: [...new Set([...previous.received, ...incoming.received])] } as T;
  for (const field of incoming.received) (merged as Record<string, unknown>)[field] = (incoming as Record<string, unknown>)[field];
  return merged;
}

function runtimeRow(screen: ScreenDetails | null | undefined): [string, string] {
  const runtime = screen?.runtime;
  if (!runtime) return ["러닝 타임", ""];
  const basis = runtime.basis === "sample" ? " (일부 회차 기준)" : runtime.basis === "average" ? " (시즌 평균)" : "";
  return [runtime.scope === "episode" ? "회당 러닝 타임" : "러닝 타임", `${runtime.minutes}분${basis}`];
}

// A search result's facts updated by its catalog detail.
export function mergeCatalog(base: Catalog, detail: Catalog | undefined, provider?: string): Catalog {
  if (!detail) return base;
  const credits = detail.credits;
  return {
    publication: mergePublication(base.publication ?? null, detail.publication, provider),
    credits: {
      character_participations: credits.character_participations.availability === "not_requested" ? base.credits.character_participations : credits.character_participations,
      performances: credits.performances.availability === "not_requested" ? base.credits.performances : credits.performances
    },
    contributors: mergeContributors(base.contributors, detail.contributors),
    overview: mergeReceived(base.overview, detail.overview),
    screen: mergeReceived(base.screen, detail.screen),
    game: mergeReceived(base.game, detail.game)
  };
}

export function getCatalogDetailRows(result: SearchResult) {
  return getDetailRows({ catalog: result.catalog, library_category: result.library_category, title: result.title, provider: result.provider_key, media_type: result.media_type, release_year: result.year, total: result.total });
}

function releaseDate(date: PublicationDate | null | undefined, year: number | null) {
  return formatPublicationDate(date) || (year ? `${year}` : "");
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

export function getDetailRows(item: DetailRowsSource, { includeAverageScore = true }: { includeAverageScore?: boolean } = {}): Array<[string, string]> {
  const common: Array<[string, string]> = [["카테고리", getMediaTypeLabel(item.classification?.effective ?? (item.library_category || item.media_type))]];
  const { contributors, overview, screen, game, publication } = item.catalog;
  if (["book", "manga", "comic"].includes(item.media_type)) {
    const edition = publication?.edition;
    const rows: Array<[string, string]> = [
      ["저자", bookCreators(contributors)], ["번역", peopleWith(contributors, ["translator"])], ["감수", peopleWith(contributors, ["supervisor"])],
      ["기타 참여", otherContributors(contributors)],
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
      ["연재 상태", getReleaseStatusLabel(publication?.status, "serial")], formatRow(publication?.work_format), ratingRow(overview, includeAverageScore)
    );
    return [...common, ...rows].filter(([, value]) => value);
  }
  let rows: Array<[string, string]>;
  if (item.media_type === "game") rows = [
    ["출시일", releaseDate(game?.released_at, item.release_year)], ["플랫폼", game?.platforms.join(", ") ?? ""], ["에디션", game?.version_title ?? ""], ["개발사", companiesWith(contributors, ["developer"])],
    ["배급사", companiesWith(contributors, ["publisher"])], ["기타 참여사", companiesWith(contributors, ["other"])], formatRow(game?.game_type), ratingRow(overview, includeAverageScore)
  ];
  else if (item.media_type === "movie") rows = [
    ["개봉일", releaseDate(screen?.released_at, item.release_year)], ["감독", peopleWith(contributors, ["director"])],
    ["각본", peopleWith(contributors, ["screenplay", "writer"])], ["원작", peopleWith(contributors, ["original_creator"])], ["상태", getReleaseStatusLabel(screen?.status, "movie")],
    runtimeRow(screen), ["제작사", companiesWith(contributors, ["production"])], ["원어", formatLanguage(screen?.original_language ?? "")],
    ratingRow(overview, includeAverageScore)
  ];
  else {
    const season = screen?.broadcast_season;
    const source = overview?.source_material;
    rows = [
      ["방영 시작일", releaseDate(screen?.released_at, item.release_year)], ["방영 종료일", formatPublicationDate(screen?.ended_at)],
      ["시즌", item.season_title || (season ? `${season.year ?? ""} ${getSeasonLabel(season.quarter)}`.trim() : "")],
      ["방영 상태", getReleaseStatusLabel(screen?.status, "broadcast")], formatRow(screen?.format), ["원작", source ? sourceLabels[source] ?? source : ""],
      ["에피소드", screen?.episode_count != null ? `${screen.episode_count}` : item.media_type === "tv" || item.media_type === "anime" ? item.total !== null ? `${item.total}` : "" : ""],
      runtimeRow(screen), ["애니메이션 제작", companiesWith(contributors, ["animation_studio"])],
      ["제작사", companiesWith(contributors, ["production"])], ["방송사", companiesWith(contributors, ["network"])], ["크리에이터", peopleWith(contributors, ["creator"])],
      ["원어", formatLanguage(screen?.original_language ?? "")], ratingRow(overview, includeAverageScore)
    ];
  }
  return [...common, ...rows].filter(([, value]) => value);
}
