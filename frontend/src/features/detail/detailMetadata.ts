import { type Translate } from "../../i18n";
import type { Catalog, CatalogContributors, CompanyContribution, Overview, PersonContribution, PartialDate, ScreenDetails, SearchResult, StoredMediaType } from "../../types/media";
import type { LibraryClassification } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { formatAverageScore, formatLanguage, formatPartialDate, formatPublicationQuantity } from "../../lib/format";
import { catalogCategory, getCategoryLabel, getReleaseStatusLabel, getSeasonLabel, mediaFormatLabels, sourceLabels } from "../../lib/mediaDefinitions";

// People who made the work, as the library's creator filter counts them; translators and the like are not.
const creativeRoles = new Set<string>(["director", "screenplay", "writer", "original_creator", "creator", "author", "artist", "editor", "creative_other"]);

const personRoleLabels = (t: Translate): Record<PersonContribution["roles"][number], string> => ({
  director: t("detail.metadata.director"), screenplay: t("detail.metadata.screenplay"), writer: t("detail.metadata.writer"), original_creator: t("detail.metadata.original"), creator: t("detail.metadata.creator"), author: t("detail.metadata.authorRole"),
  artist: t("detail.metadata.artist"), editor: t("detail.metadata.editor"), creative_other: t("detail.metadata.production"), translator: t("detail.metadata.translator"), supervisor: t("detail.metadata.supervisor"), other: t("detail.metadata.other")
});

function peopleWith(contributors: CatalogContributors, roles: string[]) {
  return contributors.people.items.filter((item) => item.roles.some((role) => roles.includes(role))).map((item) => item.person.name).join(", ");
}

function companiesWith(contributors: CatalogContributors, roles: CompanyContribution["roles"][number][]) {
  return contributors.companies.items.filter((item) => item.roles.some((role) => roles.includes(role))).map((item) => item.name).join(", ");
}

// "후지모토 타츠키 (글·그림)"; a plain author or a name without a role needs no label.
function bookCreators(t: Translate, contributors: CatalogContributors) {
  return contributors.people.items
    .filter((item) => !item.roles.length || item.roles.some((role) => creativeRoles.has(role)))
    .map((item) => {
      const roles = item.roles.filter((role) => creativeRoles.has(role));
      return roles.length && roles.join() !== "author" ? `${item.person.name} (${roles.map((role) => personRoleLabels(t)[role]).join(t("common.format.wordSeparator"))})` : item.person.name;
    })
    .join(", ");
}

// People already listed as creators are not repeated here.
function otherContributors(t: Translate, contributors: CatalogContributors) {
  return contributors.people.items
    .filter((item) => item.roles.includes("other") && !item.roles.some((role) => creativeRoles.has(role)))
    .map((item) => item.source_roles.length ? `${item.person.name} (${item.source_roles.join(t("common.format.wordSeparator"))})` : item.person.name)
    .join(", ");
}

// One episode's runtime says little about the others, so it is kept for the stats but not shown.
function runtimeRow(t: Translate, screen: ScreenDetails | null | undefined): [string, string] {
  const runtime = screen?.runtime;
  if (!runtime || runtime.basis === "sample") return [t("detail.metadata.runtime"), ""];
  return [t("detail.metadata.runtime"), runtime.scope === "episode" ? t("detail.metadata.episodeRuntime", { minutes: runtime.minutes }) : t("detail.metadata.runtimeValue", { minutes: runtime.minutes })];
}

// An edition's medium: Plot's own keys in the screen's language, a provider's own word as it wrote it.
function editionMedium(t: Translate, format: string | null | undefined) {
  if (format === "ebook" || format === "print") return t(`detail.metadata.mediums.${format}`);
  return format ?? "";
}

export function getCatalogDetailRows(t: Translate, result: SearchResult & { catalog: Catalog }, preferences: UserPreferences) {
  return getDetailRows(t, { catalog: result.catalog, classification: { effective: catalogCategory(result) }, title: result.title, provider: result.source.provider, media_type: result.media_type, release_year: result.release_year, total: result.total }, preferences, { includeAverageScore: false });
}

function releaseDate(date: PartialDate | null | undefined, year: number | null, preferences: UserPreferences) {
  return formatPartialDate(date, preferences) || (year ? `${year}` : "");
}

function ratingRow(t: Translate, overview: Overview | null | undefined, include: boolean): [string, string] {
  const rating = include ? overview?.rating : null;
  return [t("detail.metadata.averageScore"), rating ? formatAverageScore(rating.value, rating.scale) : ""];
}

function formatRow(t: Translate, value: string | null | undefined): [string, string] {
  return [t("detail.metadata.format"), value ? mediaFormatLabels(t)[value] ?? value : ""];
}

export type DetailRowsSource = {
  catalog: Catalog; provider: string; media_type: StoredMediaType; release_year: number | null; total: number | null;
  classification: Pick<LibraryClassification, "effective">; title?: string;
};

