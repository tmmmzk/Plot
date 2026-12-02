import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { addToLibrary, createPlaythrough, createSeasonTracking, updateItemCategory, updateTracking } from "../src/api/library";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { ToastProvider } from "../src/components/feedback/Toast";
import { AddTrackingDialog, TrackingEditDialog } from "../src/features/tracking/TrackingDialogs";
import { defaultPreferences as preferences } from "../src/lib/mediaDefinitions";
import type { MediaItem, TrackingChange, TrackingRecord } from "../src/types/library";
import { libraryRecord, mediaItem, searchResult, trackingRecord, workScope } from "./factories";

vi.mock("../src/api/library", async (original) => ({
  ...await original<typeof import("../src/api/library")>(),
  addToLibrary: vi.fn(), createPlaythrough: vi.fn(), createSeasonTracking: vi.fn(), updateItemCategory: vi.fn(), updateTracking: vi.fn()
}));

const change: TrackingChange = { media_id: 2, entry_id: 2, trackings: [], library: [], synced_season_count: 0 };
// A book read once to its last page.
const book = (classification: Partial<MediaItem["classification"]> = {}) =>
  mediaItem({ id: 2, media_type: "book", progress_unit: "page", classification: { automatic: "book", override: null, effective: "book", ...classification } });
const finishedBook = trackingRecord({ id: 2, status: "completed", progress: { value: 300, total: 300, unit: "page" } });
const tvSeries = mediaItem({ id: 2, media_type: "tv", progress_unit: "episode" });

beforeEach(() => {
  vi.mocked(updateTracking).mockResolvedValue(change);
  vi.mocked(updateItemCategory).mockResolvedValue({ item: book(), library: [] });
  vi.mocked(createPlaythrough).mockResolvedValue({ ...change, entry_id: 3 });
  vi.mocked(createSeasonTracking).mockResolvedValue(change);
});

function show(dialog: ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider><DialogPresence>{dialog}</DialogPresence></ToastProvider>
    </QueryClientProvider>
  );
}
const edit = (record: TrackingRecord | null, item = book(), props: Partial<Parameters<typeof TrackingEditDialog>[0]> = {}) =>
  show(<TrackingEditDialog item={item} onClose={() => {}} onDeleted={() => {}} preferences={preferences} record={record} {...props} />);
const typeScore = async (score: string) => {
  await userEvent.clear(screen.getByLabelText(ko.tracking.form.score));
  await userEvent.type(screen.getByLabelText(ko.tracking.form.score), score);
};
const chooseCategory = (value: string) => userEvent.selectOptions(screen.getByLabelText(ko.detail.metadata.category), value);
const save = () => userEvent.click(screen.getByRole("button", { name: ko.common.artworkFocusStage.save }));
// The patch the last record save sent.
const sentRecord = () => vi.mocked(updateTracking).mock.lastCall?.[1];

