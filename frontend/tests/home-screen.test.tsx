import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { getLibraryCounts, getLibraryHome } from "../src/api/library";
import { getMediaList } from "../src/api/lists";
import { HomeScreen } from "../src/features/home/HomeScreen";
import { t } from "../src/i18n";
import { defaultPreferences, getHomeSectionLabel } from "../src/lib/mediaDefinitions";
import type { HomeSection, LibraryCount } from "../src/types/library";
import type { MediaList } from "../src/types/lists";
import type { UserPreferences } from "../src/types/preferences";
import { libraryRecord } from "./factories";

vi.mock("../src/api/library", async (original) => ({
  ...await original<typeof import("../src/api/library")>(),
  getLibraryCounts: vi.fn(),
  getLibraryHome: vi.fn()
}));
vi.mock("../src/api/lists", async (original) => ({
  ...await original<typeof import("../src/api/lists")>(),
  getMediaList: vi.fn()
}));

const counts = (cards: number): Record<string, LibraryCount> => ({ movie: { cards, records: cards }, anime: { cards: 0, records: 0 } });

function renderHome(preferences: UserPreferences = defaultPreferences, onOpenDetail = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const home = (shown: UserPreferences) => (
    <QueryClientProvider client={client}>
      <HomeScreen onOpenCatalog={vi.fn()} onOpenDetail={onOpenDetail} onOpenDiscover={vi.fn()} onOpenWork={vi.fn()} preferences={shown} />
    </QueryClientProvider>
  );
  const { rerender } = render(home(preferences));
  return { onOpenDetail, showLayout: (shown: UserPreferences) => rerender(home(shown)) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getLibraryCounts).mockResolvedValue(counts(2));
});

test("홈 응답 전 → 섹션 이름 아래 카드 틀 표시", async () => {
  vi.mocked(getLibraryHome).mockReturnValue(new Promise(() => {}));
  renderHome();
  for (const key of ["in_progress", "planned", "recent"] as const) {
    expect(screen.getByRole("heading", { name: getHomeSectionLabel(t, key) })).toBeInTheDocument();
  }
  expect(document.querySelectorAll("article[aria-hidden='true']").length).toBe(21);
});

test("홈 응답 → 섹션마다 서버가 준 카드, 카드를 열면 그 카드의 줄도 전달", async () => {
  const ferry = libraryRecord({ id: 1, status: "in_progress", item: { id: 10, title: "Night Ferry" } });
  const orchard = libraryRecord({ id: 2, status: "planned", item: { id: 11, title: "Apple Orchard" } });
  vi.mocked(getLibraryHome).mockResolvedValue([
    { key: "in_progress", items: [ferry] },
    { key: "planned", items: [orchard] },
    { key: "recent", items: [orchard, ferry] }
  ]);
  const { onOpenDetail } = renderHome();
  // The skeleton shows the section's name too, so the cards are waited for.
  await screen.findAllByRole("button", { name: /^Night Ferry/ });
  const recent = screen.getByRole("heading", { name: getHomeSectionLabel(t, "recent") }).closest("section")!;
  // Each card's first button opens it, named by the card's title and then what the card shows.
  const openButtons = [...recent.querySelectorAll("article")].map((card) => card.querySelector("button")!);
  expect(openButtons.map((button) => button.getAttribute("aria-label")?.split(":")[0])).toEqual(["Apple Orchard", "Night Ferry"]);
  await userEvent.click(openButtons[1]);
  expect(onOpenDetail).toHaveBeenCalledWith(1, ferry);
});

test("섹션 더함 → 있던 카드는 그대로, 새 섹션만 카드 틀, 받기 실패면 다시 시도 안내", async () => {
  const ferry = libraryRecord({ id: 1, status: "in_progress", item: { id: 10, title: "Night Ferry" } });
  const inProgress = { key: "in_progress", limit: 12 } as const;
  vi.mocked(getLibraryHome).mockResolvedValue([{ key: "in_progress", items: [ferry] }]);
  const { showLayout } = renderHome({ ...defaultPreferences, home_sections: [inProgress] });
  await screen.findAllByRole("button", { name: /^Night Ferry/ });
  const added = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("홈을 불러오지 못했습니다")), 20));
  vi.mocked(getLibraryHome).mockReturnValue(added);

  showLayout({ ...defaultPreferences, home_sections: [inProgress, { key: "completed", limit: 12 }] });

  // The home asks for the layout it draws.
  expect(vi.mocked(getLibraryHome).mock.lastCall?.[0]).toEqual([inProgress, { key: "completed", limit: 12 }]);
  expect(screen.getAllByRole("button", { name: /^Night Ferry/ }).length).toBeGreaterThan(0);
  expect(screen.getByRole("heading", { name: getHomeSectionLabel(t, "completed") })).toBeInTheDocument();
  // A failed read says so with a way to try again, rather than leaving the added section to wait.
  expect(await screen.findByRole("button", { name: t("app.retry") })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: getHomeSectionLabel(t, "completed") })).toBeNull();
});

