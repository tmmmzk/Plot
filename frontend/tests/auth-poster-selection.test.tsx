import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";

import { listAuthPosters, listRankedAuthPosters, searchAuthPosters } from "../src/api/admin";
import { ToastProvider } from "../src/components/feedback/Toast";
import AuthPosterSettings, { AuthPosterSelectionPile } from "../src/features/settings/admin/AuthPosterSettings";
import type { AuthPoster } from "../src/types/auth";

vi.mock("../src/api/admin");

const poster = (id: number): AuthPoster => ({ tmdb_id: id, media_type: "movie", title: `영화 ${id}`, year: null, poster_path: "", image_url: "" });

function Pile() {
  const [posters, setPosters] = useState([1, 2, 3].map(poster));
  return <AuthPosterSelectionPile onRemove={(removed) => setPosters((items) => items.filter((item) => item !== removed))} posters={posters} />;
}
const removeButton = (id: number) => screen.getByRole("button", { name: `영화 ${id} (영화) 선택 해제` });

test("포스터 빼기 → 다음, 없으면 앞, 다 빼면 목록에 포커스", async () => {
  render(<Pile />);
  await userEvent.click(removeButton(2));
  expect(removeButton(3)).toHaveFocus();
  await userEvent.click(removeButton(3));
  expect(removeButton(1)).toHaveFocus();
  await userEvent.click(removeButton(1));
  expect(screen.getByRole("list")).toHaveFocus();
});

test("포스터 선택 → 검색창 아래 인기 순위, 검색하면 결과, 검색어 지우면 다시 인기 순위", async () => {
  vi.mocked(listAuthPosters).mockResolvedValue([]);
  vi.mocked(listRankedAuthPosters).mockResolvedValue([poster(1), poster(2)]);
  vi.mocked(searchAuthPosters).mockResolvedValue([poster(9)]);
  render(<QueryClientProvider client={new QueryClient()}><ToastProvider><AuthPosterSettings /></ToastProvider></QueryClientProvider>);
  await userEvent.click(await screen.findByRole("button", { name: "관리" }));
  await userEvent.click(screen.getByRole("button", { name: "포스터 선택" }));

  expect(await screen.findByText("인기 순위")).toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "포스터 선택 방식" })).toBeNull();
  expect(screen.getByRole("button", { name: "전체 선택" })).toBeInTheDocument();

  await userEvent.type(screen.getByLabelText("작품 제목"), "영화{Enter}");
  expect(await screen.findByText("검색 결과")).toBeInTheDocument();
  expect(screen.queryByText("인기 순위")).toBeNull();
  expect(screen.queryByRole("button", { name: "전체 선택" })).toBeNull();

  await userEvent.clear(screen.getByLabelText("작품 제목"));
  expect(await screen.findByText("인기 순위")).toBeInTheDocument();
  expect(vi.mocked(listRankedAuthPosters).mock.calls.length).toBe(1);
});
