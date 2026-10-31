import type { CatalogCredits, CharacterCredit, CreditEntity, PartialDate, PerformanceCredit, PerformerCredit, SearchResult } from "../../types/media";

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

const roleLabels: Record<string, string> = { MAIN: "주연", SUPPORTING: "조연", BACKGROUND: "단역", unknown: "" };
const departmentLabels: Record<string, string> = {
  Acting: "연기", Art: "미술", Camera: "촬영", "Costume & Make-Up": "의상/분장", Crew: "스태프",
  Directing: "연출", Editing: "편집", Lighting: "조명", Production: "제작", Sound: "음향", "Visual Effects": "시각 효과", Writing: "각본"
};
export function characterRoleLabel(role: string) { return roleLabels[role] ?? role; }
export function tmdbDepartmentLabel(department: string) { return departmentLabels[department] ?? department; }
export function hasCredits(credits: CatalogCredits) { return credits.characters.total + credits.performers.total > 0; }
// How many the work has, when the server holds the whole list. Short of complete coverage (partial, or
// unknown for credits stored before coverage was recorded) the provider may have more, so no count is shown.
export function creditCountLabel(collection: { total: number; coverage: string }) {
  return collection.coverage === "complete" ? `${collection.total}명` : null;
}
// The credits a work's provider gives, known before its details arrive.
export function expectedCreditKind({ media_type, source }: Pick<SearchResult, "media_type" | "source">): CreditCard["kind"] | null {
  if (source.provider === "anilist" && (media_type === "anime" || media_type === "manga")) return "character";
  return source.provider === "tmdb" && (media_type === "movie" || media_type === "tv") ? "person" : null;
}
export function characterSectionLabels(kind: CreditCard["kind"]) {
  return kind === "character"
    ? { heading: "캐릭터", itemLabel: "캐릭터", loadingLabel: "캐릭터 상세 정보 로딩 중", sectionLoadingLabel: "캐릭터를 불러오는 중입니다" }
    : { heading: "출연진", itemLabel: "출연진", loadingLabel: "출연자 상세 정보 로딩 중", sectionLoadingLabel: "출연진을 불러오는 중입니다" };
}
// The role lines of the opened work. Episode count 0 is shown as nothing rather than "0화".
export function performanceRoleLines(performances: PerformanceCredit[]) {
  return performances.map((credit) => {
    const episodes = credit.episode_count ? `${credit.episode_count}화` : "";
    const name = credit.character_name || (performances.length > 1 || episodes ? "배역 미상" : "");
    return episodes ? `${name} (${episodes})` : name;
  }).filter(Boolean);
}
export function characterCreditPresentation(card: CreditCard, showVoiceActorInfo = true) {
  if (card.kind === "character") {
    const voices = card.performances.filter((credit) => credit.performance_type === "voice");
    return {
      primary: card.entity.name,
      secondary: characterRoleLabel(card.participation?.participation_role ?? "unknown"),
      tertiary: showVoiceActorInfo && voices.length ? `성우: ${voices[0].performer.name}${voices.length > 1 ? ` 외 ${voices.length - 1}명` : ""}` : ""
    };
  }
  return {
    primary: card.entity.name,
    secondary: [...new Set(card.performances.map((credit) => credit.character_name).filter(Boolean))].join(", "),
    tertiary: card.performances.length === 1 && card.performances[0].episode_count !== null ? `${card.performances[0].episode_count}화 출연` : ""
  };
}

// A character's age is the provider's own wording ("17", "17-18", "Teens"); numbers read as years.
export function characterAge(value: string | null) {
  const age = (value ?? "").trim();
  if (!age) return "";
  return /^\d+(?:\s*[-–—]\s*\d+)?$/.test(age) ? `${age}세` : age;
}

// A person's age on the day it is read, or at their death; only whole dates tell it.
export function personAge(birth: PartialDate | null, death: PartialDate | null, today = new Date()) {
  if (birth?.precision !== "day" || (death && death.precision !== "day")) return "";
  const [bornYear, bornMonth, bornDay] = birth.value.split("-").map(Number);
  const [year, month, day] = death ? death.value.split("-").map(Number) : [today.getFullYear(), today.getMonth() + 1, today.getDate()];
  const years = year - bornYear - (month < bornMonth || (month === bornMonth && day < bornDay) ? 1 : 0);
  return years >= 0 ? `${years}세` : "";
}
