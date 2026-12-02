import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { ApiError } from "../src/api/client";
import { createMediaList, deleteMediaList, getMediaList, listMediaLists, saveMediaListItems, updateMediaList, uploadMediaListCover } from "../src/api/lists";
import { ToastProvider } from "../src/components/feedback/Toast";
import { ListsScreen } from "../src/features/lists/ListsScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { queryKeys } from "../src/lib/queryKeys";
import type { MediaList, MediaListItem } from "../src/types/lists";
import { libraryItem } from "./factories";

vi.mock("../src/api/lists");
// Object URLs need a real browser; a preview shows which file it is.
vi.mock("../src/components/artwork/imageProcessing", () => ({ useObjectUrl: (file?: File) => file ? `preview:${file.name}` : "" }));
// Placing the cover draws on a canvas; the dialog only needs where it ends up.
vi.mock("../src/components/artwork/ArtworkFocusStage", () => ({
  ArtworkFocusStage: ({ onSave }: { onSave: (focus: { x: number; y: number }) => void }) =>
    <button onClick={() => onSave({ x: 0.5, y: 0.5 })} type="button">위치 적용</button>
}));

const list = (overrides: Partial<MediaList> = {}): MediaList => ({
  id: 1, title: "기존", description: "", kind: "manual", cover_url: "", cover_focus_x: 0.5, cover_focus_y: 0.5, has_custom_cover: false,
  item_count: 0, rules: null, share_path: "", items: [], created_at: "", updated_at: "", ...overrides
});

const onNavigate = vi.fn();
function show(listId: number | undefined, cached: MediaList[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData(queryKeys.lists.all, cached);
  for (const item of cached) client.setQueryData(queryKeys.lists.detail(item.id), item);
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ListsScreen listId={listId} onNavigate={onNavigate} onOpenCatalog={() => {}} onOpenWork={() => {}} preferences={defaultPreferences} />
      </ToastProvider>
    </QueryClientProvider>
  );
  return client;
}
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  onNavigate.mockReset();
  vi.mocked(listMediaLists).mockResolvedValue([]);
  vi.mocked(getMediaList).mockResolvedValue(list());
});

describe("리스트 수정 중 표지 실패", () => {
  // The server trims what it saves, so the saved title is never the typed one.
  beforeEach(() => {
    let saved = list();
    vi.mocked(getMediaList).mockImplementation(async () => saved);
    vi.mocked(updateMediaList).mockImplementation(async (id, payload) => {
      saved = list({ id, title: payload.title.trim(), description: payload.description.trim() });
      return saved;
    });
    vi.mocked(uploadMediaListCover).mockRejectedValue(new Error("표지 실패"));
  });

  async function editWithCover(title: string) {
    const dialog = screen.getByRole("dialog", { name: ko.lists.metadata.edit });
    const field = within(dialog).getByLabelText(ko.lists.metadata.title);
    await userEvent.clear(field);
    await userEvent.type(field, title);
    await userEvent.upload(dialog.querySelector<HTMLInputElement>("input[type=file]")!, new File(["x"], "cover.png", { type: "image/png" }));
    await press("위치 적용");
    await press(ko.detail.artwork.save);
    await screen.findByText(t("lists.screen.partialSave", { error: "표지 실패" }));
  }

  test("첫 저장 → 정보 저장, 표지 실패 안내", async () => {
    show(1, [list()]);
    await press(ko.lists.view.edit);
    await editWithCover(" 제목 ");
    expect(updateMediaList).toHaveBeenCalledExactlyOnceWith(1, { title: " 제목 ", description: "" });
    // The screen behind the open dialog shows the trimmed title the server saved.
    expect(screen.getByRole("heading", { name: "제목", hidden: true })).toBeInTheDocument();
  });

  test("같은 입력으로 다시 저장 → 표지만 다시 보냄", async () => {
    show(1, [list()]);
    await press(ko.lists.view.edit);
    await editWithCover(" 제목 ");
    await press(ko.detail.artwork.save);
    await waitFor(() => expect(uploadMediaListCover).toHaveBeenCalledTimes(2));
    expect(updateMediaList).toHaveBeenCalledOnce();
  });

  test("입력을 고쳐 다시 저장 → 정보도 다시 보냄", async () => {
    show(1, [list()]);
    await press(ko.lists.view.edit);
    await editWithCover(" 제목 ");
    const field = screen.getByLabelText(ko.lists.metadata.title);
    await userEvent.clear(field);
    await userEvent.type(field, "바꾼 제목");
    await press(ko.detail.artwork.save);
    await waitFor(() => expect(updateMediaList).toHaveBeenCalledTimes(2));
    expect(uploadMediaListCover).toHaveBeenCalledTimes(2);
  });
});

