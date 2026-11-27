import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { screenReadsLibrary } from "../src/app/appNavigation";
import { AppScreens } from "../src/app/AppScreens";
import { buildAppLibraryModel } from "../src/app/libraryModel";
import type { Screen } from "../src/app/routing";
import { ko } from "../src/i18n/ko";
import type { User } from "../src/types/auth";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { searchResult } from "./factories";

const settled = { addressed: false, missing: false, error: null, onRetry: vi.fn() };
const answered = { looking: false, error: null, onRetry: vi.fn() };
function showScreen(
  shown: Screen,
  libraryStatus: { loaded: boolean; error: Error | null; onRetry: () => void },
  detailStatus: { addressed: boolean; missing: boolean; error: Error | null; onRetry: () => void } = settled,
  catalogStatus: { looking: boolean; error: Error | null; onRetry: () => void } = answered
) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AppScreens
      catalogStatus={catalogStatus}
      detailStatus={detailStatus}
      libraryStatus={libraryStatus}
      model={buildAppLibraryModel([])}
      navigate={vi.fn()}
      onOpenCatalog={vi.fn()}
      onOpenDetail={vi.fn()}
      preferences={defaultPreferences}
      screen={shown}
      user={{ id: 1 } as User}
    />
  </QueryClientProvider>);
}

test("전체 목록을 쓰는 화면 → 콜라주/알림 설정, 리스트/상세/시즌/검색/제공처/홈/분류/통계/Replay/없는 주소는 아님", () => {
  const catalogSeason: Screen = { kind: "season", season: "1", target: { kind: "catalog", result: searchResult({ media_type: "tv" }) } };
  const reads: Screen[] = [{ kind: "tools", tool: "collage" }, { kind: "settings", tab: "notifications" }];
  const doesNot: Screen[] = [
    { kind: "lists" }, catalogSeason, { kind: "search", query: "ferry", category: "" }, { kind: "catalog", result: searchResult({ media_type: "movie" }) },
    { kind: "detail", category: "movie", slug: "night-ferry" }, { kind: "season", season: "1", target: { kind: "library", category: "tv", slug: "harbor" } },
    { kind: "home" }, { kind: "category", category: "movie" }, { kind: "settings", tab: "account" }, { kind: "tools" }, { kind: "not-found" },
    { kind: "stats" }, { kind: "replay" }
  ];
  expect(reads.map(screenReadsLibrary)).toEqual(reads.map(() => true));
  expect(doesNot.map(screenReadsLibrary)).toEqual(doesNot.map(() => false));
});

test("목록이 오기 전 목록을 쓰는 화면 → 불러오는 중", async () => {
  showScreen({ kind: "tools", tool: "collage" }, { loaded: false, error: null, onRetry: vi.fn() });
  // Long enough for a screen loaded on demand, such as the not-found screen, to have shown.
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.getByRole("status", { name: ko.app.loading.screen })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: ko.app.retry })).toBeNull();
});

test("목록 받기 실패 → 다시 시도로 목록만 다시 받기", async () => {
  const onRetry = vi.fn();
  showScreen({ kind: "tools", tool: "collage" }, { loaded: false, error: new Error("라이브러리를 불러오지 못했습니다"), onRetry });
  expect(screen.getByText("라이브러리를 불러오지 못했습니다")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));
  expect(onRetry).toHaveBeenCalledOnce();
});

const loaded = { loaded: true, error: null, onRetry: vi.fn() };
const ferry: Screen = { kind: "detail", category: "movie", slug: "night-ferry" };

test("상세 주소의 답을 기다리는 중 → 찾을 수 없음 대신 불러오는 중", async () => {
  showScreen(ferry, loaded, { ...settled, addressed: true });
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(screen.getByRole("status", { name: ko.app.loading.screen })).toBeInTheDocument();
  expect(screen.queryByRole("heading")).toBeNull();
});

test("상세 주소를 받지 못함 → 다시 시도로 주소만 다시 받기", async () => {
  const onRetry = vi.fn();
  showScreen(ferry, loaded, { addressed: true, missing: false, error: new Error("작품을 불러오지 못했습니다"), onRetry });
  await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));
  expect(onRetry).toHaveBeenCalledOnce();
});

test("서버가 없다고 한 상세 주소 → 찾을 수 없음", async () => {
  showScreen(ferry, loaded, { ...settled, addressed: true, missing: true });
  expect(await screen.findByRole("heading")).toBeInTheDocument();
  expect(screen.queryByRole("status", { name: ko.app.loading.screen })).toBeNull();
});

test("제공처 작품이 라이브러리에 있는지 묻는 중 → 추가 버튼 대신 불러오는 중, 실패하면 다시 시도", async () => {
  const onRetry = vi.fn();
  const catalog: Screen = { kind: "catalog", result: searchResult({ media_type: "movie" }) };
  showScreen(catalog, loaded, settled, { looking: true, error: null, onRetry });
  expect(screen.getByRole("status", { name: ko.app.loading.screen })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: new RegExp(ko.detail.catalog.add) })).toBeNull();
});

test("제공처 작품 확인 실패 → 다시 시도로 그것만 다시 묻기", async () => {
  const onRetry = vi.fn();
  showScreen({ kind: "catalog", result: searchResult({ media_type: "movie" }) }, loaded, settled, { looking: true, error: new Error("확인하지 못했습니다"), onRetry });
  await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));
  expect(onRetry).toHaveBeenCalledOnce();
});
