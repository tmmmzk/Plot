import type { HomeSectionPreference, ListHomeSection } from "../../types/preferences";

// The most sections the server keeps (MAX_HOME_SECTIONS in backend/apps/core/home_sections.py). The built-in
// shelves alone never reached it; with lists the layout can.
export const MAX_HOME_SECTIONS = 12;

export function canAddHomeSection(sections: HomeSectionPreference[]) {
  return sections.length < MAX_HOME_SECTIONS;
}

export function isListSection(section: HomeSectionPreference): section is ListHomeSection {
  return section.key === "list";
}

const listIdPrefix = "list:";

/** A list section's ID, also the value of the list's choice in the home layout's add menu. */
export function listSectionId(listId: number) {
  return `${listIdPrefix}${listId}`;
}

/** Tells sections apart: every list section has the key "list", so each one goes by its list. */
export function homeSectionId(section: HomeSectionPreference) {
  return isListSection(section) ? listSectionId(section.list_id) : section.key;
}

export function sameHomeSections(left: HomeSectionPreference[], right: HomeSectionPreference[]) {
  return left.length === right.length
    && left.every((section, index) => homeSectionId(section) === homeSectionId(right[index]) && section.limit === right[index].limit);
}

/** The section a choice in the home layout's add menu stands for; new sections start at 12 works. */
export function newHomeSection(id: string): HomeSectionPreference {
  return id.startsWith(listIdPrefix)
    ? { key: "list", list_id: Number(id.slice(listIdPrefix.length)), limit: 12 }
    : { key: id as Exclude<HomeSectionPreference["key"], "list">, limit: 12 };
}
