import { ko } from "../src/i18n/ko";
import { t } from "../src/i18n";
import { describe, expect, test } from "vitest";

import { supportsCreditDetail } from "../src/api/catalog";
import {
  characterAge, characterCreditPresentation, creditCards, creditCountLabel, creditPageCards, hasMoreCredits, performanceRoleLines, personAge
} from "../src/features/detail/characterPresentation";
import { character, credits, entity, performance, performer } from "./factories";

const voice = (name: string, id: string, native_name: string | null = null) =>
  performance(entity(name, { id, provider: "anilist", native_name }), "주인공", { performance_type: "voice", language: "ja" });
// An AniList hero voiced by two actors.
const hero = character(entity("주인공", { id: "10", provider: "anilist", type: "character" }), [voice("성우 A", "20", "声優A"), voice("성우 B", "21")]);

describe("출연 카드", () => {
  test("캐릭터 → 성우를 묶은 카드 하나", () => {
    const [card] = creditCards(credits({ characters: [hero] }));
    expect(card.kind).toBe("character");
    expect(card.performances).toHaveLength(2);
  });

  test("성우 표시 켬 → 셋째 줄에 성우", () => {
    expect(characterCreditPresentation(t, creditCards(credits({ characters: [hero] }))[0]).tertiary).toBe(t("detail.credits.voices", { name: "성우 A", count: 1 }));
  });

  test("성우 표시 끔 → 셋째 줄 비움", () => {
    expect(characterCreditPresentation(t, creditCards(credits({ characters: [hero] }))[0], false).tertiary).toBe("");
  });

  test("배우 → 사람마다 카드 하나에 모든 배역", () => {
    // Grouping by person, and never by name, is the server's.
    const cards = creditCards(credits({ performers: [performer(entity("같은 이름", { id: "1" }), ["첫 배역", "둘째 배역"]), performer(entity("같은 이름", { id: "2" }), ["셋째 배역"])] }));
    expect(cards).toHaveLength(2);
    expect(characterCreditPresentation(t, cards[0])).toMatchObject({ primary: "같은 이름", secondary: "첫 배역, 둘째 배역" });
  });

  test("배우 회차 수 → 셋째 줄에 N화 출연", () => {
    const [card] = creditCards(credits({ performers: [performer(entity("배우", { id: "1" }), ["배역"], { episode_count: 8 })] }));
    expect(characterCreditPresentation(t, card, false).tertiary).toBe(t("detail.credits.episodeAppearances", { count: "8" }));
  });

  test("성우 표시 끔 → 캐릭터와 이어지지 않은 성우도 숨김", () => {
    const mixed = credits({ performers: [performer(entity("성우", { id: "1" }), ["목소리 배역"], { performance_type: "voice" }), performer(entity("배우", { id: "2" }), ["실사 배역"])] });
    expect(creditCards(mixed, false).map((card) => card.entity.name)).toEqual(["배우"]);
  });
});

describe("배역 줄", () => {
  const role = (name: string, episode_count: number | null) => performance(entity("배우"), name, { episode_count });

  test.each([
    ["회차 수 없음", [role("주연", null)], ["주연"]],
    ["0화", [role("주연", 0)], ["주연"]],
    ["배역 이름 없음", [role("", null)], []],
    ["배역 이름 없이 회차만", [role("", 3)], [`${ko.detail.credits.unknownRole} (${t("detail.credits.episodes", { count: 3 })})`]],
    ["여러 배역", [role("주연", 5), role("", 2)], [`주연 (${t("detail.credits.episodes", { count: 5 })})`, `${ko.detail.credits.unknownRole} (${t("detail.credits.episodes", { count: 2 })})`]]
  ])("%s → %j", (_, roles, lines) => {
    expect(performanceRoleLines(t, roles)).toEqual(lines);
  });
});

describe("인원 수와 전체 보기", () => {
  test.each([
    [{ total: 14, coverage: "complete" }, t("detail.credits.count", { count: 14 })],
    // Short of the whole list the provider may have any number more.
    [{ total: 25, coverage: "partial" }, null],
    // Credits stored before coverage was recorded may have more too.
    [{ total: 6, coverage: "unknown" }, null]
  ])("%o → %s", (collection, label) => {
    expect(creditCountLabel(t, collection)).toBe(label);
  });

  test.each([
    [{ items: [1, 2], total: 2, coverage: "complete" }, false],
    [{ items: [1, 2], total: 14, coverage: "complete" }, true],
    [{ items: [1, 2], total: 2, coverage: "partial" }, true],
    [{ items: [1, 2], total: 2, coverage: "unknown" }, true]
  ])("전체 보기 필요 %o → %s", (collection, more) => {
    expect(hasMoreCredits(collection)).toBe(more);
  });
});

describe("전체 목록 카드", () => {
  test("페이지 사이 같은 ID → 한 번만, ID 없음 → 모두", () => {
    const twice = performer(entity("배우 1", { id: "1" }), ["첫 배역"]);
    const nameless = (role: string) => performer(entity("이름 같은 배우"), [role]);
    const pages = [{ items: [twice, performer(entity("배우 2", { id: "2" }), ["둘째 배역"])] }, { items: [twice, nameless("셋째 배역"), nameless("넷째 배역")] }];
    expect(creditPageCards("person", pages).map((card) => card.performances[0].character_name)).toEqual(["첫 배역", "둘째 배역", "셋째 배역", "넷째 배역"]);
  });

  test("성우 표시 끔 → 성우 카드 숨김", () => {
    expect(creditPageCards("person", [{ items: [performer(entity("성우", { id: "1" }), ["목소리"], { performance_type: "voice" })] }], false)).toHaveLength(0);
  });
});

describe("나이", () => {
  test.each([["17", t("detail.credits.years", { age: "17" })], ["17-18", t("detail.credits.years", { age: "17-18" })], ["Teens", "Teens"], ["", ""], [null, ""]])("캐릭터 %o → %o", (value, age) => {
    expect(characterAge(t, value)).toBe(age);
  });

  const day = (value: string) => ({ value, precision: "day", basis: "reported" }) as const;
  const today = new Date(2026, 9, 7);

  test.each([
    ["생일 당일", day("1980-10-07"), null, t("detail.credits.years", { age: "46" })],
    ["생일 하루 전", day("1980-10-08"), null, t("detail.credits.years", { age: "45" })],
    ["세상을 떠남", day("1950-03-01"), day("2020-02-28"), t("detail.credits.years", { age: "69" })],
    ["연도만 앎", { value: "1980", precision: "year", basis: "reported" } as const, null, ""],
    ["생일 모름", null, null, ""]
  ])("인물: %s → %o", (_, birth, death, age) => {
    expect(personAge(t, birth, death, today)).toBe(age);
  });
});

describe("상세를 여는 출연자", () => {
  test.each([
    ["AniList 캐릭터", entity("캐릭터", { id: "1", provider: "anilist", type: "character" }), true],
    ["TMDB 인물", entity("배우", { id: "1" }), true],
    ["AniList 성우", entity("성우", { id: "1", provider: "anilist" }), false],
    ["ID 없음", entity("이름만"), false]
  ])("%s → %s", (_, who, opens) => {
    expect(supportsCreditDetail(who)).toBe(opens);
  });
});
