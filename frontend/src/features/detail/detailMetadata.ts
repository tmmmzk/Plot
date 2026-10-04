import type { CatalogContributors, CompanyContribution, GameDetails, MediaMetadata, PersonContribution, Publication, ScreenDetails, SearchResult } from "../../types/media";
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
function mergeReceived<T extends ScreenDetails | GameDetails>(previous: T | null | undefined, incoming: T | null | undefined): T | null {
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

export function mergeMediaMetadata(base?: Partial<MediaMetadata>, detail?: Partial<MediaMetadata>, provider?: string): MediaMetadata {
  const merged = { ...emptyMediaMetadata, ...(base ?? {}) }; if (!detail) return merged;
  const textKeys: Array<keyof MediaMetadata> = ["description", "backdrop_url", "media_format", "media_status", "source", "season", "release_date", "end_date", "progress_unit", "library_category", "classification_basis"];
  const listKeys: Array<keyof MediaMetadata> = ["genres"];
  textKeys.forEach((key) => { if (detail[key]) (merged[key] as MediaMetadata[typeof key]) = detail[key] as MediaMetadata[typeof key]; });
  listKeys.forEach((key) => { const value = detail[key]; if (Array.isArray(value) && value.length) (merged[key] as unknown[]) = value; });
  const numberKeys: Array<keyof MediaMetadata> = ["average_score", "season_year", "episode_count", "score_scale"];
  numberKeys.forEach((key) => { if (detail[key] !== null && detail[key] !== undefined) (merged[key] as number | null) = detail[key] as number; });
  if (detail.catalog) {
    const credits = detail.catalog.credits;
    merged.catalog = { publication: mergePublication(merged.catalog.publication ?? null, detail.catalog.publication, provider), credits: {
      character_participations: credits.character_participations.availability === "not_requested" ? merged.catalog.credits.character_participations : credits.character_participations,
      performances: credits.performances.availability === "not_requested" ? merged.catalog.credits.performances : credits.performances
    }, contributors: mergeContributors(merged.catalog.contributors, detail.catalog.contributors),
    screen: mergeReceived(merged.catalog.screen, detail.catalog.screen), game: mergeReceived(merged.catalog.game, detail.catalog.game) };
  }
  return merged;
}
export function mergeProviderRaw(searchRaw: Record<string, unknown>, detailRaw?: Record<string, unknown>) { return { ...searchRaw, ...(detailRaw ?? {}) }; }
export function getCatalogDetailRows(result: SearchResult, metadata: MediaMetadata) { return getDetailRows({ ...metadata, title: result.title, provider: result.provider_key, media_type: result.media_type, release_year: result.year, total: result.total }); }

export function getDetailRows(item: MediaMetadata & { classification?: LibraryClassification; title?: string; provider: string; media_type: string; release_year: number | null; total: number | null; progress?: number; season_number?: number | null; season_title?: string }, { includeAverageScore = true }: { includeAverageScore?: boolean } = {}): Array<[string, string]> {
  const common: Array<[string, string]> = [["카테고리", getMediaTypeLabel(item.classification?.effective ?? (item.library_category || item.media_type))]];
  const contributors = item.catalog.contributors;
  if (["book", "manga", "comic"].includes(item.media_type)) {
    const publication = item.catalog.publication; const edition = publication?.edition;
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
      ["연재 상태", item.media_status === "RELEASING" ? "연재 중" : item.media_status === "NOT_YET_RELEASED" ? "출간 예정" : mediaStatusLabels[item.media_status] ?? item.media_status],
      ["형식", mediaFormatLabels[item.media_format] ?? item.media_format],
      ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
    );
    return [...common, ...rows].filter(([, value]) => value);
  }
  const { screen, game } = item.catalog;
  let rows: Array<[string, string]>;
  if (item.media_type === "game") rows = [
    ["출시일", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["플랫폼", game?.platforms.join(", ") ?? ""], ["에디션", game?.version_title ?? ""], ["개발사", companiesWith(contributors, ["developer"])],
    ["배급사", companiesWith(contributors, ["publisher"])], ["기타 참여사", companiesWith(contributors, ["other"])], ["형식", mediaFormatLabels[item.media_format] ?? item.media_format], ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  else if (item.media_type === "movie") rows = [
    ["개봉일", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["감독", peopleWith(contributors, ["director"])],
    ["각본", peopleWith(contributors, ["screenplay", "writer"])], ["원작", peopleWith(contributors, ["original_creator"])], ["상태", mediaStatusLabels[item.media_status] ?? item.media_status],
    runtimeRow(screen), ["제작사", companiesWith(contributors, ["production"])], ["원어", formatLanguage(screen?.original_language ?? "")],
    ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  else rows = [
    ["방영 시작일", item.release_date || (item.release_year ? `${item.release_year}` : "")], ["방영 종료일", item.end_date],
    ["시즌", item.season_title || (item.season_year ? `${item.season_year} ${getSeasonLabel(item.season)}`.trim() : getSeasonLabel(item.season))],
    ["방영 상태", mediaStatusLabels[item.media_status] ?? item.media_status], ["형식", mediaFormatLabels[item.media_format] ?? item.media_format], ["원작", sourceLabels[item.source] ?? item.source],
    ["에피소드", item.episode_count !== null ? `${item.episode_count}` : item.media_type === "tv" || item.media_type === "anime" ? item.total !== null ? `${item.total}` : "" : ""],
    runtimeRow(screen), ["애니메이션 제작", companiesWith(contributors, ["animation_studio"])],
    ["제작사", companiesWith(contributors, ["production"])], ["방송사", companiesWith(contributors, ["network"])], ["크리에이터", peopleWith(contributors, ["creator"])],
    ["원어", formatLanguage(screen?.original_language ?? "")], ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score, item.score_scale) : ""]
  ];
  return [...common, ...rows].filter(([, value]) => value);
}