describe("기록 수정", () => {
  const watched = trackingRecord({
    id: 1, score: 9, progress: { value: 1, total: 1, unit: "item" },
    dates: { started: { date: "2026-05-01", unknown: false }, finished: { date: "2026-05-02", unknown: false } }
  });
  const movie = mediaItem({ id: 1 });

  test("점수만 바꿈 → 점수/날짜/진행만 저장", async () => {
    edit(watched, movie);
    await typeScore("9.5");
    await save();
    await waitFor(() => expect(updateTracking).toHaveBeenCalledOnce());
    expect(updateTracking).toHaveBeenCalledWith(1, expect.objectContaining({
      score: 9.5, dates: { started: { date: "2026-05-01" }, finished: { date: "2026-05-02" } }, progress: { value: 1, total: 1 }
    }));
  });

  test("완료일만 있는 기록을 진행 중으로 → 완료일보다 늦은 오늘을 시작일로 채우지 않음", async () => {
    edit(trackingRecord({ id: 2, status: "completed", dates: { started: null, finished: { date: "2026-05-02", unknown: false } } }));
    await userEvent.selectOptions(screen.getByLabelText(ko.tracking.form.status), "in_progress");
    expect(screen.getByLabelText(ko.tracking.form.startedOn)).toHaveValue("");
    await save();
    await waitFor(() => expect(updateTracking).toHaveBeenCalledOnce());
    expect(sentRecord()).toEqual(expect.objectContaining({ status: "in_progress", dates: { started: null, finished: { date: "2026-05-02" } } }));
  });

  test("점수만 바꿈 → 회차/카테고리는 보내지 않음", async () => {
    edit(watched, movie);
    await typeScore("9.5");
    await save();
    await waitFor(() => expect(updateTracking).toHaveBeenCalledOnce());
    expect(sentRecord()).not.toHaveProperty("repeats");
    expect(sentRecord()).not.toHaveProperty("library_category_override");
    expect(updateItemCategory).not.toHaveBeenCalled();
  });

  test("카테고리만 바꿈 → 작품 분류만 저장", async () => {
    edit(finishedBook);
    await chooseCategory("manga");
    await save();
    await waitFor(() => expect(updateItemCategory).toHaveBeenCalledExactlyOnceWith(2, "manga"));
    expect(updateTracking).not.toHaveBeenCalled();
  });

  test("기록 저장 뒤 분류 실패 → 창을 열어 두고, 다시 저장하면 분류만", async () => {
    const onClose = vi.fn();
    vi.mocked(updateItemCategory).mockRejectedValueOnce(new Error("분류 서버 응답 없음"));
    edit(finishedBook, book(), { onClose });
    await chooseCategory("manga");
    await typeScore("7");
    await save();
    expect(await screen.findByText(t("tracking.edit.categorySaveFailed", { error: "분류 서버 응답 없음" }))).toBeInTheDocument();
    expect(screen.getByLabelText(ko.detail.metadata.category)).toHaveValue("manga");

    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(updateTracking).toHaveBeenCalledOnce();
    expect(updateItemCategory).toHaveBeenCalledTimes(2);
  });

  test("저장 중 → 입력 칸을 막아 둠", async () => {
    vi.mocked(updateTracking).mockReturnValueOnce(new Promise(() => {}));
    edit(finishedBook);
    await typeScore("7");
    await save();
    await waitFor(() => expect(updateTracking).toHaveBeenCalledOnce());
    for (const label of [ko.detail.metadata.category, ko.tracking.form.status, ko.tracking.form.score, ko.tracking.form.startedOn, ko.tracking.form.notes]) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
  });

  test("기록 저장 거절 → 분류는 바꾸지 않음", async () => {
    vi.mocked(updateTracking).mockRejectedValue(new Error("날짜는 날짜 하나 또는 모름 중 하나로 보내야 합니다"));
    edit(finishedBook);
    await chooseCategory("manga");
    await typeScore("7");
    await save();
    expect(await screen.findByText("날짜는 날짜 하나 또는 모름 중 하나로 보내야 합니다")).toBeInTheDocument();
    expect(updateItemCategory).not.toHaveBeenCalled();
  });

  test.each([
    ["자동 분류를 같은 값으로 고정", "book", null, "book"],
    ["지정 분류를 자동으로", null, "book", ""]
  ] as const)("%s → %o 저장", async (_, saved, override, chosen) => {
    edit(finishedBook, book({ override }));
    await chooseCategory(chosen);
    await save();
    await waitFor(() => expect(updateItemCategory).toHaveBeenCalledExactlyOnceWith(2, saved));
    expect(updateTracking).not.toHaveBeenCalled();
  });

  test("시즌을 세는 시리즈 → 시즌/회차 없이 진행은 읽기 전용", async () => {
    const series = trackingRecord({
      progress: { value: 12, total: 36, unit: "episode" },
      scope: workScope({ kind: "season_group", counts_seasons: true })
    });
    edit(series, tvSeries);
    expect(screen.queryByLabelText(ko.tracking.form.playthrough)).toBeNull();
    expect(screen.queryByLabelText(ko.tracking.form.season)).toBeNull();
    expect(screen.getByLabelText(ko.tracking.form.currentProgress)).toHaveAttribute("readonly");
    expect(screen.getByLabelText(ko.tracking.form.totalProgress)).toHaveAttribute("readonly");
    await typeScore("8");
    await save();
    await waitFor(() => expect(updateTracking).toHaveBeenCalledOnce());
    expect(sentRecord()).not.toHaveProperty("playthrough");
    expect(sentRecord()).not.toHaveProperty("repeats");
  });

  test("자기 진행도를 지키는 시리즈 → 진행을 고칠 수 있고 회차는 없음", () => {
    edit(trackingRecord({ progress: { value: 3, total: 20, unit: "episode" }, scope: workScope({ counts_seasons: false }) }), tvSeries);
    expect(screen.queryByLabelText(ko.tracking.form.playthrough)).toBeNull();
    expect(screen.getByLabelText(ko.tracking.form.currentProgress)).not.toHaveAttribute("readonly");
  });

  test.each([[0, "스페셜"], [2, "시즌 2"]])("시즌 %i 기록 → %s, 회차와 진행 표시", (season_number, label) => {
    edit(trackingRecord({ scope: workScope({ kind: "season", season_number, playthrough: 2, parent_id: 1 }) }), tvSeries);
    expect(screen.getByLabelText(ko.tracking.form.season)).toHaveValue(label);
    expect(screen.getByLabelText(ko.tracking.form.playthrough)).toHaveValue(2);
    expect(screen.getByLabelText(ko.tracking.form.currentProgress)).not.toHaveAttribute("readonly");
  });
});

