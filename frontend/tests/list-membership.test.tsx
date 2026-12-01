import { ko } from "../src/i18n/ko";
import { t } from "../src/i18n";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { getLibraryWorksPage } from "../src/api/library";
import { addCatalogMediaToList, addLibraryMediaToList, getMediaList, listMediaListMemberships, listMediaLists, removeMediaFromList } from "../src/api/lists";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { ToastProvider } from "../src/components/feedback/Toast";
import { AddToListDialog } from "../src/features/lists/AddToListDialog";
import { useListItemChange } from "../src/features/lists/listMembership";
import { ListsScreen } from "../src/features/lists/ListsScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { queryKeys } from "../src/lib/queryKeys";
import type { MediaList, MediaListItem } from "../src/types/lists";
import { libraryItem, libraryRecord, searchResult } from "./factories";

vi.mock("../src/api/lists");
vi.mock("../src/api/library", async (original) => ({ ...await original(), getLibraryWorksPage: vi.fn() }));

const work = libraryItem({ id: 7, title: "등대지기", source: { provider: "tmdb", id: "7", url: "" } });
const titles: Record<number, string> = { 1: "주말", 2: "여름" };
const base: Record<number, number> = { 1: 2, 2: 4 };

// What the server holds: the lists the work is in. Adds wait for the test to land them, one by one in the order sent.
let holding = new Set<number>();
let held: { listId: number; land: () => void }[] = [];
const sent: string[] = [];

const list = (id: number): MediaList => ({
  id, title: titles[id], description: "", kind: "manual", cover_url: "", cover_focus_x: 0.5, cover_focus_y: 0.5, has_custom_cover: false,
  item_count: base[id] + (holding.has(id) ? 1 : 0), rules: null, share_path: "", items: holding.has(id) ? [work as unknown as MediaListItem] : [],
  created_at: "", updated_at: ""
});
const hold = (listId: number, apply: () => void) => new Promise<MediaList>((resolve) => {
  held.push({ listId, land: () => { apply(); resolve(list(listId)); } });
});
async function land(listId: number) {
  const index = held.findIndex((call) => call.listId === listId);
  const [call] = held.splice(index, 1);
  await act(async () => call.land());
}
const settled = (client: QueryClient) => waitFor(() => expect(client.isMutating()).toBe(0));

beforeEach(() => {
  holding = new Set();
  held = [];
  sent.length = 0;
  vi.mocked(listMediaLists).mockReset().mockImplementation(async () => [list(1), list(2)]);
  vi.mocked(listMediaListMemberships).mockReset().mockImplementation(async () => [...holding]);
  vi.mocked(getMediaList).mockReset().mockImplementation(async (id) => list(id));
  vi.mocked(addLibraryMediaToList).mockReset().mockImplementation((listId) => {
    sent.push(`add:${listId}`);
    return hold(listId, () => holding.add(listId));
  });
  vi.mocked(addCatalogMediaToList).mockReset().mockImplementation((listId) => {
    sent.push(`add:${listId}`);
    return hold(listId, () => holding.add(listId));
  });
  vi.mocked(removeMediaFromList).mockReset().mockImplementation(async (listId) => {
    sent.push(`remove:${listId}`);
    holding.delete(listId);
    return list(listId);
  });
});

function Wrapper({ children, client }: { children: ReactNode; client: QueryClient }) {
  return <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
}
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });

/** The detail screen's dialog for the work, which can be closed and opened again. */
function showDialog(client = newClient()) {
  const tree = (open: boolean) => <Wrapper client={client}>
    <DialogPresence>{open && <AddToListDialog target={{ kind: "library", work }} onClose={() => {}} />}</DialogPresence>
  </Wrapper>;
  const { rerender } = render(tree(true));
  return { client, setOpen: (open: boolean) => rerender(tree(open)) };
}
const option = (title: string) => within(screen.getByRole("dialog")).getByText(title).closest("article")!;
const press = (title: string, name: string) => userEvent.click(within(option(title)).getByRole("button", { name }));
const added = (title: string) => within(option(title)).queryByText(ko.lists.add.added) !== null;

test("담기 → 답을 기다리지 않고 담김, 저장 뒤에는 서버의 작품 수", async () => {
  const { client } = showDialog();
  await screen.findByText("주말");
  await press("주말", ko.detail.catalog.add);
  expect(added("주말")).toBe(true);
  expect(within(option("주말")).getByText(t("lists.add.itemCount", { count: 2 }))).toBeInTheDocument();

  await land(1);
  await settled(client);
  expect(added("주말")).toBe(true);
  expect(within(option("주말")).getByText(t("lists.add.itemCount", { count: 3 }))).toBeInTheDocument();
});

