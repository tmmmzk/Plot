import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import {
  MAX_SMART_LIST_LIMIT, MAX_SMART_LIST_PERIOD_DAYS, MAX_SMART_LIST_VALUES, areSmartListRulesValid, describeSmartListCondition, describeSmartListLimit,
  emptySmartListCondition, normalizeSmartListRules, smartListDatePeriodOptions, smartListFieldDefinitions, smartListFieldGroups,
  smartListLimitOrderOptions, smartListRulesDraft, smartListSortOptions, type SmartListConditionDraft, type SmartListRulesDraft
} from "../src/features/lists/smartListRules";
import type { SmartListCondition, SmartListRules } from "../src/types/lists";

const draft = (conditions: SmartListConditionDraft[], limit: SmartListRulesDraft["limit"] = null): SmartListRulesDraft => ({ sort: "recent", conditions, limit });
const valid = (...conditions: SmartListConditionDraft[]) => areSmartListRulesValid(draft(conditions));
const conditionsOf = (conditions: SmartListConditionDraft[]) => normalizeSmartListRules(draft(conditions)).conditions;

describe("조건 입력 → API 값", () => {
  test("숫자/날짜 입력 → API 값, 빈 경계 → null", () => {
    expect(conditionsOf([
      { field: "status", values: ["completed"] }, { field: "score", min: "8.5", max: "" }, { field: "finished_on", min: "", max: "2026-12-31" }
    ])).toEqual([
      { field: "status", values: ["completed"] }, { field: "score", min: 8.5, max: null }, { field: "finished_on", min: null, max: "2026-12-31" }
    ]);
  });

  test("빈 조건 → 빠짐", () => {
    expect(conditionsOf([emptySmartListCondition("genre"), { field: "status", values: ["completed"] }, emptySmartListCondition("score")]))
      .toEqual([{ field: "status", values: ["completed"] }]);
  });

  test("저장된 조건 → 입력 문자열", () => {
    const saved: SmartListRules = { sort: "recent", conditions: [{ field: "score", min: 8.5, max: null }, { field: "finished_on", min: null, max: "2026-12-31" }] };
    expect(smartListRulesDraft(saved).conditions).toEqual([{ field: "score", min: "8.5", max: "" }, { field: "finished_on", min: "", max: "2026-12-31" }]);
  });

  test.each<[string, SmartListRules]>([
    ["범위", { sort: "recent", conditions: [{ field: "status", values: ["completed"] }, { field: "score", min: 8.5, max: null }, { field: "finished_on", min: null, max: "2026-12-31" }] }],
    ["개수 제한", { sort: "title", conditions: [], limit: { count: 20, by: "finished" } }],
    ["며칠 전 기간", { sort: "recent", conditions: [{ field: "added_on", period: "before_days", days: 365 }] }]
  ])("저장된 %s → 편집 후 다시 정규화하면 그대로", (_, saved) => {
    expect(normalizeSmartListRules(smartListRulesDraft(saved))).toEqual(saved);
  });
});

describe("조건 검사", () => {
  test.each<[string, SmartListConditionDraft[], boolean]>([
    ["조건 없음", [], true],
    ["빈 조건", [emptySmartListCondition("status"), emptySmartListCondition("score")], true],
    ["최대만", [{ field: "score", min: "", max: "9" }], true],
    ["최소가 최대보다 큼", [{ field: "score", min: "9", max: "1" }], false],
    ["점수 범위 밖", [{ field: "score", min: "11", max: "" }], false],
    ["회차에 소수", [{ field: "repeats", min: "1.5", max: "" }], false],
    ["러닝타임 0", [{ field: "duration", min: "0", max: "" }], false],
    ["날짜 순서 거꾸로", [{ field: "finished_on", min: "2026-12-31", max: "2026-01-01" }], false],
    ["날짜 순서 맞음", [{ field: "finished_on", min: "2026-01-01", max: "2026-12-31" }], true]
  ])("%s → %s", (_, conditions, ok) => {
    expect(valid(...conditions)).toBe(ok);
  });

  test.each([[MAX_SMART_LIST_VALUES, true], [MAX_SMART_LIST_VALUES + 1, false]])("장르 %i개 → %s", (count, ok) => {
    expect(valid({ field: "genre", values: Array.from({ length: count }, (_, index) => `장르 ${index}`) })).toBe(ok);
  });
});