test("라이브러리 비어 있음 → 빈 안내와 리스트 섹션만 표시", async () => {
  vi.mocked(getLibraryCounts).mockResolvedValue(counts(0));
  vi.mocked(getLibraryHome).mockResolvedValue([{ key: "in_progress", items: [] }]);
  vi.mocked(getMediaList).mockReturnValue(new Promise(() => {}));
  renderHome({ ...defaultPreferences, home_sections: [{ key: "in_progress", limit: 12 }, { key: "list", list_id: 3, limit: 12 }] });
  expect(await screen.findByText(t("library.empty.title"))).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: getHomeSectionLabel(t, "in_progress") })).toBeNull();
  // The list's section stands, waiting for its list.
  expect(document.querySelectorAll("article[aria-hidden='true']").length).toBe(7);
});

test("개수가 아직 0이어도 홈에 카드가 오면 → 빈 안내 대신 섹션 표시", async () => {
  // A first work added on another device, before the counts are read again.
  vi.mocked(getLibraryCounts).mockResolvedValue(counts(0));
  const ferry = libraryRecord({ id: 1, status: "in_progress", item: { id: 10, title: "Night Ferry" } });
  vi.mocked(getLibraryHome).mockResolvedValue([{ key: "in_progress", items: [ferry] }]);
  renderHome({ ...defaultPreferences, home_sections: [{ key: "in_progress", limit: 12 }] });
  await screen.findAllByRole("button", { name: /^Night Ferry/ });
  expect(screen.queryByText(t("library.empty.title"))).toBeNull();
});

test("리스트 섹션만 둔 홈 → 기본 섹션 요청 없음", async () => {
  vi.mocked(getMediaList).mockReturnValue(new Promise(() => {}));
  renderHome({ ...defaultPreferences, home_sections: [{ key: "list", list_id: 3, limit: 12 }] });
  // By the time the counts are asked for, the home's own reads have started.
  await waitFor(() => expect(getLibraryCounts).toHaveBeenCalled());
  expect(getLibraryHome).not.toHaveBeenCalled();
});

test("개수가 0이어도 이 구성의 홈 응답 전 → 빈 안내 대신 카드 틀", async () => {
  vi.mocked(getLibraryCounts).mockResolvedValue(counts(0));
  const planned = { key: "planned", limit: 12 } as const;
  let answerHome: (sections: HomeSection[]) => void = () => {};
  vi.mocked(getLibraryHome).mockReturnValueOnce(new Promise((resolve) => { answerHome = resolve; }));
  const { showLayout } = renderHome({ ...defaultPreferences, home_sections: [planned] });
  // The zero counts have arrived and the home's read has not.
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.queryByText(t("library.empty.title"))).toBeNull();
  answerHome([{ key: "planned", items: [] }]);
  expect(await screen.findByText(t("library.empty.title"))).toBeInTheDocument();

  // The previous layout's empty answer stands in while the new one loads, but says nothing of the added section.
  vi.mocked(getLibraryHome).mockReturnValue(new Promise(() => {}));
  showLayout({ ...defaultPreferences, home_sections: [planned, { key: "recent", limit: 12 }] });
  expect(screen.queryByText(t("library.empty.title"))).toBeNull();
  expect(screen.getByRole("heading", { name: getHomeSectionLabel(t, "recent") })).toBeInTheDocument();
});

test("리스트 섹션 읽기 실패 → 다시 시도로 다시 읽어 리스트 표시", async () => {
  const weekend: MediaList = {
    id: 3, title: "주말에 볼 영화", description: "", kind: "manual", cover_url: "", cover_focus_x: 0.5, cover_focus_y: 0.5,
    has_custom_cover: false, item_count: 0, rules: null, share_path: "", items: [], created_at: "", updated_at: ""
  };
  vi.mocked(getMediaList).mockRejectedValueOnce(new Error("리스트를 불러오지 못했습니다"));
  renderHome({ ...defaultPreferences, home_sections: [{ key: "list", list_id: 3, limit: 12 }] });
  expect(await screen.findByText("리스트를 불러오지 못했습니다")).toBeInTheDocument();

  vi.mocked(getMediaList).mockResolvedValue(weekend);
  await userEvent.click(screen.getByRole("button", { name: t("app.retry") }));

  expect(await screen.findByRole("heading", { name: "주말에 볼 영화" })).toBeInTheDocument();
});
