import { type Translate } from "../../i18n";
import type { CatalogCredits, CharacterCredit, CreditEntity, PartialDate, PerformanceCredit, PerformerCredit, StoredMediaType } from "../../types/media";

export type CreditCard = {
  kind: "character" | "person";
  entity: CreditEntity;
  participation?: CharacterCredit;
  performances: PerformanceCredit[];
};

function characterCard(item: CharacterCredit): CreditCard {
  return { kind: "character", entity: item.character, participation: item, performances: item.performances };
}

function personCards(items: PerformerCredit[], showVoiceActorInfo: boolean): CreditCard[] {
  return items.flatMap((item): CreditCard[] => {
    // Voice actors without a matched character are still voice credits, so the hide setting applies.
    const performances = showVoiceActorInfo ? item.performances : item.performances.filter((credit) => credit.performance_type !== "voice");
    return performances.length ? [{ kind: "person", entity: item.performer, performances }] : [];
  });
}

// The server ties voices to their characters and a person's roles together; a card shows one of each.
export function creditCards(credits: CatalogCredits, showVoiceActorInfo = true): CreditCard[] {
  return [...credits.characters.items.map(characterCard), ...personCards(credits.performers.items, showVoiceActorInfo)];
}

// The cards of a whole list read page by page. A list that changed between pages could repeat someone,
// so a card is shown once per ID; one without an ID is always kept, since two can share a name.
export function creditPageCards(kind: CreditCard["kind"], pages: { items: Array<CharacterCredit | PerformerCredit> }[], showVoiceActorInfo = true): CreditCard[] {
  const seen = new Set<string>();
  const cards: CreditCard[] = [];
  for (const page of pages) {
    const pageCards = kind === "character"
      ? (page.items as CharacterCredit[]).map(characterCard)
      : personCards(page.items as PerformerCredit[], showVoiceActorInfo);
    for (const card of pageCards) {
      const ref = card.entity.ref;
      const key = ref && `${ref.provider}:${ref.entity_type}:${ref.provider_id}`;
      if (key) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      cards.push(card);
    }
  }
  return cards;
}

// The rail shows the first few; the whole list is worth opening when there are more, or may be more to read.
export function hasMoreCredits(collection: { items: unknown[]; total: number; coverage: string }) {
  return collection.total > collection.items.length || collection.coverage !== "complete";
}

const roleLabels = (t: Translate): Record<string, string> => ({ MAIN: t("detail.credits.main"), SUPPORTING: t("detail.credits.supporting"), BACKGROUND: t("detail.credits.background"), unknown: "" });
const departmentLabels = (t: Translate): Record<string, string> => ({
  Acting: t("detail.departments.acting"), Art: t("detail.departments.art"), Camera: t("detail.departments.camera"), "Costume & Make-Up": t("detail.departments.costume"), Crew: t("detail.departments.crew"),
  Directing: t("detail.departments.directing"), Editing: t("detail.departments.editing"), Lighting: t("detail.departments.lighting"), Production: t("detail.departments.production"), Sound: t("detail.departments.sound"), "Visual Effects": t("detail.departments.visualEffects"), Writing: t("detail.departments.writing")
});
export function characterRoleLabel(t: Translate, role: string) { return roleLabels(t)[role] ?? role; }
export function tmdbDepartmentLabel(t: Translate, department: string) { return departmentLabels(t)[department] ?? department; }
export function hasCredits(credits: CatalogCredits) { return credits.characters.total + credits.performers.total > 0; }
// How many the work has, when the server holds the whole list. Short of complete coverage (partial, or
// unknown for credits stored before coverage was recorded) the provider may have more, so no count is shown.
export function creditCountLabel(t: Translate, collection: { total: number; coverage: string }) {
  return collection.coverage === "complete" ? t("detail.credits.count", { count: collection.total }) : null;
}
// The credits a work's provider gives, known before its details arrive.
export function expectedCreditKind({ media_type, source }: { media_type: StoredMediaType; source: { provider: string } }): CreditCard["kind"] | null {
  if (source.provider === "anilist" && (media_type === "anime" || media_type === "manga")) return "character";
  return source.provider === "tmdb" && (media_type === "movie" || media_type === "tv") ? "person" : null;
}
export function characterSectionLabels(t: Translate, kind: CreditCard["kind"]) {
  return kind === "character"
    ? { heading: t("detail.credits.characters"), itemLabel: t("detail.credits.characters"), loadingLabel: t("detail.credits.loadingCharacters") }
    : { heading: t("detail.credits.cast"), itemLabel: t("detail.credits.cast"), loadingLabel: t("detail.credits.loadingCast") };
}
// The role lines of the opened work. Episode count 0 is shown as nothing rather than "0화".
export function performanceRoleLines(t: Translate, performances: PerformanceCredit[]) {
  return performances.map((credit) => {
    const episodes = credit.episode_count ? t("detail.credits.episodes", { count: credit.episode_count }) : "";
    const name = credit.character_name || (performances.length > 1 || episodes ? t("detail.credits.unknownRole") : "");
    return episodes ? `${name} (${episodes})` : name;
  }).filter(Boolean);
}
export function characterCreditPresentation(t: Translate, card: CreditCard, showVoiceActorInfo = true) {
  if (card.kind === "character") {
    const voices = card.performances.filter((credit) => credit.performance_type === "voice");
    return {
      primary: card.entity.name,
      secondary: characterRoleLabel(t, card.participation?.participation_role ?? "unknown"),
      tertiary: showVoiceActorInfo && voices.length ? (voices.length > 1 ? t("detail.credits.voices", { name: voices[0].performer.name, count: voices.length - 1 }) : t("detail.credits.voice", { name: voices[0].performer.name })) : ""
    };
  }
  return {
    primary: card.entity.name,
    secondary: [...new Set(card.performances.map((credit) => credit.character_name).filter(Boolean))].join(", "),
    tertiary: card.performances.length === 1 && card.performances[0].episode_count !== null ? t("detail.credits.episodeAppearances", { count: card.performances[0].episode_count }) : ""
  };
}

// A character's age is the provider's own wording ("17", "17-18", "Teens"); numbers read as years.
export function characterAge(t: Translate, value: string | null) {
  const age = (value ?? "").trim();
  if (!age) return "";
  return /^\d+(?:\s*[-–—]\s*\d+)?$/.test(age) ? t("detail.credits.years", { age: age }) : age;
}

// A person's age on the day it is read, or at their death; only whole dates tell it.
export function personAge(t: Translate, birth: PartialDate | null, death: PartialDate | null, today = new Date()) {
  if (birth?.precision !== "day" || (death && death.precision !== "day")) return "";
  const [bornYear, bornMonth, bornDay] = birth.value.split("-").map(Number);
  const [year, month, day] = death ? death.value.split("-").map(Number) : [today.getFullYear(), today.getMonth() + 1, today.getDate()];
  const years = year - bornYear - (month < bornMonth || (month === bornMonth && day < bornDay) ? 1 : 0);
  return years >= 0 ? t("detail.credits.years", { age: years }) : "";
}