describe("개수 제한", () => {
  const limited = (count: string) => draft([], { count, by: "score" });

  test.each([["", true], ["10", true], ["500", true], ["0", false], ["501", false], ["2.5", false]])("개수 %o → %s", (count, ok) => {
    expect(areSmartListRulesValid(limited(count))).toBe(ok);
  });

  test("개수 비움 → 제한 없음", () => {
    expect(normalizeSmartListRules(limited(""))).not.toHaveProperty("limit");
  });

  test("개수 입력 → 숫자로", () => {
    expect(normalizeSmartListRules(limited("10")).limit).toEqual({ count: 10, by: "score" });
  });

  test("저장된 제한 → 입력 문자열, 없음 → null", () => {
    expect(smartListRulesDraft({ sort: "title", conditions: [], limit: { count: 20, by: "finished" } }).limit).toEqual({ count: "20", by: "finished" });
    expect(smartListRulesDraft({ sort: "recent", conditions: [] }).limit).toBeNull();
  });
});

describe("날짜 기간", () => {
  const finished = (period: Partial<Extract<SmartListConditionDraft, { min: string }>>): SmartListConditionDraft => ({ field: "finished_on", min: "2026-01-01", max: "", ...period });

  test.each<[string, SmartListConditionDraft, SmartListCondition[]]>([
    // A period replaces the typed dates, which stay in the draft for switching back.
    ["올해", finished({ period: "this_year" }), [{ field: "finished_on", period: "this_year" }]],
    ["최근 30일", finished({ period: "last_days", days: "30" }), [{ field: "finished_on", period: "last_days", days: 30 }]],
    ["일수 없는 며칠 전", finished({ period: "before_days", days: "" }), []],
    ["기간 없음", finished({}), [{ field: "finished_on", min: "2026-01-01", max: null }]]
  ])("%s → API 값", (_, condition, normalized) => {
    expect(conditionsOf([condition])).toEqual(normalized);
  });

  test.each([["0", false], ["36501", false], ["1.5", false]])("일수 %o → %s", (days, ok) => {
    expect(valid(finished({ period: "last_days", days }))).toBe(ok);
  });

  test("기간을 고름 → 남은 날짜 입력은 검사 안 함", () => {
    expect(valid(finished({ period: "this_month", min: "2026-12-31", max: "2026-01-01" }))).toBe(true);
  });
});

