import { describe, expect, test } from "vitest";

import { MAX_HOME_SECTIONS, canAddHomeSection, homeSectionId, isListSection, listSectionId, newHomeSection, sameHomeSections } from "../src/features/home/homeSections";
import type { HomeSectionPreference } from "../src/types/preferences";

const weekend: HomeSectionPreference = { key: "list", list_id: 3, limit: 6 };
const favorites: HomeSectionPreference = { key: "list", list_id: 8, limit: 10 };
const inProgress: HomeSectionPreference = { key: "in_progress", limit: 12 };

describe("홈 섹션", () => {
  test("섹션 ID → 리스트 섹션은 리스트 ID로 구분", () => {
    expect([homeSectionId(inProgress), homeSectionId(weekend), homeSectionId(favorites)]).toEqual(["in_progress", "list:3", "list:8"]);
  });

  test("같은 값의 새 객체 → 변경 아님", () => {
    expect(sameHomeSections([inProgress, weekend, favorites], [inProgress, { ...weekend }, { ...favorites }])).toBe(true);
  });

  test.each([
    ["순서 바꾸기", [inProgress, favorites, weekend]],
    ["하나 지우기", [inProgress, favorites]],
    ["하나만 개수 바꾸기", [inProgress, weekend, { ...favorites, limit: 4 }]],
    ["다른 리스트로 바꾸기", [inProgress, weekend, { ...favorites, list_id: 9 }]]
  ])("리스트 섹션 %s → 변경", (_, edited) => {
    expect(sameHomeSections([inProgress, weekend, favorites], edited)).toBe(false);
  });

  test.each([
    [listSectionId(8), { key: "list", list_id: 8, limit: 12 }],
    ["highly_rated", { key: "highly_rated", limit: 12 }]
  ])("추가 메뉴 선택 %s → 저장할 섹션", (id, section) => {
    expect(newHomeSection(id)).toEqual(section);
  });

  test("리스트 섹션 판별", () => {
    expect(isListSection(newHomeSection("list:8"))).toBe(true);
    expect(isListSection(inProgress)).toBe(false);
  });

  test("서버 상한 12개 → 더 추가 못 함", () => {
    const lists = Array.from({ length: MAX_HOME_SECTIONS - 1 }, (_, index): HomeSectionPreference => ({ key: "list", list_id: index + 1, limit: 12 }));
    expect(MAX_HOME_SECTIONS).toBe(12);
    expect(canAddHomeSection([inProgress, ...lists.slice(0, -1)])).toBe(true);
    expect(canAddHomeSection([inProgress, ...lists])).toBe(false);
  });
});
