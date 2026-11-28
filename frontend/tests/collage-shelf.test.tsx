import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { fillFromShelf, getShelfPage, type ShelfGroupFilter } from "../src/api/library";
import { listMediaLists } from "../src/api/lists";
import { ToastProvider } from "../src/components/feedback/Toast";
import { CollageScreen } from "../src/features/tools/CollageScreen";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { LibraryPage, ShelfFill } from "../src/types/library";
import { endInView } from "./endInView";
import { libraryRecord } from "./factories";

vi.mock("../src/api/library", async (original) => ({ ...await original(), getShelfPage: vi.fn(), fillFromShelf: vi.fn() }));
vi.mock("../src/api/lists", async (original) => ({ ...await original(), listMediaLists: vi.fn(), getMediaList: vi.fn() }));

const titles: Record<number, string> = { 1: "밤의 항구", 2: "등대지기", 3: "새벽 정류장", 4: "겨울 정원" };
const work = (id: number) => libraryRecord({ id, item: { id, title: titles[id], media_type: "anime", source: { provider: "anilist", id: String(id), url: "" } } });
const page = (ids: number[], total: number, nextOffset: number | null = null): LibraryPage => ({ items: ids.map(work), next_offset: nextOffset, total });
const groupOf = (group: ShelfGroupFilter) => "status" in group ? group.status : group.category;
let userId = 1000;

// The collage with a way to leave it, as going to another screen does.
function Host({ id }: { id: number }) {
  const [open, setOpen] = useState(true);
  return <>
    {open && <CollageScreen library={[]} locale={defaultPreferences.locale} userId={id} />}
    <button onClick={() => setOpen(false)} type="button">leave</button>
  </>;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  userId += 1;
  render(<QueryClientProvider client={client}><ToastProvider><Host id={userId} /></ToastProvider></QueryClientProvider>);
}

beforeEach(() => {
  endInView(false);
  vi.mocked(listMediaLists).mockResolvedValue([]);
  vi.mocked(getShelfPage).mockReset().mockImplementation(async (group, _sort, query) => {
    if (query) return page([], 0);
    if (groupOf(group) === "in_progress") return page([1], 1);
    if (groupOf(group) === "completed") return page([2, 3], 12, 30);
    return page([], 0);
  });
  vi.mocked(fillFromShelf).mockReset();
});

const groupHeading = (label: string) => screen.queryByRole("button", { name: new RegExp(`^${label}`) });
const placeLabel = (id: number) => t("tools.shelf.add", { title: titles[id] });
const fillButtonOf = (label: string) => within(groupHeading(label)!.parentElement!).getByRole("button", { name: ko.tools.shelf.fill });

test("상태별 → 상태마다 목록 API로 묻고, 빈 묶음은 숨기고, 개수는 서버의 전체 수", async () => {
  show();
  expect(await screen.findByRole("button", { name: placeLabel(2) })).toBeInTheDocument();
  expect(groupHeading(ko.media.statuses.completed)).toHaveTextContent("12");
  expect(groupHeading(ko.media.statuses.inProgress)).toHaveTextContent("1");
  expect(groupHeading(ko.media.statuses.planned)).toBeNull();
  expect(getShelfPage).toHaveBeenCalledWith({ status: "completed" }, "score", "", defaultPreferences.locale, 0, expect.anything());
});

test("검색 → 묶음마다 그 제목으로 다시 묻고, 모두 없으면 일치하는 작품이 없다는 안내", async () => {
  show();
  await screen.findByRole("button", { name: placeLabel(2) });
  await userEvent.type(screen.getByRole("searchbox", { name: ko.tools.shelf.search }), "항구");
  expect(await screen.findByText(ko.tools.shelf.noMatches)).toBeInTheDocument();
  expect(getShelfPage).toHaveBeenCalledWith({ status: "completed" }, "score", "항구", defaultPreferences.locale, 0, expect.anything());
});

test("채우기 → 판의 작품과 빈 칸 수를 보내고, 받은 작품으로 채우고, 못 넣은 수를 안내", async () => {
  vi.mocked(fillFromShelf).mockResolvedValue({ items: [work(2), work(3)], total: 5 } satisfies ShelfFill);
  show();
  await userEvent.click(await screen.findByRole("button", { name: placeLabel(1) }));
  await userEvent.click(fillButtonOf(ko.media.statuses.completed));

  expect(fillFromShelf).toHaveBeenCalledWith({ status: "completed" }, "score", "", defaultPreferences.locale, ["anilist:anime:1"], 15);
  expect(await screen.findByText(t("tools.collage.partiallyFilled", { total: 5, added: 2 }))).toBeInTheDocument();
  // The shelf card and the board cell both take it off now.
  expect(screen.getAllByRole("button", { name: t("lists.items.remove", { title: titles[3] }) }).length).toBeGreaterThan(0);
});

