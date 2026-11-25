import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { PosterCard } from "../src/components/poster/PosterCards";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { libraryRecord, workScope } from "./factories";

const rewatched = libraryRecord({ id: 3, status: "completed", scope: workScope({ playthrough: 3 }), item: { id: 30, title: "Harbor Lights" } });
const once = libraryRecord({ id: 4, status: "completed", item: { id: 40, title: "Single Visit" } });

function renderCards(showPlaythrough: boolean) {
  render(<QueryClientProvider client={new QueryClient()}>
    {[rewatched, once].map((item) => (
      <PosterCard item={item} key={item.id} showPlaythrough={showPlaythrough} preferences={defaultPreferences} quickProgress={false} showDateMetadata showStatusIcon showStatusSummary onOpen={vi.fn()} />
    ))}
  </QueryClientProvider>);
}

test("최근 기록만 → 2회차 이상인 작품에만 회차 표시", () => {
  renderCards(true);
  expect(screen.getByRole("button", { name: /^Harbor Lights: 3회차 · / })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Single Visit/ }).getAttribute("aria-label")).not.toContain("회차");
});

test("회차 표시를 켜지 않음 → 회차 표시 없음", () => {
  renderCards(false);
  expect(screen.getByRole("button", { name: /^Harbor Lights/ }).getAttribute("aria-label")).not.toContain("회차");
});
