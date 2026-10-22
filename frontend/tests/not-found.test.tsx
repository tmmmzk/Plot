import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { getAuthPosterManifest } from "../src/api/admin";
import { NotFoundScreen } from "../src/features/errors/NotFoundScreen";
import type { AuthPosterManifest } from "../src/types/auth";
import type { LibraryRecord } from "../src/types/library";
import { libraryRecord } from "./factories";

vi.mock("../src/api/admin", () => ({ getAuthPosterManifest: vi.fn() }));

const work = (id: number, score: number | null = null, title = `라이브러리 ${id}`) => libraryRecord({
  id, score, item: { id, title, source: { provider: "tmdb", id: String(id), url: "" }, images: { poster: { url: `/images/media/${id}/poster/revision` } } }
});
const catalogPoster = (id: number, media_type: "movie" | "tv" = "movie") =>
  ({ tmdb_id: id, media_type, title: `카탈로그 ${id}`, year: 2025, image_url: `/images/auth-posters/${media_type}-${id}` });
const catalog = (...items: ReturnType<typeof catalogPoster>[]) => vi.mocked(getAuthPosterManifest).mockResolvedValue({ posters: [], registration_open: false, items } as AuthPosterManifest);

const onOpenDetail = vi.fn();
const onOpenCatalog = vi.fn();
function show(posterItems: LibraryRecord[]) {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <NotFoundScreen onBack={() => {}} onGoHome={() => {}} onOpenCatalog={onOpenCatalog} onOpenDetail={onOpenDetail} posterItems={posterItems} />
    </QueryClientProvider>
  );
  return {
    rerender: (items: LibraryRecord[]) => view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <NotFoundScreen onBack={() => {}} onGoHome={() => {}} onOpenCatalog={onOpenCatalog} onOpenDetail={onOpenDetail} posterItems={items} />
      </QueryClientProvider>
    )
  };
}
const posters = () => screen.queryAllByRole("button", { name: /상세 보기$/ });
const titles = () => posters().map((poster) => poster.getAttribute("title"));
const fail = (poster: HTMLElement) => fireEvent.error(poster.querySelector("img")!);

beforeEach(() => {
  onOpenDetail.mockReset();
  onOpenCatalog.mockReset();
  vi.mocked(getAuthPosterManifest).mockReset();
  catalog();
});

describe("404 포스터", () => {
  test("점수 있는 작품 30개 → 상위 20개 중 8개, 카탈로그 요청 없음", () => {
    show(Array.from({ length: 30 }, (_, index) => work(index + 1, index + 1)));
    expect(posters()).toHaveLength(8);
    expect(titles().every((title) => Number(title?.split(" ")[1]) >= 11)).toBe(true);
    expect(getAuthPosterManifest).not.toHaveBeenCalled();
  });

  test("모자람 → 점수 있는 작품, 라이브러리, 카탈로그 순서로 채움", async () => {
    catalog(catalogPoster(90));
    show([work(1, 9), work(2)]);
    await screen.findByTitle("카탈로그 90");
    expect(titles()).toEqual(["라이브러리 1", "라이브러리 2", "카탈로그 90"]);
  });

  test("라이브러리 포스터 → 그 작품 상세", async () => {
    show([work(1, 9)]);
    await userEvent.click(posters()[0]);
    expect(onOpenDetail).toHaveBeenCalledExactlyOnceWith(1);
  });

  test("카탈로그 포스터 → TMDB 작품으로 카탈로그", async () => {
    catalog(catalogPoster(90));
    show([]);
    await userEvent.click(await screen.findByTitle("카탈로그 90"));
    expect(onOpenCatalog.mock.calls[0][0]).toMatchObject({
      source: { provider: "tmdb", id: "90", url: "https://www.themoviedb.org/movie/90" }, media_type: "movie", progress_unit: "item"
    });
  });

  test("라이브러리에 있는 영화 → 카탈로그에서 빼고, 같은 번호 TV는 남김", async () => {
    catalog(catalogPoster(1), catalogPoster(1, "tv"));
    show([work(1)]);
    await screen.findByTitle("카탈로그 1");
    expect(posters()).toHaveLength(2);
    const sources = posters().map((poster) => poster.querySelector("img")?.getAttribute("src"));
    expect(sources).toContain("/images/auth-posters/tv-1");
    expect(sources).not.toContain("/images/auth-posters/movie-1");
  });

  test("남은 라이브러리 포스터가 있는데 이미지 실패 → 그 포스터로 대신, 카탈로그 요청 없음", () => {
    show(Array.from({ length: 9 }, (_, index) => work(index + 1, 10)));
    fail(posters()[0]);
    expect(posters()).toHaveLength(8);
    expect(getAuthPosterManifest).not.toHaveBeenCalled();
  });

  test("라이브러리 이미지 실패 → 나머지 순서는 그대로, 카탈로그로 채움", async () => {
    catalog(catalogPoster(90), catalogPoster(91));
    show(Array.from({ length: 8 }, (_, index) => work(index + 1, 10)));
    const before = titles();
    fail(posters()[0]);
    await waitFor(() => expect(posters()).toHaveLength(8));
    expect(titles().slice(0, 7)).toEqual(before.slice(1));
    expect(getAuthPosterManifest).toHaveBeenCalled();
  });

  test("카탈로그 이미지 실패 → 다른 카탈로그 포스터로", async () => {
    catalog(catalogPoster(90), catalogPoster(91));
    show(Array.from({ length: 7 }, (_, index) => work(index + 1, 10)));
    await waitFor(() => expect(posters()).toHaveLength(8));
    const failed = posters()[7].querySelector("img")!.getAttribute("src");
    fail(posters()[7]);
    await waitFor(() => expect(posters().map((poster) => poster.querySelector("img")?.getAttribute("src"))).not.toContain(failed));
    expect(posters()).toHaveLength(8);
  });

  test("제목만 바뀜 → 툴팁과 이름도 새 제목", () => {
    const view = show([work(1)]);
    view.rerender([work(1, null, "바뀐 제목")]);
    expect(posters()[0]).toHaveAttribute("title", "바뀐 제목");
    expect(posters()[0]).toHaveAccessibleName("바뀐 제목 상세 보기");
  });
});
