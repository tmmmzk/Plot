import { ko } from "../src/i18n/ko";
import { t } from "../src/i18n";
import { describe, expect, test } from "vitest";

import { eventDescriptor } from "../src/features/calendar/CalendarScreen";

const episode = (season_number: number | null, episode_numbers = [3]) => ({ kind: "episode", label: "", season_number, episode_numbers }) as const;

describe("캘린더 일정 이름", () => {
  test.each([
    [2, "S02E03", `${t("media.seasons.number", { number: 2 })} 에피소드 3`],
    [0, "스페셜 E03", `${ko.media.seasons.special} 에피소드 3`],
    [null, "EP 3", "에피소드 3"]
  ])("시즌 %s → 칸은 %s, 목록은 %s", (season, compact, full) => {
    expect(eventDescriptor(t, episode(season), true)).toBe(compact);
    expect(eventDescriptor(t, episode(season))).toBe(full);
  });

  test.each([
    [2, [1, 2, 3, 4, 5, 6, 7, 8], "S02E01–E08", `${t("media.seasons.number", { number: 2 })} 에피소드 1–8`],
    [0, [1, 2], "스페셜 E01–E02", `${ko.media.seasons.special} 에피소드 1–2`],
    [null, [10, 11, 12], "EP 10–12", "에피소드 10–12"],
    [1, [1, 3, 5], "S01E01, E03, E05", `${t("media.seasons.number", { number: 1 })} 에피소드 1, 3, 5`]
  ])("함께 공개된 회차: 시즌 %s %j → 칸은 %s, 목록은 %s", (season, numbers, compact, full) => {
    expect(eventDescriptor(t, episode(season, numbers), true)).toBe(compact);
    expect(eventDescriptor(t, episode(season, numbers))).toBe(full);
  });
});