test("담고 바로 뺀 뒤 창을 닫았다 엶 → 누른 순서대로 저장되고, 다시 연 창도 빠진 채", async () => {
  const { client, setOpen } = showDialog();
  await screen.findByText("주말");
  await press("주말", ko.detail.catalog.add);
  await press("주말", ko.lists.add.remove);
  expect(added("주말")).toBe(false);
  setOpen(false);
  await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument());
  setOpen(true);
  await within(await screen.findByRole("dialog")).findByText("주말");
  expect(added("주말")).toBe(false);
  expect(sent).toEqual(["add:1"]);

  await land(1);
  await settled(client);
  expect(sent).toEqual(["add:1", "remove:1"]);
  expect(holding.has(1)).toBe(false);
  expect(added("주말")).toBe(false);
});

test("저장 중에 창을 닫고 저장 뒤 다시 엶 → 다시 읽는 동안 추가로 보이지 않고, 읽은 뒤 담김", async () => {
  const { client, setOpen } = showDialog();
  await screen.findByText("주말");
  await press("주말", ko.detail.catalog.add);
  setOpen(false);
  await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument());
  await land(1);
  await settled(client);
  let answer = () => {};
  vi.mocked(listMediaListMemberships).mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve([...holding]); }));

  setOpen(true);
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).queryByRole("button", { name: ko.detail.catalog.add })).not.toBeInTheDocument();
  await act(async () => answer());
  await within(dialog).findByText("주말");
  expect(added("주말")).toBe(true);
});

test("저장 뒤 다시 읽는 중에 창을 닫았다 엶 → 다시 읽는 동안 추가로 보이지 않고, 읽은 뒤 담김", async () => {
  const { client, setOpen } = showDialog();
  await screen.findByText("주말");
  await press("주말", ko.detail.catalog.add);
  vi.mocked(listMediaListMemberships).mockImplementationOnce(() => new Promise(() => {}));
  await land(1);
  await waitFor(() => expect(listMediaListMemberships).toHaveBeenCalledTimes(2));
  setOpen(false);
  // Once closed, the work's lists are let go of
  await waitFor(() => expect(client.getQueryState(queryKeys.lists.libraryMemberships(7))).toBeUndefined());
  let answer = () => {};
  vi.mocked(listMediaListMemberships).mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve([...holding]); }));

  setOpen(true);
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).queryByRole("button", { name: ko.detail.catalog.add })).not.toBeInTheDocument();
  await act(async () => answer());
  await within(dialog).findByText("주말");
  expect(added("주말")).toBe(true);
});

test("두 리스트에 담고 한쪽만 먼저 저장됨 → 다시 읽은 뒤에도 둘 다 담김", async () => {
  const { client } = showDialog();
  await screen.findByText("주말");
  await press("주말", ko.detail.catalog.add);
  await press("여름", ko.detail.catalog.add);

  await land(1);
  await waitFor(() => expect(client.isMutating({ mutationKey: ["listItemChange", 1] })).toBe(0));
  expect(client.getQueryData(queryKeys.lists.libraryMemberships(7))).toEqual([1]);
  expect(added("주말")).toBe(true);
  expect(added("여름")).toBe(true);

  await land(2);
  await settled(client);
  expect([...holding]).toEqual([1, 2]);
  expect(added("주말")).toBe(true);
  expect(added("여름")).toBe(true);
});

test("두 리스트의 저장이 거의 함께 끝남 → 둘 다 반영된 읽기가 올 때까지 둘 다 담김", async () => {
  const { client } = showDialog();
  await screen.findByText("주말");
  await press("주말", ko.detail.catalog.add);
  await press("여름", ko.detail.catalog.add);
  const readings: (() => void)[] = [];
  vi.mocked(listMediaListMemberships).mockImplementation(() => new Promise((resolve) => { readings.push(() => resolve([...holding])); }));

  await land(1);
  await land(2);
  await waitFor(() => expect(readings.length).toBeGreaterThan(1));
  expect(added("주말")).toBe(true);
  expect(added("여름")).toBe(true);

  await act(async () => readings.forEach((answer) => answer()));
  await settled(client);
  expect(added("주말")).toBe(true);
  expect(added("여름")).toBe(true);
});

