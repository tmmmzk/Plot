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

function showScreen(shown: Screen, libraryStatus: { loaded: boolean; error: Error | null; onRetry: () => void }) {
  render(
    <AppScreens
      libraryStatus={libraryStatus}
      model={buildAppLibraryModel([])}
      navigate={vi.fn()}
      onOpenCatalog={vi.fn()}
      onOpenDetail={vi.fn()}
      preferences={defaultPreferences}
      screen={shown}
      user={{ id: 1 } as User}
    />
  );
}

test("전체 목록을 쓰는 화면 → 상세/검색/리스트/알림 설정 등, 홈/분류/다른 설정/없는 주소는 아님", () => {
  const reads: Screen[] = [{ kind: "detail", category: "movie", slug: "night-ferry" }, { kind: "search", query: "ferry", category: "" }, { kind: "lists" }, { kind: "tools", tool: "collage" }, { kind: "settings", tab: "notifications" }];
  const doesNot: Screen[] = [{ kind: "home" }, { kind: "category", category: "movie" }, { kind: "settings", tab: "account" }, { kind: "tools" }, { kind: "not-found" }];
  expect(reads.map(screenReadsLibrary)).toEqual(reads.map(() => true));
  expect(doesNot.map(screenReadsLibrary)).toEqual(doesNot.map(() => false));
});

test("목록이 오기 전 상세 주소 → 찾을 수 없음 대신 불러오는 중", async () => {
  showScreen({ kind: "detail", category: "movie", slug: "night-ferry" }, { loaded: false, error: null, onRetry: vi.fn() });
  // Long enough for a screen loaded on demand, such as the not-found screen, to have shown.
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.getByRole("status", { name: ko.app.loading.screen })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: ko.app.retry })).toBeNull();
});

test("목록 받기 실패 → 다시 시도로 목록만 다시 받기", async () => {
  const onRetry = vi.fn();
  showScreen({ kind: "detail", category: "movie", slug: "night-ferry" }, { loaded: false, error: new Error("라이브러리를 불러오지 못했습니다"), onRetry });
  expect(screen.getByText("라이브러리를 불러오지 못했습니다")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));
  expect(onRetry).toHaveBeenCalledOnce();
});