export function getDetailRows(t: Translate, item: DetailRowsSource, preferences: UserPreferences, { includeAverageScore = true }: { includeAverageScore?: boolean } = {}): Array<[string, string]> {
  const common: Array<[string, string]> = [[t("detail.metadata.category"), getCategoryLabel(t, item.classification.effective)]];
  const { contributors, overview, screen, game, publication } = item.catalog;
  if (["book", "manga"].includes(item.media_type)) {
    const edition = publication?.edition;
    const rows: Array<[string, string]> = [
      [t("detail.metadata.author"), bookCreators(t, contributors)], [t("detail.metadata.translator"), peopleWith(contributors, ["translator"])], [t("detail.metadata.supervisor"), peopleWith(contributors, ["supervisor"])],
      [t("detail.metadata.otherContributors"), otherContributors(t, contributors)],
      [item.media_type === "book" ? t("detail.metadata.firstPublished") : t("detail.metadata.publicationStart"), formatPartialDate(publication?.first_published_at, preferences)],
      [t("detail.metadata.publicationEnd"), formatPartialDate(publication?.last_published_at, preferences)],
      [edition?.published_at?.basis === "scheduled" ? t("detail.metadata.publicationScheduled") : item.provider === "open-library" ? t("detail.metadata.editionPublished") : t("detail.metadata.published"), formatPartialDate(edition?.published_at, preferences)],
      [t("detail.metadata.publicationYear"), !publication?.first_published_at && !edition?.published_at && item.release_year != null ? String(item.release_year) : ""],
      [t("detail.metadata.editionTitle"), edition?.title && edition.title !== item.title ? edition.title : ""], [t("detail.metadata.editionSubtitle"), edition?.subtitle ?? ""],
      [t("detail.metadata.publisher"), edition?.publishers?.join(", ") ?? ""], [t("detail.metadata.language"), edition?.languages?.map(formatLanguage).join(", ") ?? ""],
      ["ISBN", edition?.isbns?.join(", ") ?? ""], [t("detail.metadata.pages"), formatPublicationQuantity(edition?.pages ?? publication?.estimated_pages)],
      [t("detail.metadata.chapters"), formatPublicationQuantity(publication?.chapters)], [t("detail.metadata.volumes"), formatPublicationQuantity(publication?.volumes)],
      [t("detail.metadata.medium"), editionMedium(t, edition?.format)], [t("detail.metadata.binding"), edition?.binding ?? ""], [t("detail.metadata.physicalDescription"), edition?.physical_description ?? ""],
      [t("detail.metadata.statement"), edition?.statement ?? ""], [t("detail.metadata.volumeLabel"), edition?.volume_label ?? ""], [t("detail.metadata.series"), edition?.series_title ?? ""],
      [t("detail.metadata.availability"), edition?.availability ?? ""], [t("detail.metadata.subjects"), publication?.subjects?.join(", ") ?? ""]
    ];
    if (item.media_type === "manga") rows.push(
      [t("detail.metadata.serialStatus"), getReleaseStatusLabel(t, publication?.status, "serial")], formatRow(t, publication?.work_format), ratingRow(t, overview, includeAverageScore)
    );
    return [...common, ...rows].filter(([, value]) => value);
  }
  let rows: Array<[string, string]>;
  if (item.media_type === "game") rows = [
    [t("detail.metadata.released"), releaseDate(game?.released_at, item.release_year, preferences)], [t("detail.metadata.releaseStatus"), getReleaseStatusLabel(t, game?.status, "game")], [t("detail.metadata.platforms"), game?.platforms.join(", ") ?? ""], [t("detail.metadata.edition"), game?.version_title ?? ""], [t("detail.metadata.developer"), companiesWith(contributors, ["developer"])],
    [t("detail.metadata.distributor"), companiesWith(contributors, ["publisher"])], [t("detail.metadata.otherCompanies"), companiesWith(contributors, ["other"])], formatRow(t, game?.game_type), ratingRow(t, overview, includeAverageScore)
  ];
  else if (item.media_type === "movie") rows = [
    [t("detail.metadata.premiere"), releaseDate(screen?.released_at, item.release_year, preferences)], [t("detail.metadata.director"), peopleWith(contributors, ["director"])],
    [t("detail.metadata.screenplay"), peopleWith(contributors, ["screenplay", "writer"])], [t("detail.metadata.original"), peopleWith(contributors, ["original_creator"])], [t("detail.metadata.status"), getReleaseStatusLabel(t, screen?.status, "movie")],
    runtimeRow(t, screen), [t("detail.metadata.productionCompanies"), companiesWith(contributors, ["production"])], [t("detail.metadata.language"), formatLanguage(screen?.original_language ?? "")],
    ratingRow(t, overview, includeAverageScore)
  ];
  else {
    const season = screen?.broadcast_season;
    const source = overview?.source_material;
    rows = [
      [t("detail.metadata.broadcastStart"), releaseDate(screen?.released_at, item.release_year, preferences)], [t("detail.metadata.broadcastEnd"), formatPartialDate(screen?.ended_at, preferences)],
      [t("media.formats.season"), season ? `${season.year ?? ""} ${getSeasonLabel(t, season.quarter)}`.trim() : ""],
      [t("detail.metadata.broadcastStatus"), getReleaseStatusLabel(t, screen?.status, "broadcast")], formatRow(t, screen?.format), [t("detail.metadata.original"), source ? sourceLabels(t)[source] ?? source : ""],
      [t("media.formats.episode"), screen?.episode_count != null ? `${screen.episode_count}` : item.media_type === "tv" || item.media_type === "anime" ? item.total !== null ? `${item.total}` : "" : ""],
      runtimeRow(t, screen), [t("detail.metadata.studios"), companiesWith(contributors, ["animation_studio"])],
      [t("detail.metadata.productionCompanies"), companiesWith(contributors, ["production"])], [t("detail.metadata.networks"), companiesWith(contributors, ["network"])], [t("detail.metadata.creator"), peopleWith(contributors, ["creator"])],
      [t("detail.metadata.language"), formatLanguage(screen?.original_language ?? "")], ratingRow(t, overview, includeAverageScore)
    ];
  }
  return [...common, ...rows].filter(([, value]) => value);
}
