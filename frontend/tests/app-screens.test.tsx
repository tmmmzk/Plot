import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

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
  detailStatus: { addressed: boolean; missing: boolean; error: Error | null; onRetry: () => void } = settled,
  catalogStatus: { looking: boolean; error: Error | null; onRetry: () => void } = answered
) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AppScreens
      catalogStatus={catalogStatus}
      detailStatus={detailStatus}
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

const ferry: Screen = { kind: "detail", category: "movie", slug: "night-ferry" };

test("상세 주소의 답을 기다리는 중 → 찾을 수 없음 대신 불러오는 중", async () => {
  showScreen(ferry, { ...settled, addressed: true });
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(screen.getByRole("status", { name: ko.app.loading.screen })).toBeInTheDocument();
  expect(screen.queryByRole("heading")).toBeNull();
});

test("상세 주소를 받지 못함 → 다시 시도로 주소만 다시 받기", async () => {
  const onRetry = vi.fn();
  showScreen(ferry, { addressed: true, missing: false, error: new Error("작품을 불러오지 못했습니다"), onRetry });
  await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));
  expect(onRetry).toHaveBeenCalledOnce();
});

test("서버가 없다고 한 상세 주소 → 찾을 수 없음", async () => {
  showScreen(ferry, { ...settled, addressed: true, missing: true });
  expect(await screen.findByRole("heading")).toBeInTheDocument();
  expect(screen.queryByRole("status", { name: ko.app.loading.screen })).toBeNull();
});

test("제공처 작품이 라이브러리에 있는지 묻는 중 → 추가 버튼 대신 불러오는 중, 실패하면 다시 시도", async () => {
  const onRetry = vi.fn();
  const catalog: Screen = { kind: "catalog", result: searchResult({ media_type: "movie" }) };
  showScreen(catalog, settled, { looking: true, error: null, onRetry });
  expect(screen.getByRole("status", { name: ko.app.loading.screen })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: new RegExp(ko.detail.catalog.add) })).toBeNull();
});

test("제공처 작품 확인 실패 → 다시 시도로 그것만 다시 묻기", async () => {
  const onRetry = vi.fn();
  showScreen({ kind: "catalog", result: searchResult({ media_type: "movie" }) }, settled, { looking: true, error: new Error("확인하지 못했습니다"), onRetry });
  await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));
  expect(onRetry).toHaveBeenCalledOnce();
});