describe("조건 요약", () => {
  test.each<[SmartListCondition, string]>([
    [{ field: "status", values: ["completed", "in_progress"] }, "상태: 완료, 진행 중"],
    [{ field: "score", min: 8, max: null }, "내 점수: 8점 이상"],
    [{ field: "release_year", min: 2000, max: 2009 }, "출시 연도: 2000년 ~ 2009년"],
    [{ field: "finished_on", min: "2026-01-01", max: null }, "종료 날짜: 2026.01.01부터"],
    [{ field: "added_on", min: null, max: "2026-03-01" }, "추가한 날짜: 2026.03.01까지"],
    [{ field: "format", values: ["TV", "Main Game", "Unknown"] }, "포맷: TV 시리즈, 본편, Unknown"],
    [{ field: "format", values: ["MOVIE", "Mod"] }, "포맷: 영화·극장판, 모드"],
    [{ field: "release_status", values: ["ongoing"] }, "방영·연재 상태: 방영·연재 중"],
    [{ field: "season", values: ["SPRING"] }, "방영 분기: 봄"],
    [{ field: "duration", min: null, max: 30 }, "편당 러닝타임: 30분 이하"],
    [{ field: "source", values: ["VIDEO_GAME", "GAME"] }, "원작: 게임 원작, 보드·카드 게임 원작"],
    [{ field: "has_score", values: ["no"] }, "점수 기록: 없음"],
    [{ field: "has_notes", values: ["yes"] }, "메모: 있음"],
    [{ field: "progress", min: 50, max: null }, "진행률: 50% 이상"],
    [{ field: "language", values: ["ko", "en"] }, "언어: 한국어, 영어"],
    [{ field: "page_count", min: 300, max: null }, "페이지 수: 300쪽 이상"],
    [{ field: "episode_count", min: null, max: 13 }, "화수: 13화 이하"],
    [{ field: "finished_on", period: "this_year" }, "종료 날짜: 올해"],
    [{ field: "added_on", period: "last_days", days: 30 }, "추가한 날짜: 최근 30일"],
    [{ field: "added_on", period: "before_days", days: 365 }, "추가한 날짜: 365일보다 전"],
    [{ field: "upcoming_release", values: ["yes"] }, "다가오는 공개 일정: 있음"]
  ])("%o → %s", (condition, summary) => {
    expect(describeSmartListCondition(condition)).toBe(summary);
  });

  test("개수 제한 → 정렬 기준과 개수", () => {
    expect(describeSmartListLimit({ count: 10, by: "score" })).toBe("개수 제한: 내 점수 높은 순 10개");
  });
});

describe("서버 규칙(smart_list_contract.json)과 일치", () => {
  // Written by the backend and kept current by its tests. Read when the test runs, since the frontend image
  // is built from this folder alone.
  type Field = { kind: string; values?: string[]; input?: string; min?: number | null; max?: number | null };
  const contract: { fields: Record<string, Field>; max_values: number; max_items: number; max_period_days: number; sorts: string[]; limit_orders: string[]; date_periods: string[] } =
    JSON.parse(readFileSync(join(import.meta.dirname, "../../backend/apps/media/smart_list_contract.json"), "utf8"));
  type Definition = { kind: string; options?: Array<{ value: string }>; input?: string; min?: number; max?: number; step?: number };
  const definitions = smartListFieldDefinitions as Record<string, Definition>;
  const serverFields = Object.keys(contract.fields).sort();

  test("조건 목록 → 서버와 같음, 추가 메뉴에 한 번씩", () => {
    expect(Object.keys(definitions).sort()).toEqual(serverFields);
    expect(smartListFieldGroups.flatMap((group) => group.fields).sort()).toEqual(serverFields);
  });

  test.each(Object.entries(contract.fields))("%s → 종류/값/범위가 서버 규칙 안", (field, server) => {
    const definition = definitions[field];
    expect(definition.kind).toBe(server.kind);
    // The editor may offer fewer values than the server takes, never one it would reject.
    if (server.kind === "choice") expect(definition.options?.map((option) => option.value).filter((value) => !server.values?.includes(value))).toEqual([]);
    if (server.kind === "range") {
      expect(definition.input).toBe(server.input === "date" ? "date" : "number");
      expect([definition.min ?? null, definition.max ?? null]).toEqual([server.min, server.max]);
      if (server.input === "integer") expect(definition.step).toBe(1);
    }
  });

  test("상한/정렬/기간 → 서버와 같음", () => {
    expect([MAX_SMART_LIST_VALUES, MAX_SMART_LIST_LIMIT, MAX_SMART_LIST_PERIOD_DAYS]).toEqual([contract.max_values, contract.max_items, contract.max_period_days]);
    expect(smartListSortOptions.map((option) => option.value).sort()).toEqual(contract.sorts);
    expect(smartListLimitOrderOptions.map((option) => option.value)).toEqual(contract.limit_orders);
    expect(smartListDatePeriodOptions.map((option) => option.value).filter(Boolean)).toEqual(contract.date_periods);
  });
});
