import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { getItemStructure, getMediaItem, listMediaTrackings } from "../src/api/library";
import { ToastProvider } from "../src/components/feedback/Toast";
import { DetailScreen } from "../src/features/detail/DetailScreen";
import { SeasonScreen } from "../src/features/detail/SeasonScreen";
import { defaultPreferences, emptyCatalog } from "../src/lib/mediaDefinitions";
import type { MediaItem, TrackingRecord } from "../src/types/library";
import { queryKeys } from "../src/lib/queryKeys";
import { libraryItem, mediaItem, trackingRecord } from "./factories";

vi.mock("../src/api/library", async (original) => ({
  ...await original<typeof import("../src/api/library")>(),
  getItemStructure: vi.fn(), getMediaItem: vi.fn(), listMediaTrackings: vi.fn()
}));

const work = libraryItem({ title: "등대지기의 밤", images: { poster: { url: "/lighthouse.jpg" } } });

function holdRequests() {
  let answerItem!: (item: MediaItem) => void;
  let answerRecords!: (records: TrackingRecord[]) => void;
  vi.mocked(getMediaItem).mockReturnValue(new Promise((resolve) => { answerItem = resolve; }));
  vi.mocked(listMediaTrackings).mockReturnValue(new Promise((resolve) => { answerRecords = resolve; }));
  return { answerItem: (item: MediaItem) => answerItem(item), answerRecords: (records: TrackingRecord[]) => answerRecords(records) };
}

function renderScreen(page: React.ReactNode, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(<QueryClientProvider client={client}><ToastProvider>{page}</ToastProvider></QueryClientProvider>);
  return client;
}

const detail = <DetailScreen preferences={defaultPreferences} work={work} onOpenCatalog={vi.fn()} onOpenSeason={vi.fn()} onRemoved={vi.fn()} />;

beforeEach(() => {
  vi.mocked(getItemStructure).mockResolvedValue({ kind: "series", provider: "tmdb", selected_group: "", groups: [], items: [], related: [] });
});

test("상세 응답 전 → 목록의 제목과 포스터를 바로 표시하고 변경 버튼은 막음", () => {
  holdRequests();
  renderScreen(detail);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("등대지기의 밤");
  expect(screen.getByRole("img", { name: t("detail.hero.poster", { title: "등대지기의 밤" }) })).toHaveAttribute("src", "/lighthouse.jpg");
  expect(screen.getByRole("button", { name: ko.detail.catalog.addToList })).toBeDisabled();
  expect(screen.getByRole("button", { name: ko.detail.artwork.changeLabel })).toBeDisabled();
  expect(screen.getByRole("button", { name: ko.detail.records.add })).toBeDisabled();
  expect(screen.getByRole("heading", { level: 2, name: ko.detail.credits.cast })).toBeInTheDocument();
  expect(screen.queryByText(ko.detail.records.empty)).not.toBeInTheDocument();
});

test("상세와 기록 도착 → 같은 화면에서 내용과 버튼 활성화", async () => {
  const { answerItem, answerRecords } = holdRequests();
  renderScreen(detail);
  const hero = screen.getByRole("heading", { level: 1 }).closest("header");
  answerItem(mediaItem({ title: "등대지기의 밤", refreshed: false, catalog: { ...emptyCatalog, overview: { description: "등대에 남은 사람", genres: [], rating: null, source_material: null } } }));
  answerRecords([trackingRecord({ status: "completed" })]);
  expect(await screen.findByText("등대에 남은 사람")).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: t("detail.records.editRecent", { label: ko.common.librarySelectors.watchRecords }) })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 }).closest("header")).toBe(hero);
  expect(screen.getByRole("button", { name: ko.detail.catalog.addToList })).toBeEnabled();
  expect(screen.queryByRole("heading", { level: 2, name: ko.detail.credits.cast })).not.toBeInTheDocument();
});

test("상세를 열 때 새로 받은 정보 → 리스트, 타임라인, 캘린더도 다시 읽음", async () => {
  const { answerItem, answerRecords } = holdRequests();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const views = [queryKeys.lists.all, queryKeys.timeline, queryKeys.releaseEvents.all];
  for (const queryKey of views) client.setQueryData(queryKey, []);
  renderScreen(detail, client);
  answerItem(mediaItem({ refreshed: true }));
  answerRecords([]);
  await waitFor(() => { for (const queryKey of views) expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true); });
});