test("채우는 동안 판이 바뀜 → 받은 작품은 버리고, 그동안 다른 채우기는 잠김", async () => {
  let answer = () => {};
  vi.mocked(fillFromShelf).mockImplementation(() => new Promise((resolve) => { answer = () => resolve({ items: [work(2), work(3)], total: 2 }); }));
  show();
  await screen.findByRole("button", { name: placeLabel(1) });
  await userEvent.click(fillButtonOf(ko.media.statuses.completed));
  expect(fillButtonOf(ko.media.statuses.inProgress)).toBeDisabled();

  await userEvent.click(screen.getByRole("button", { name: placeLabel(1) }));
  await act(async () => answer());
  await waitFor(() => expect(fillButtonOf(ko.media.statuses.inProgress)).toBeEnabled());
  expect(screen.getByRole("button", { name: placeLabel(2) })).toBeInTheDocument();
  expect(screen.queryByText(t("tools.collage.filled", { added: 2 }))).toBeNull();
});

test("묶음 끝이 보임 → 그 묶음의 다음 페이지", async () => {
  const scrollToEnd = endInView(false);
  show();
  await screen.findByRole("button", { name: placeLabel(2) });
  vi.mocked(getShelfPage).mockResolvedValueOnce(page([4], 12));
  scrollToEnd();
  expect(await screen.findByRole("button", { name: placeLabel(4) })).toBeInTheDocument();
  expect(getShelfPage).toHaveBeenCalledWith({ status: "completed" }, "score", "", defaultPreferences.locale, 30, expect.anything());
});

test("정렬을 바꾸고 새 작품을 기다리는 동안 → 보이는 목록과 다른 조건이라 채우기 잠김", async () => {
  show();
  await screen.findByRole("button", { name: placeLabel(2) });
  vi.mocked(getShelfPage).mockImplementation(() => new Promise(() => {}));
  await userEvent.selectOptions(screen.getByRole("combobox", { name: ko.tools.shelf.sort }), "recent");
  expect(fillButtonOf(ko.media.statuses.completed)).toBeDisabled();
});

test("채우는 동안 화면을 떠남 → 늦게 온 결과로 채웠다고 알리지 않음", async () => {
  let answer = () => {};
  vi.mocked(fillFromShelf).mockImplementation(() => new Promise((resolve) => { answer = () => resolve({ items: [work(2)], total: 1 }); }));
  show();
  await screen.findByRole("button", { name: placeLabel(1) });
  await userEvent.click(fillButtonOf(ko.media.statuses.completed));
  await userEvent.click(screen.getByRole("button", { name: "leave" }));
  await act(async () => answer());
  expect(screen.queryByText(t("tools.collage.filled", { added: 1 }))).toBeNull();
});

test("채우다 실패했는데 그사이 화면을 떠남 → 다른 화면에 오류를 띄우지 않음", async () => {
  let fail = () => {};
  vi.mocked(fillFromShelf).mockImplementation(() => new Promise((_resolve, reject) => { fail = () => reject(new Error("채우기 실패")); }));
  show();
  await screen.findByRole("button", { name: placeLabel(1) });
  await userEvent.click(fillButtonOf(ko.media.statuses.completed));
  await userEvent.click(screen.getByRole("button", { name: "leave" }));
  await act(async () => fail());
  expect(screen.queryByText("채우기 실패")).toBeNull();
});

test("제공처 없이 복원돼 같은 키를 쓰는 작품들 → 선반에 한 번만", async () => {
  const restored = (id: number) => libraryRecord({ id, item: { id, title: `복원 ${id}`, media_type: "book", source: { provider: "", id: "", url: "" } } });
  vi.mocked(getShelfPage).mockImplementation(async (group) => groupOf(group) === "completed"
    ? { items: [restored(8), restored(9)], next_offset: null, total: 2 }
    : page([], 0));
  show();
  expect(await screen.findByRole("button", { name: t("tools.shelf.add", { title: "복원 8" }) })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: t("tools.shelf.add", { title: "복원 9" }) })).toBeNull();
});
