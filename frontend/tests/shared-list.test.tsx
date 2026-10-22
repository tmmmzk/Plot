import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { apiFetch } from "../src/api/client";
import SharedListScreen from "../src/features/lists/SharedListScreen";

vi.mock("../src/api/client", () => ({ apiFetch: vi.fn() }));

test("공유 목록 → 원래 종류 대신 지정한 카테고리 표시", async () => {
  // A book its owner files as manga.
  vi.mocked(apiFetch).mockResolvedValue({
    title: "주말에 볼 것", description: "", shared_by: "목록 주인",
    items: [{ title: "만화로 지정한 책", media_type: "book", release_year: 2026, images: { poster: { url: "" } }, classification: { automatic: "book", override: "manga", effective: "manga" } }]
  });
  render(<QueryClientProvider client={new QueryClient()}><SharedListScreen token="test-share" /></QueryClientProvider>);
  expect(await screen.findByText("만화 · 2026")).toBeInTheDocument();
  expect(screen.queryByText(/도서/)).not.toBeInTheDocument();
});
