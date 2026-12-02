import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { listMediaLists } from "../src/api/lists";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import HomeLayoutDialog from "../src/features/home/HomeLayoutDialog";
import { t } from "../src/i18n";
import type { MediaListSummary } from "../src/types/lists";

vi.mock("../src/api/lists", async (original) => ({ ...await original<typeof import("../src/api/lists")>(), listMediaLists: vi.fn() }));

const summary = (id: number, title: string): MediaListSummary => ({
  id, title, description: "", kind: "manual", cover_url: "", cover_focus_x: 0.5, cover_focus_y: 0.5, has_custom_cover: false, item_count: 3
});

test("리스트 읽기 실패 → 오류와 다시 시도, 다시 읽으면 리스트 이름과 더할 리스트", async () => {
  vi.mocked(listMediaLists)
    .mockRejectedValueOnce(new Error("리스트 서버 응답 없음"))
    .mockResolvedValueOnce([summary(5, "비 오는 날 영화"), summary(6, "겨울 애니")]);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DialogPresence>
        <HomeLayoutDialog backgroundUrl="" initialSections={[{ key: "list", list_id: 5, limit: 12 }]} onClose={() => {}} onSave={async () => {}} pending={false} />
      </DialogPresence>
    </QueryClientProvider>
  );

  expect(await screen.findByText("리스트 서버 응답 없음")).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "겨울 애니" }) === null).toBe(true);

  await userEvent.click(screen.getByRole("button", { name: t("app.retry") }));
  expect(await screen.findByRole("option", { name: "겨울 애니" })).toBeInTheDocument();
  expect(screen.getByText("비 오는 날 영화")).toBeInTheDocument();
  expect(screen.queryByText("리스트 서버 응답 없음") === null).toBe(true);
});
