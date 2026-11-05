import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";

import { getDiscover } from "../src/api/catalog";
import { getMediaList } from "../src/api/lists";
import { DiscoverScreen } from "../src/features/discover/DiscoverScreen";
import { HomeListSection } from "../src/features/home/HomeListSection";

vi.mock("../src/api/catalog", async (original) => ({
  ...await original<typeof import("../src/api/catalog")>(),
  getDiscover: vi.fn()
}));
vi.mock("../src/api/lists", async (original) => ({
  ...await original<typeof import("../src/api/lists")>(),
  getMediaList: vi.fn()
}));

function renderWithQueries(children: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>);
}

test("둘러보기 응답 전 → 안내와 함께 불러오는 중 영역 표시", () => {
  vi.mocked(getDiscover).mockReturnValue(new Promise(() => {}));
  renderWithQueries(<DiscoverScreen category="anime" onCategoryChange={vi.fn()} onOpenCatalog={vi.fn()} />);
  const announcement = screen.getByRole("status");
  expect(announcement).toHaveTextContent(ko.discover.screen.loading);
  // Beside the busy region, not inside it, where a screen reader would hold it back.
  expect(announcement.closest("[aria-busy='true']")).toBeNull();
  expect(announcement.nextElementSibling).toHaveAttribute("aria-busy", "true");
});

test("홈 리스트 응답 전 → 작품 레일 자리에 카드 틀 표시", () => {
  vi.mocked(getMediaList).mockReturnValue(new Promise(() => {}));
  const { container } = renderWithQueries(<HomeListSection section={{ key: "list", list_id: 1, limit: 12 }} onOpenCatalog={vi.fn()} onOpenWork={vi.fn()} />);
  expect(container.querySelector("section")).not.toBeNull();
  expect(container.querySelectorAll("article[aria-hidden='true']")).toHaveLength(7);
});
