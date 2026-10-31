import { describe, expect, test } from "vitest";

import { eventDescriptor } from "../src/features/calendar/CalendarScreen";

const episode = (season_number: number | null) => ({ kind: "episode", label: "", season_number, episode_number: 3 }) as const;

describe("캘린더 일정 이름", () => {
  test.each([
    [2, "S02E03", "시즌 2 에피소드 3"],
    [0, "스페셜 E03", "스페셜 에피소드 3"],
    [null, "EP 3", "에피소드 3"]
  ])("시즌 %s → 칸은 %s, 목록은 %s", (season, compact, full) => {
    expect(eventDescriptor(episode(season), true)).toBe(compact);
    expect(eventDescriptor(episode(season))).toBe(full);
  });
});