test("리스트 만들기 → 창을 닫고 새 리스트로 이동", async () => {
  vi.mocked(createMediaList).mockResolvedValue(list({ id: 7, title: "새 리스트" }));
  show(undefined);
  await press(ko.lists.metadata.create);
  await userEvent.type(screen.getByLabelText(ko.lists.metadata.title), "새 리스트");
  await press(ko.detail.artwork.save);
  await waitFor(() => expect(onNavigate).toHaveBeenCalledExactlyOnceWith(7, { editRules: false }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("리스트 삭제 → 창을 닫고 모든 리스트로 이동", async () => {
  vi.mocked(deleteMediaList).mockResolvedValue({ ok: true });
  show(1, [list({ title: "지울 리스트" })]);
  await press(ko.lists.view.delete);
  await userEvent.click(within(screen.getByRole("dialog", { name: ko.lists.screen.deleteTitle })).getByRole("button", { name: ko.lists.view.delete }));
  await waitFor(() => expect(onNavigate).toHaveBeenCalledExactlyOnceWith());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("리스트 목록 읽기 실패 → 다시 시도로 다시 읽어 목록 표시", async () => {
  vi.mocked(listMediaLists).mockRejectedValueOnce(new Error("목록 서버 응답 없음"));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <ListsScreen listId={undefined} onNavigate={onNavigate} onOpenCatalog={() => {}} onOpenWork={() => {}} preferences={defaultPreferences} />
      </ToastProvider>
    </QueryClientProvider>
  );
  expect(await screen.findByText("목록 서버 응답 없음")).toBeInTheDocument();

  vi.mocked(listMediaLists).mockResolvedValue([list({ title: "주말에 볼 영화" })]);
  await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));

  expect(await screen.findByText("주말에 볼 영화")).toBeInTheDocument();
  expect(screen.queryByText("목록 서버 응답 없음")).toBeNull();
});

test("리스트가 없음 → 무엇을 만들 수 있는지 안내", async () => {
  show(undefined);
  expect(await screen.findByText(ko.lists.view.emptyTitle)).toBeInTheDocument();
  expect(screen.getByText(ko.lists.view.emptyDescription)).toBeInTheDocument();
});

describe("작품 관리 저장", () => {
  const titles: Record<number, string> = { 3: "등대지기", 5: "바다 건너", 7: "새벽 열차" };
  const holding = (...ids: number[]) => list({ item_count: ids.length, items: ids.map((id) => libraryItem({ id, title: titles[id] }) as unknown as MediaListItem) });
  const remove = (title: string) => press(t("lists.items.remove", { title }));

  test("빼고 저장 → 관리를 열 때의 목록을 함께 보내고, 그사이 다시 읽은 목록은 기준도 편집 내용도 바꾸지 않음", async () => {
    vi.mocked(getMediaList).mockResolvedValue(holding(3, 5));
    vi.mocked(saveMediaListItems).mockResolvedValue(holding(3));
    const client = show(1);
    await userEvent.click(await screen.findByRole("button", { name: ko.lists.view.manage }));
    await remove("바다 건너");
    vi.mocked(getMediaList).mockResolvedValue(holding(3, 5, 7));
    await act(() => client.refetchQueries({ queryKey: queryKeys.lists.detail(1) }));
    expect(screen.queryByRole("button", { name: t("lists.items.remove", { title: "바다 건너" }) })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("lists.items.remove", { title: "새벽 열차" }) })).not.toBeInTheDocument();
    await press(ko.common.artworkFocusStage.save);
    expect(saveMediaListItems).toHaveBeenCalledWith(1, [3], [3, 5]);
  });

  test("그사이 리스트가 바뀌어 거절됨 → 안내와 다시 불러오기, 누르면 지금 목록으로 다시 편집", async () => {
    vi.mocked(getMediaList).mockResolvedValue(holding(3, 5));
    vi.mocked(saveMediaListItems).mockRejectedValueOnce(Object.assign(new ApiError(ko.apiErrors.list_items_changed, 409), { code: "list_items_changed" }));
    show(1);
    await userEvent.click(await screen.findByRole("button", { name: ko.lists.view.manage }));
    await remove("바다 건너");
    await press(ko.common.artworkFocusStage.save);
    expect(await screen.findByText(ko.apiErrors.list_items_changed)).toBeInTheDocument();

    vi.mocked(getMediaList).mockResolvedValue(holding(3, 5, 7));
    await press(ko.lists.items.reload);
    await screen.findByRole("button", { name: t("lists.items.remove", { title: "새벽 열차" }) });
    expect(screen.queryByText(ko.apiErrors.list_items_changed)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ko.lists.items.reload })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: t("lists.items.remove", { title: "바다 건너" }) })).toBeInTheDocument();

    vi.mocked(saveMediaListItems).mockResolvedValue(holding(3, 5));
    await remove("새벽 열차");
    await press(ko.common.artworkFocusStage.save);
    expect(saveMediaListItems).toHaveBeenLastCalledWith(1, [3, 5], [3, 5, 7]);
  });

  test("다시 불러오는 동안 → 편집과 취소가 잠기고, 실패하면 이유를 보여 주고 편집 내용은 그대로", async () => {
    vi.mocked(getMediaList).mockResolvedValue(holding(3, 5));
    vi.mocked(saveMediaListItems).mockRejectedValueOnce(Object.assign(new ApiError(ko.apiErrors.list_items_changed, 409), { code: "list_items_changed" }));
    show(1);
    await userEvent.click(await screen.findByRole("button", { name: ko.lists.view.manage }));
    await remove("바다 건너");
    await press(ko.common.artworkFocusStage.save);
    await screen.findByText(ko.apiErrors.list_items_changed);

    let fail = () => {};
    vi.mocked(getMediaList).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(new Error("연결 끊김")); }));
    await press(ko.lists.items.reload);
    const removeFirst = screen.getByRole("button", { name: t("lists.items.remove", { title: "등대지기" }) });
    expect(removeFirst).toBeDisabled();
    expect(screen.getByRole("button", { name: ko.common.dialogConfirm.cancel })).toBeDisabled();

    await act(async () => fail());
    expect(await screen.findByText("연결 끊김")).toBeInTheDocument();
    expect(screen.getByText(ko.apiErrors.list_items_changed)).toBeInTheDocument();
    expect(removeFirst).toBeEnabled();
    expect(screen.queryByRole("button", { name: t("lists.items.remove", { title: "바다 건너" }) })).not.toBeInTheDocument();
  });
});