describe("기록 추가", () => {
  test("시즌 화면 첫 기록 → 시즌 회차 수를 전체 진행량으로", async () => {
    edit(null, tvSeries, { createNew: true, initialTotal: 8, parentEntryId: 1, seasonNumber: 2 });
    await save();
    await waitFor(() => expect(createSeasonTracking).toHaveBeenCalledOnce());
    expect(vi.mocked(createSeasonTracking).mock.calls[0].slice(0, 2)).toEqual([1, 2]);
    expect(vi.mocked(createSeasonTracking).mock.calls[0][2].progress).toEqual({ value: 0, total: 8 });
  });

  test("새 회차 → 계획됨으로, 회차 번호는 보내지 않음", async () => {
    edit(finishedBook, book(), { createNew: true });
    await save();
    await waitFor(() => expect(createPlaythrough).toHaveBeenCalledOnce());
    const [entryId, payload] = vi.mocked(createPlaythrough).mock.calls[0];
    expect(entryId).toBe(2);
    expect(payload.status).toBe("planned");
    expect(payload).not.toHaveProperty("repeats");
    expect(payload).not.toHaveProperty("playthrough");
  });

  test("카테고리 안 바꿈 → 작품 분류 저장 안 함", async () => {
    edit(finishedBook, book(), { createNew: true });
    await save();
    await waitFor(() => expect(createPlaythrough).toHaveBeenCalledOnce());
    expect(updateItemCategory).not.toHaveBeenCalled();
  });

  test("새 회차 뒤 분류 실패 → 다시 저장은 회차를 또 만들지 않고 만든 회차를 고침", async () => {
    const onClose = vi.fn();
    vi.mocked(updateItemCategory).mockRejectedValueOnce(new Error("분류 서버 응답 없음"));
    edit(finishedBook, book(), { createNew: true, onClose });
    await chooseCategory("manga");
    await save();
    expect(await screen.findByText(t("tracking.edit.categorySaveFailed", { error: "분류 서버 응답 없음" }))).toBeInTheDocument();

    await typeScore("8");
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(createPlaythrough).toHaveBeenCalledOnce();
    expect(updateTracking).toHaveBeenCalledExactlyOnceWith(3, expect.objectContaining({ score: 8 }));
    expect(updateItemCategory).toHaveBeenCalledTimes(2);
  });

  test("새 회차 뒤 분류 실패 → 서버가 정한 값을 보여 주고, 다시 저장은 분류만", async () => {
    const onClose = vi.fn();
    // The second reading is of the revised edition, which the server counts at 320 pages.
    const revised = trackingRecord({ id: 3, status: "planned", progress: { value: 0, total: 320, unit: "page" }, scope: workScope({ playthrough: 2 }) });
    vi.mocked(createPlaythrough).mockResolvedValueOnce({ ...change, entry_id: 3, trackings: [finishedBook, revised] });
    vi.mocked(updateItemCategory).mockRejectedValueOnce(new Error("분류 서버 응답 없음"));
    edit(finishedBook, book(), { createNew: true, onClose });
    await chooseCategory("manga");
    await save();
    await screen.findByText(t("tracking.edit.categorySaveFailed", { error: "분류 서버 응답 없음" }));
    expect(screen.getByLabelText(ko.tracking.form.totalProgress)).toHaveValue(320);
    expect(screen.getByLabelText(ko.detail.metadata.category)).toHaveValue("manga");

    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(updateTracking).not.toHaveBeenCalled();
  });

  test("새 회차 뒤 분류 실패 → 닫을 때는 이미 만든 기록이 아니라 남은 변경을 알림", async () => {
    vi.mocked(updateItemCategory).mockRejectedValueOnce(new Error("분류 서버 응답 없음"));
    edit(finishedBook, book(), { createNew: true });
    await chooseCategory("manga");
    await save();
    await screen.findByText(t("tracking.edit.categorySaveFailed", { error: "분류 서버 응답 없음" }));

    await userEvent.click(screen.getAllByRole("button", { name: ko.common.dialogFrame.close })[0]);
    const question = await screen.findByRole("alertdialog");
    expect(within(question).getByText(ko.tracking.edit.unsaved)).toBeInTheDocument();
    expect(within(question).queryByText(ko.tracking.edit.unsavedNew)).toBeNull();
  });

  test("시리즈에서 시즌 고른 첫 기록 저장 중 → 시즌은 바꿀 수 없음", async () => {
    vi.mocked(createSeasonTracking).mockReturnValueOnce(new Promise(() => {}));
    const seasonOptions = [
      { number: 1, title: "시즌 1", total: 8, nextPlaythrough: 1 },
      { number: 2, title: "시즌 2", total: 10, nextPlaythrough: 1 }
    ];
    edit(null, tvSeries, { createNew: true, parentEntryId: 1, seasonOptions });
    expect(screen.getByLabelText(ko.tracking.form.season)).toBeEnabled();
    await save();
    await waitFor(() => expect(createSeasonTracking).toHaveBeenCalledOnce());
    expect(screen.getByLabelText(ko.tracking.form.season)).toBeDisabled();
  });

  test("카테고리 바꿈 → 작품 분류도 저장", async () => {
    edit(finishedBook, book(), { createNew: true });
    await chooseCategory("manga");
    await save();
    await waitFor(() => expect(updateItemCategory).toHaveBeenCalledExactlyOnceWith(2, "manga"));
  });
});