test("기록 없는 작품 → 응답 뒤에만 빈 기록 안내 표시", async () => {
  const { answerItem, answerRecords } = holdRequests();
  renderScreen(detail);
  answerItem(mediaItem({ refreshed: false }));
  answerRecords([]);
  expect(await screen.findByText(ko.detail.records.empty)).toBeInTheDocument();
});

test("기록 응답 실패 → 빈 기록 안내 대신 오류와 다시 시도", async () => {
  vi.mocked(getMediaItem).mockResolvedValue(mediaItem({ refreshed: false }));
  vi.mocked(listMediaTrackings).mockRejectedValueOnce(new Error("기록을 불러오지 못했습니다")).mockResolvedValueOnce([trackingRecord({ status: "completed" })]);
  renderScreen(detail);
  expect(await screen.findByText("기록을 불러오지 못했습니다")).toBeInTheDocument();
  expect(screen.queryByText(ko.detail.records.empty)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: ko.detail.records.add })).toBeDisabled();
  expect(screen.getByRole("button", { name: ko.detail.records.activity })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));
  expect(await screen.findByRole("button", { name: t("detail.records.editRecent", { label: ko.common.librarySelectors.watchRecords }) })).toBeInTheDocument();
  expect(screen.queryByText("기록을 불러오지 못했습니다")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: ko.detail.records.add })).toBeEnabled();
});

test("오프라인이라 기록을 아직 묻지 못함 → 빈 기록 안내 대신 기다림", async () => {
  onlineManager.setOnline(false);
  onTestFinished(() => onlineManager.setOnline(true));
  vi.mocked(getMediaItem).mockResolvedValue(mediaItem({ refreshed: false }));
  vi.mocked(listMediaTrackings).mockResolvedValue([]);
  renderScreen(detail);
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(screen.queryByText(ko.detail.records.empty)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: ko.detail.records.add })).toBeDisabled();
});

test("상세 응답 실패 → 미리 그린 화면 대신 오류 표시", async () => {
  vi.mocked(getMediaItem).mockRejectedValue(new Error("작품을 불러오지 못했습니다"));
  vi.mocked(listMediaTrackings).mockResolvedValue([]);
  renderScreen(detail);
  expect(await screen.findByText("작품을 불러오지 못했습니다")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { level: 1, name: "등대지기의 밤" })).not.toBeInTheDocument();
});

test("라이브러리 시즌 응답 전 → 작품 제목은 바로 표시", () => {
  holdRequests();
  vi.mocked(getItemStructure).mockReturnValue(new Promise(() => {}));
  renderScreen(<SeasonScreen target={{ kind: "library", work: libraryItem({ title: "등대지기의 밤", media_type: "tv" }) }} season="1"
    preferences={defaultPreferences} onSeasonChanged={vi.fn()} onOpenSeries={vi.fn()} onOpenCatalog={vi.fn()} onOpenDetail={vi.fn()} onRemoved={vi.fn()} />);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("등대지기의 밤");
  expect(screen.getByRole("button", { name: t("detail.season.selection", { label: t("media.seasons.number", { number: 1 }) }) })).toBeInTheDocument();
});

test("상세 읽기 실패 → 다시 시도로 다시 읽어 상세 표시", async () => {
  vi.mocked(listMediaTrackings).mockResolvedValue([]);
  vi.mocked(getMediaItem).mockRejectedValueOnce(new Error("등대 서버 응답 없음"));
  renderScreen(detail);
  expect(await screen.findByText("등대 서버 응답 없음")).toBeInTheDocument();

  vi.mocked(getMediaItem).mockResolvedValue(mediaItem({ title: "등대지기의 밤", refreshed: false, catalog: { ...emptyCatalog, overview: { description: "등대에 남은 사람", genres: [], rating: null, source_material: null } } }));
  await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));

  expect(await screen.findByText("등대에 남은 사람")).toBeInTheDocument();
  expect(screen.queryByText("등대 서버 응답 없음")).toBeNull();
});
