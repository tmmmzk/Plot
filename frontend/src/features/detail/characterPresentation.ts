import type { CatalogCredits, CharacterParticipation, CreditEntity, EntityRef, PartialDate, PerformanceCredit } from "../../types/media";

export type CreditCard = {
  kind: "character" | "person";
  entity: CreditEntity;
  participation?: CharacterParticipation;
  performances: PerformanceCredit[];
};

export function sameEntity(left: EntityRef | null, right: EntityRef | null) {
  return !!left && !!right && left.provider === right.provider && left.entity_type === right.entity_type && left.provider_id === right.provider_id;
}

export function creditCards(credits: CatalogCredits, showVoiceActorInfo = true): CreditCard[] {
  const linked = new Set<PerformanceCredit>();
  const cards: CreditCard[] = credits.character_participations.items.map((participation) => {
    const performances = credits.performances.items.filter((credit) => sameEntity(credit.character_ref, participation.character.ref));
    performances.forEach((credit) => linked.add(credit));
    return { kind: "character", entity: participation.character, participation, performances };
  });
  for (const credit of credits.performances.items) {
    if (linked.has(credit)) continue;
    // Voice actors without a matched character are still voice credits, so the hide setting applies.
    if (!showVoiceActorInfo && credit.performance_type === "voice") continue;
    // Anonymous entities cannot be merged by name: two people may have the same name.
    const card = credit.performer.ref ? cards.find((item) => item.kind === "person" && sameEntity(item.entity.ref, credit.performer.ref)) : undefined;
    if (card) card.performances.push(credit);
    else cards.push({ kind: "person", entity: credit.performer, performances: [credit] });
  }
  return cards;
}

const roleLabels: Record<string, string> = { MAIN: "주연", SUPPORTING: "조연", BACKGROUND: "단역", unknown: "" };
const departmentLabels: Record<string, string> = {
  Acting: "연기", Art: "미술", Camera: "촬영", "Costume & Make-Up": "의상/분장", Crew: "스태프",
  Directing: "연출", Editing: "편집", Lighting: "조명", Production: "제작", Sound: "음향", "Visual Effects": "시각 효과", Writing: "각본"
};
export function characterRoleLabel(role: string) { return roleLabels[role] ?? role; }
export function tmdbDepartmentLabel(department: string) { return departmentLabels[department] ?? department; }
export function characterSectionLabels(kind: CreditCard["kind"]) {
  return kind === "character"
    ? { heading: "캐릭터", itemLabel: "캐릭터", loadingLabel: "캐릭터 상세 정보 로딩 중" }
    : { heading: "출연진", itemLabel: "출연진", loadingLabel: "출연자 상세 정보 로딩 중" };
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