describe("라이브러리에 추가", () => {
  const added = libraryRecord({ id: 4, item: { id: 2 } });
  const onAdded = vi.fn();
  const addResult = (result: ReturnType<typeof searchResult>) => {
    vi.mocked(addToLibrary).mockResolvedValue({ ...change, entry_id: 4, item: book(), library: [added] });
    show(<AddTrackingDialog onAdded={onAdded} onClose={() => {}} preferences={preferences} result={result} />);
  };
  const sent = () => vi.mocked(addToLibrary).mock.calls[0][0];
  // A YES24 book its provider files as manga.
  const classified = searchResult({
    media_type: "book", title: "분류된 책", release_year: 2026, source: { provider: "yes24", id: "100", url: "" },
    classification: { automatic: "manga", basis: "goodsType" }
  });

  test("자동 분류된 작품 → 지정 분류 null", async () => {
    addResult(classified);
    await save();
    await waitFor(() => expect(addToLibrary).toHaveBeenCalledOnce());
    expect(sent().library_category_override).toBeNull();
  });

  test("작품 → 식별에 필요한 값만, 분류/회차는 보내지 않음", async () => {
    addResult(classified);
    await save();
    await waitFor(() => expect(addToLibrary).toHaveBeenCalledOnce());
    expect(sent().item).toEqual({ source: { provider: "yes24", id: "100", url: "" }, media_type: "book", title: "분류된 책", release_year: 2026, images: { poster: { url: "" } } });
    for (const field of ["classification", "repeats", "playthrough"]) expect(sent()).not.toHaveProperty(field);
  });

  test("추가 → 새 라이브러리 줄 넘김", async () => {
    addResult(classified);
    await save();
    await waitFor(() => expect(onAdded).toHaveBeenCalledExactlyOnceWith(added));
  });

  test("분류 미상 + 연 탭 → 그 탭을 지정 분류로", async () => {
    addResult(searchResult({ media_type: "book", classification: { automatic: "book", basis: "unknown" }, context_category: "manga" }));
    await save();
    await waitFor(() => expect(addToLibrary).toHaveBeenCalledOnce());
    expect(sent().library_category_override).toBe("manga");
  });
});

test("시작과 종료 날짜의 미상 → 어느 날짜의 것인지 이름으로 구분", () => {
  edit(finishedBook);
  expect(screen.getByRole("checkbox", { name: `${ko.tracking.form.startedOn} 미상` })).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: `${ko.tracking.form.finishedOn} 미상` })).toBeInTheDocument();
});
