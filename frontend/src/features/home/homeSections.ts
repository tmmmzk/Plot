import type { HomeSectionPreference, ListHomeSection } from "../../types/preferences";

export function isListSection(section: HomeSectionPreference): section is ListHomeSection {
  return section.key === "list";
}

/** Tells sections apart: every list section has the key "list", so each one goes by its list. */
export function homeSectionId(section: HomeSectionPreference) {
  return isListSection(section) ? `list:${section.list_id}` : section.key;
}

export function sameHomeSections(left: HomeSectionPreference[], right: HomeSectionPreference[]) {
  return left.length === right.length
    && left.every((section, index) => homeSectionId(section) === homeSectionId(right[index]) && section.limit === right[index].limit);
}

/** The section a choice in the home layout's add menu stands for; new sections start at 12 works. */
export function newHomeSection(id: string): HomeSectionPreference {
  return id.startsWith("list:")
    ? { key: "list", list_id: Number(id.slice("list:".length)), limit: 12 }
    : { key: id as Exclude<HomeSectionPreference["key"], "list">, limit: 12 };
}
