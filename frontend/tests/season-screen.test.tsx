import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { getCatalogDetail, getCatalogStructure } from "../src/api/catalog";
import { SeasonScreen } from "../src/features/detail/SeasonScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { MediaStructure } from "../src/types/library";
import { catalogDetail, searchResult } from "./factories";

vi.mock("../src/api/catalog", async (original) => ({
  ...await original<typeof import("../src/api/catalog")>(),
  getCatalogDetail: vi.fn(), getCatalogStructure: vi.fn()
}));

const result = searchResult({ media_type: "tv", title: "가상 작품" });
const groups: MediaStructure["groups"] = [
  { id: "1", number: 1, title: "가상 작품", description: "", poster_url: "", item_count: 8 },
  { id: "2", number: 2, title: "1부: 별도 이름", description: "", poster_url: "", item_count: 10 }
];

beforeEach(() => {
  vi.mocked(getCatalogDetail).mockResolvedValue(catalogDetail());
  vi.mocked(getCatalogStructure).mockImplementation(async (_result, _signal, season = "1") => ({
    kind: "episodes", provider: "tmdb", selected_group: season, groups, related: [],
    items: [{ id: season, number: 1, title: `선택한 시즌 ${season} 에피소드`, description: "", image_url: "", external_url: "", released_at: null, duration_minutes: null, publishers: [] }]
  }));
});

function CatalogSeason() {
  const [season, setSeason] = useState("1");
  return <SeasonScreen key={season} target={{ kind: "catalog", result }} season={season} library={[]}
    preferences={defaultPreferences} onSeasonChanged={setSeason}
    onOpenCatalog={vi.fn()} onOpenDetail={vi.fn()} onRemoved={vi.fn()} />;
}

test("카탈로그 시즌 전환 → 작품 제목은 유지하고 원래 시즌명과 에피소드는 선택 시즌으로 변경", async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CatalogSeason /></QueryClientProvider>);
  expect(await screen.findByRole("heading", { name: "가상 작품", level: 1 })).toBeInTheDocument();
  await screen.findByText("선택한 시즌 1 에피소드");
  await userEvent.click(screen.getByRole("button", { name: "시즌 선택: 시즌 1" }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: "시즌 선택" })).getByRole("button", { name: "시즌 2" }));
  expect(await screen.findByText("선택한 시즌 2 에피소드")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^가상 작품$/);
  expect(screen.getByRole("button", { name: "시즌 선택: 시즌 2" })).toBeInTheDocument();
  const nameRow = screen.getByText("시즌 이름").parentElement!;
  expect(within(nameRow).getByText("1부: 별도 이름")).toBeInTheDocument();
  expect(screen.queryByText("선택한 시즌 1 에피소드")).not.toBeInTheDocument();
});
