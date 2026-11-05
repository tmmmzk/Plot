import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { describe, expect, test } from "vitest";

import { categoryView, difference, hourName, libraryWorks, releaseColumns, replayPalette, replayRecords, replaySentence } from "../src/features/stats/replayModel";
import type { StatsReplay } from "../src/types/activity";
import { libraryRecord, workScope } from "./factories";

// Each test reads only some of a year's Replay, so it writes only those parts.
const replay = (parts: Record<string, unknown>) => ({ year: 2025, ...parts }) as unknown as StatsReplay;

describe("Replay 배경 색", () => {
  const palette = () => replayPalette(replay({ palette: [{ color: "#aa0000", weight: 1 }, { color: "not a color", weight: 0.8 }, { color: "#00AA00", weight: 0.4 }] }));

  test("서버 색 → 올바른 색만 순서대로", () => {
    expect(palette().slice(0, 2)).toEqual([{ color: "#aa0000", weight: 1 }, { color: "#00AA00", weight: 0.4 }]);
  });

  test("색이 모자람 → Plot 색을 절반 무게로 채움", () => {
    expect([palette().length, palette()[2].weight]).toEqual([3, 0.5]);
  });
});

describe("Replay 기록 카드", () => {
  const records = () => replayRecords(t, replay({
    highlights: {
      quickest: { media_id: 1, days: 1, amount: 12, unit: "episode" }, longest: null, longest_wait: { media_id: 2, days: 365 },
      change_of_heart: { media_id: 3, before: 9, after: 6 }, longest_game: { media_id: 4, hours: 40.25 },
      rewatched: [{ media_id: 5, playthrough: 2, first_year: 2022 }], reunion: { media_id: 5, first_year: 2022 }, dropped: [],
      most_time: { media_id: 6, minutes: 3600, amount: 60, unit: "episode" }
    }
  }), "ko-KR");
  const card = (key: string) => records().find((item) => item.key === key)!;

  test("그해 있는 기록만, 나중에 더한 기록은 뒤에", () => {
    expect(records().map((item) => item.key)).toEqual(["quickest", "wait", "heart", "game", "rewatched", "mostTime", "reunion"]);
  });

  test.each<[string, Partial<ReturnType<typeof card>>]>([
    ["quickest", { value: "1", unit: ko.lists.rules.dayUnit, detail: `12${ko.lists.rules.episodeUnit}` }],
    ["heart", { value: ["9.0", "6.0"], sentence: ko.stats.records.reconsidered }],
    ["game", { value: "40.3" }],
    // A length reads in hours from an hour up, with the episodes beside it.
    ["mostTime", { value: "60", unit: ko.media.progressUnits.hour, detail: `60${ko.lists.rules.episodeUnit}` }],
    ["reunion", { value: "3", unit: ko.stats.units.yearsApart, detail: t("stats.records.firstYear", { firstYear: 2022 }) }]
  ])("%s → %o", (key, shown) => {
    expect(card(key)).toMatchObject(shown);
  });
});

describe("Replay 공개 연도", () => {
  const columns = () => releaseColumns(replay({ eras: { release_years: [{ year: 1988, count: 1 }, { year: 2024, count: 2 }, { year: 2025, count: 3 }] } }));

  test("38년 → 2년씩 19칸", () => {
    expect(columns()).toHaveLength(19);
  });

  test("첫 칸은 가장 오래된 해부터, 마지막 칸은 돌아보는 해로 끝남", () => {
    expect([columns()[0], columns()[columns().length - 1]]).toEqual([{ from: 1988, to: 1989, count: 1 }, { from: 2024, to: 2025, count: 5 }]);
  });
});