test("저장이 거절됨 → 알리고, 다시 읽은 서버 값으로 되돌림", async () => {
  vi.mocked(addLibraryMediaToList).mockRejectedValueOnce(new Error("리스트가 가득 참"));
  const { client } = showDialog();
  await screen.findByText("주말");
  await press("주말", ko.detail.catalog.add);
  expect(await screen.findByText("리스트가 가득 참")).toBeInTheDocument();
  await settled(client);
  expect(added("주말")).toBe(false);
});

test("저장 전에 시작된 소속 읽기가 늦게 옴 → 저장 뒤 다시 읽은 담김이 남음", async () => {
  const { client } = showDialog();
  await screen.findByText("주말");
  await press("주말", ko.detail.catalog.add);
  let answerOld = () => {};
  vi.mocked(listMediaListMemberships).mockImplementationOnce(() => new Promise((resolve) => { answerOld = () => resolve([]); }));
  act(() => { void client.refetchQueries({ queryKey: queryKeys.lists.libraryMemberships(7) }); });
  await waitFor(() => expect(listMediaListMemberships).toHaveBeenCalledTimes(2));

  await land(1);
  await settled(client);
  await act(async () => answerOld());
  expect(client.getQueryData(queryKeys.lists.libraryMemberships(7))).toEqual([1]);
  expect(added("주말")).toBe(true);
});

test("처음 읽는 리스트를 담기 전에 읽기 시작함 → 담은 뒤 다시 읽은 내용이 남음", async () => {
  const { client } = showDialog();
  await screen.findByText("주말");
  let answerOld = () => {};
  vi.mocked(getMediaList).mockImplementationOnce(() => new Promise((resolve) => { answerOld = () => resolve({ ...list(1), item_count: 2, items: [] }); }));
  await press("주말", ko.detail.catalog.add);
  const reader = renderHook(() => useQuery({ queryKey: queryKeys.lists.detail(1), queryFn: () => getMediaList(1) }), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  });
  await land(1);
  await act(async () => answerOld());
  await settled(client);
  await waitFor(() => expect(reader.result.current.data?.item_count).toBe(3));
});

test("검색에서 담는 중 → 라이브러리 작품으로 연 상세 창에도 담김", async () => {
  const client = newClient();
  const found = searchResult({ title: "등대지기", media_type: "movie", source: { provider: "tmdb", id: "7", url: "" } });
  const { result } = renderHook(() => useListItemChange(1), { wrapper: ({ children }) => <Wrapper client={client}>{children}</Wrapper> });
  act(() => result.current({ kind: "catalog", result: found }));
  showDialog(client);
  await screen.findByText("주말");
  expect(added("주말")).toBe(true);
  await land(1);
  await settled(client);
  expect(added("주말")).toBe(true);
});

test("리스트 화면에서 포스터를 누름 → 바로 눌리고, 다시 누르면 누른 순서대로 빠짐, 저장 중에도 다른 작품과 닫기는 그대로", async () => {
  vi.mocked(getLibraryWorksPage).mockResolvedValue({
    items: [libraryRecord({ id: 7, item: work }), libraryRecord({ id: 8, item: { id: 8, title: "바다 건너", source: { provider: "tmdb", id: "8", url: "" } } })],
    next_offset: null
  });
  const client = newClient();
  render(<Wrapper client={client}>
    <ListsScreen listId={1} onNavigate={() => {}} onOpenCatalog={() => {}} onOpenWork={() => {}} preferences={defaultPreferences} />
  </Wrapper>);
  await userEvent.click(await screen.findByRole("button", { name: ko.lists.items.add }));
  const poster = async (title: string) => screen.findByRole("button", { name: t("lists.items.addTitle", { title }) });
  await userEvent.click(await poster("등대지기"));
  expect(await poster("등대지기")).toHaveAttribute("aria-pressed", "true");
  expect(await poster("바다 건너")).toHaveAttribute("aria-pressed", "false");
  expect(await poster("바다 건너")).toBeEnabled();
  for (const close of screen.getAllByRole("button", { name: ko.common.dialogFrame.close })) expect(close).toBeEnabled();

  await userEvent.click(await poster("등대지기"));
  expect(await poster("등대지기")).toHaveAttribute("aria-pressed", "false");
  await land(1);
  await settled(client);
  expect(sent).toEqual(["add:1", "remove:1"]);
  expect(await poster("등대지기")).toHaveAttribute("aria-pressed", "false");
});
