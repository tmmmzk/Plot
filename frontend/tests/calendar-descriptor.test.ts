import { ko } from "../src/i18n/ko";
import { setLanguage, t } from "../src/i18n";
import { describe, expect, test } from "vitest";

import { eventDescriptor, releaseName } from "../src/features/calendar/CalendarScreen";
import { storedMediaType } from "../src/lib/mediaDefinitions";
import type { StoredMediaType } from "../src/types/media";

const unnamed = { label: "", release_type: "", region: "", platforms: [] as string[] } as const;
const episode = (season_number: number | null, episode_numbers = [3]) =>
  ({ kind: "episode", ...unnamed, item: { media_type: storedMediaType("anime") }, season_number, episode_numbers }) as const;
const release = (media_type: string, fields: Partial<{ label: string; release_type: "" | "theatrical" | "digital"; region: string; platforms: string[] }> = {}) =>
  ({ kind: "release", ...unnamed, item: { media_type: media_type as StoredMediaType }, season_number: null, episode_numbers: [] as number[], ...fields }) as const;

describe("캘린더 일정 이름", () => {
  test.each([
    [2, "S02E03", t("calendar.event.episodes", { season: `${t("media.seasons.number", { number: 2 })} `, episodes: "3" })],
    [0, t("calendar.event.special", { episodes: "E03" }), t("calendar.event.episodes", { season: `${ko.media.seasons.special} `, episodes: "3" })],
    [null, "EP 3", t("calendar.event.episodes", { season: "", episodes: "3" })]
  ])("시즌 %s → 칸은 %s, 목록은 %s", (season, compact, full) => {
    expect(eventDescriptor(t, episode(season), true)).toBe(compact);
    expect(eventDescriptor(t, episode(season))).toBe(full);
  });

  test.each([
    [2, [1, 2, 3, 4, 5, 6, 7, 8], "S02E01–E08", t("calendar.event.episodes", { season: `${t("media.seasons.number", { number: 2 })} `, episodes: "1~8" })],
    [0, [1, 2], t("calendar.event.special", { episodes: "E01–E02" }), t("calendar.event.episodes", { season: `${ko.media.seasons.special} `, episodes: "1~2" })],
    [null, [10, 11, 12], "EP 10–12", t("calendar.event.episodes", { season: "", episodes: "10~12" })],
    [1, [1, 3, 5], "S01E01, E03, E05", t("calendar.event.episodes", { season: `${t("media.seasons.number", { number: 1 })} `, episodes: "1, 3, 5" })]
  ])("함께 공개된 회차: 시즌 %s %j → 칸은 %s, 목록은 %s", (season, numbers, compact, full) => {
    expect(eventDescriptor(t, episode(season, numbers), true)).toBe(compact);
    expect(eventDescriptor(t, episode(season, numbers))).toBe(full);
  });

  test("영어 → 시즌 번호 뒤 쉼표와 엔대시 범위, 스페셜은 쉼표 없이, 칸의 코드는 그대로", () => {
    try {
      setLanguage("en");
      expect([episode(2, [3]), episode(2, [1, 2, 3]), episode(0, [1, 2]), episode(null, [7])].map((event) => eventDescriptor(t, event)))
        .toEqual(["Season 2, Episode 3", "Season 2, Episodes 1–3", "Special Episodes 1–2", "Episode 7"]);
      expect(eventDescriptor(t, episode(2, [1, 2, 3]), true)).toBe("S02E01–E03");
    } finally {
      setLanguage("ko");
    }
  });
});

describe("공개 일정 이름", () => {
  const names = ko.calendar.release;

  test.each([
    ["movie", names.byMediaType.movie],
    ["game", names.byMediaType.game],
    ["book", names.byMediaType.book],
    ["podcast", ko.calendar.event.release]
  ])("종류 없음 → 작품 종류(%s)로 %s", (mediaType, name) => {
    expect(eventDescriptor(t, release(mediaType))).toBe(name);
  });

  test("TMDB 종류와 나라 → 나라 붙은 종류", () => {
    expect(releaseName(t, release("movie", { release_type: "theatrical", region: "KR" })))
      .toBe(t("calendar.release.withCountry", { country: names.countries.KR, release: names.types.theatrical }));
    expect(releaseName(t, release("movie", { release_type: "digital", region: "" }))).toBe(names.types.digital);
  });

  test("플랫폼 3개까지는 모두, 넘으면 앞 3개와 '외'", () => {
    expect(releaseName(t, release("game", { platforms: ["PC", "Switch"] })))
      .toBe(t("calendar.release.withPlatforms", { release: names.byMediaType.game, platforms: "PC, Switch" }));
    expect(releaseName(t, release("game", { platforms: ["PC", "PS5", "Switch", "Xbox"] })))
      .toBe(t("calendar.release.withMorePlatforms", { release: names.byMediaType.game, platforms: "PC, PS5, Switch" }));
  });

  test("필드 전에 저장돼 읽어 내지 못한 이름 → 그대로", () => {
    expect(releaseName(t, release("movie", { label: "특별 상영" }))).toBe("특별 상영");
  });
});