describe("Replay 분야", () => {
  const label = (key: string) => ({ anime: ko.media.categories.anime, movie: ko.media.categories.movie, book: ko.media.categories.book })[key] ?? key;
  const view = (rows: Array<[string, number, number | null]>, kind: string | null, key: string | null = null, previousKey: string | null = null) => categoryView(t, {
    categories: rows.map(([category, count, previous_count]) => ({ key: category, count, previous_count })),
    category_trend: kind ? { kind, key, previous_key: previousKey } : null
  } as unknown as Parameters<typeof categoryView>[1], label);
  const beside: Array<[string, number, number | null]> = [["anime", 6, 1], ["movie", 4, 4], ["book", 0, 2]];
  const alone: Array<[string, number, number | null]> = [["anime", 3, null], ["movie", 2, null], ["tv", 2, null], ["book", 1, null], ["manga", 1, null], ["game", 1, null]];

  test("1위가 바뀜 → 문장과 늘어난 분야 표시", () => {
    expect(view(beside, "first_changed", "anime", "movie")).toMatchObject({ lead: t("stats.category.firstChanged", { previous: ko.media.categories.movie, name: ko.media.categories.anime }), grown: "anime" });
  });

  test("작년과 함께 → 작년에만 있던 분야도 작년 비율과 함께", () => {
    expect(view(beside, "first_changed", "anime", "movie")?.rows.map((row) => [row.label, row.count, row.previous, row.previousShare]))
      .toEqual([[ko.media.categories.anime, 6, 1, 1 / 7], [ko.media.categories.movie, 4, 4, 4 / 7], [ko.media.categories.book, 0, 2, 2 / 7]]);
  });

  test.each<[string, string | null, string, Array<[string, number, number | null]>]>([
    ["started", "movie", t("stats.category.started", { name: ko.media.categories.movie }), beside],
    ["grew", "movie", t("stats.category.grew", { name: ko.media.categories.movie }), beside],
    ["still_mostly", "anime", t("stats.category.stillMostly", { name: ko.media.categories.anime }), beside],
    ["still_first", "anime", t("stats.category.stillFirst", { name: ko.media.categories.anime }), beside],
    ["similar", null, ko.stats.category.similar, beside],
    ["mostly", "movie", t("stats.category.mostly", { name: ko.media.categories.movie }), alone],
    ["first", "anime", t("stats.category.first", { name: ko.media.categories.anime }), alone],
    ["spread", null, ko.stats.category.spread, alone]
  ])("%s(%s) → %s", (kind, key, lead, rows) => {
    expect(view(rows, kind, key)?.lead).toBe(lead);
  });

  test("변화 없음 → 강조 분야 없음", () => {
    expect(view(beside, "still_first", "anime")?.grown).toBeNull();
  });

  test("그해만 → 다섯 분야까지, 작년 비율 없음", () => {
    const shown = view(alone, "first", "anime");
    expect([shown?.rows.length, shown?.rows[0].previousShare]).toEqual([5, null]);
  });

  test("작년과 함께 → 작년에만 있던 분야도 잘리지 않음", () => {
    expect(view([...alone.slice(0, 5).map(([key, count]): [string, number, number] => [key, count, 0]), ["game", 0, 6]], "similar")?.rows).toHaveLength(6);
  });

  test("분야 없음 → 없음", () => {
    expect(view([], null)).toBeNull();
  });
});

describe("Replay 문구", () => {
  test.each([[0, ko.stats.hour.midnight], [3, t("stats.hour.dawn", { hour: 3 })], [9, t("stats.hour.morning", { hour: 9 })], [12, ko.stats.hour.noon], [15, t("stats.hour.afternoon", { hour: 3 })], [21, t("stats.hour.night", { hour: 9 })]])("%i시 → %s", (hour, name) => {
    expect(hourName(t, hour)).toBe(name);
  });

  test.each([[39, 16, t("stats.difference.changed", { sign: "+", change: "23" })], [5, 0, null]])("%i, 작년 %i → %o", (now, before, text) => {
    expect(difference(t, now, before, "ko-KR")).toBe(text);
  });

  const year = (completed: number, minutes: number, activeDays = 0) => replay({ completed_count: completed, recorded_minutes: minutes, activity: { active_days: activeDays } });
  test.each<[string, StatsReplay, boolean, string]>([
    ["끝낸 작품과 시간", year(39, 12_300), true, t("stats.hero.completedWithTime", { count: 39, text: "205", unit: ko.media.progressUnits.hour })],
    ["한 시간 미만", year(2, 45), false, t("stats.hero.completedWithTime", { count: 2, text: "45", unit: ko.lists.rules.minuteUnit })],
    // Only books and games finished: no time to tell.
    ["시간 없음", year(3, 0.2), true, t("stats.hero.completedSentence", { count: 3 })],
    ["끝낸 작품 없이 기록만", year(0, 0, 4), false, t("stats.hero.activeSentence", { days: 4 })],
    ["올해 기록 없음", year(0, 0), true, ko.stats.hero.emptyThisYear],
    ["지난해 기록 없음", year(0, 0), false, ko.stats.hero.empty]
  ])("첫 문장: %s → %s", (_, shown, thisYear, sentence) => {
    expect(replaySentence(t, shown, thisYear, "ko-KR")).toBe(sentence);
  });
});

test("Replay 작품 → 작품마다 가장 최근 회차의 줄", () => {
  const row = (id: number, mediaId: number, title: string, playthrough = 1) => libraryRecord({ id, scope: workScope({ playthrough }), item: { id: mediaId, title } });
  const works = libraryWorks(new Map([[1, row(1, 10, "첫 회차")], [2, row(2, 10, "두 번째 회차", 2)], [3, row(3, 11, "다른 작품")]]));
  expect([works.get(10)?.item.title, works.get(11)?.item.title]).toEqual(["두 번째 회차", "다른 작품"]);
});
