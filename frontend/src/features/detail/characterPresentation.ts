import type { CharacterCredit, CharacterDetail } from "../../types/media";

const roleLabels: Record<string, string> = {
  MAIN: "주연",
  SUPPORTING: "조연",
  BACKGROUND: "단역",
  CAST: "출연"
};

const tmdbDepartmentLabels: Record<string, string> = {
  Acting: "연기",
  Art: "미술",
  Camera: "촬영",
  "Costume & Make-Up": "의상/분장",
  Crew: "스태프",
  Directing: "연출",
  Editing: "편집",
  Lighting: "조명",
  Production: "제작",
  Sound: "음향",
  "Visual Effects": "시각 효과",
  Writing: "각본"
};

export function characterRoleLabel(role: string) {
  return roleLabels[role] ?? role;
}

export function characterSectionLabels(provider: string) {
  const isCast = provider === "tmdb";
  return {
    heading: isCast ? "출연진" : "캐릭터",
    itemLabel: isCast ? "출연진" : "캐릭터",
    loadingLabel: isCast ? "출연자 상세 정보 로딩 중" : "캐릭터 상세 정보 로딩 중"
  };
}

export function characterCreditPresentation(character: CharacterCredit, provider: string, showVoiceActorInfo = true) {
  if (provider === "tmdb") {
    const actor = character.voice_actor_name.trim();
    const characterName = character.name.trim();
    return {
      primary: actor || characterName,
      secondary: actor && characterName && actor !== characterName ? characterName : "",
      tertiary: character.episode_count !== null ? `${character.episode_count}화 출연` : ""
    };
  }

  const otherActors = Math.max(0, (character.voice_actors?.length ?? 1) - 1);
  return {
    primary: character.name,
    secondary: characterRoleLabel(character.role),
    tertiary: showVoiceActorInfo && character.voice_actor_name
      ? `성우: ${character.voice_actor_name}${otherActors ? ` 외 ${otherActors}명` : ""}`
      : ""
  };
}

export function characterDialogTitle(detail: CharacterDetail | undefined, fallback: CharacterCredit, provider: string) {
  if (provider === "tmdb") return detail?.performer?.name || fallback.voice_actor_name || detail?.name || fallback.name;
  return detail?.name || fallback.name;
}

export function tmdbDepartmentLabel(department: string) {
  return tmdbDepartmentLabels[department] ?? department;
}
