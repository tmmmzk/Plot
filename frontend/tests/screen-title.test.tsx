import { t } from "../src/i18n";
import { render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { AppScreens } from "../src/app/AppScreens";
import type { Screen } from "../src/app/routing";
import { screenTitle } from "../src/app/screenTitle";
import { DocumentTitle } from "../src/components/ui";
import { ko } from "../src/i18n/ko";
import type { SearchResult } from "../src/types/media";

// A screen whose code is still on its way.
vi.mock("../src/features/calendar/CalendarScreen", () => new Promise(() => {}));

const result = { title: "별빛 항로" } as SearchResult;
const work = { title: "달빛 항로" };

beforeEach(() => {
  document.title = "Plot";
});

describe("화면 제목", () => {
  test.each<[string, Screen, string]>([
    ["둘러보기", { kind: "discover", category: "movie" }, ko.app.nav.discover],
    ["분류", { kind: "category", category: "anime" }, ko.media.categories.anime],
    ["검색", { kind: "search", query: "항로", category: "" }, ko.app.titles.searchResults.replace("{query}", "항로")],
    ["리스트 목록", { kind: "lists" }, ko.app.nav.lists],
    ["캘린더", { kind: "calendar" }, ko.app.nav.calendar],
    ["연도가 있는 Replay", { kind: "replay", year: 2025 }, ko.app.titles.replay.replace("{year}", "2025")],
    ["도구 목록", { kind: "tools" }, ko.app.nav.tools],
    ["콜라주", { kind: "tools", tool: "collage" }, ko.app.titles.collage],
    ["설정 탭", { kind: "settings", tab: "login-screen" }, ko.app.titles.settings.replace("{tab}", ko.settings.tabs["login-screen"])],
    ["정보 탭", { kind: "settings", tab: "info" }, ko.settings.tabs.info],
    ["기록에 없는 작품", { kind: "catalog", result }, "별빛 항로"],
    ["기록에 없는 작품의 시즌", { kind: "season", season: "2", target: { kind: "catalog", result } }, `별빛 항로 ${t("media.seasons.number", { number: 2 })}`],
    ["스페셜", { kind: "season", season: "0", target: { kind: "catalog", result } }, `별빛 항로 ${ko.media.seasons.special}`]
  ])("%s → 화면 이름", (_, screen, title) => {
    expect(screenTitle(t, screen)).toBe(title);
  });

  test("기록한 작품 → 라이브러리의 제목", () => {
    expect(screenTitle(t, { kind: "detail", slug: "moon" }, work)).toBe("달빛 항로");
    expect(screenTitle(t, { kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "moon" } }, work)).toBe(`달빛 항로 ${t("media.seasons.number", { number: 1 })}`);
  });

  test("이름을 아직 모름 → 제목 없음", () => {
    expect(screenTitle(t, { kind: "detail", slug: "moon" })).toBeUndefined();
    expect(screenTitle(t, { kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "moon" } })).toBeUndefined();
    expect(screenTitle(t, { kind: "lists", listId: 3 })).toBeUndefined();
    expect(screenTitle(t, { kind: "home" })).toBeUndefined();
  });
});

describe("탭 제목", () => {
  test("제목 있음 → 사이트 이름을 붙이고 화면을 떠나면 원래대로", () => {
    const view = render(<DocumentTitle title="캘린더" />);
    expect(document.title).toBe("캘린더 - Plot");
    view.unmount();
    expect(document.title).toBe("Plot");
  });

  test("화면 코드를 불러오는 중 → 제목은 바로 바뀜", () => {
    render(<AppScreens {...{ screen: { kind: "calendar" }, detailStatus: { addressed: false }, catalogStatus: { looking: false } } as ComponentProps<typeof AppScreens>} />);
    expect(document.title).toBe("캘린더 - Plot");
  });

  test("제목 없음 → 사이트 이름 유지", () => {
    render(<DocumentTitle />);
    expect(document.title).toBe("Plot");
  });
});
