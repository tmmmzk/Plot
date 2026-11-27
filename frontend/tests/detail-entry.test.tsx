import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { ApiError } from "../src/api/client";
import { getLibraryRecordAt, lookupLibraryRecord } from "../src/api/library";
import type { Screen } from "../src/app/routing";
import { rememberRecordAddress, screenAddress, useCatalogEntry, useDetailEntry } from "../src/app/useDetailEntry";
import { queryKeys } from "../src/lib/queryKeys";
import { libraryRecord, searchResult } from "./factories";

vi.mock("../src/api/library", async (original) => ({
  ...await original<typeof import("../src/api/library")>(),
  getLibraryRecordAt: vi.fn(),
  lookupLibraryRecord: vi.fn()
}));

let client: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  // Answers stay fresh for a while, as the app keeps them.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
});
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const resolve = (screen: Screen) => renderHook(() => useDetailEntry(client, screen), { wrapper });

// A TV work filed as anime, at its new address after giving up "harbor".
const harbor = libraryRecord({ id: 3, item: { id: 30, slug: "harbor-2020", media_type: "tv", classification: { automatic: "tv", override: "anime", effective: "anime" } } });

test("화면 → 서버에 물을 주소", () => {
  expect(screenAddress({ kind: "detail", category: "anime", slug: "harbor" })).toEqual({ category: "anime", slug: "harbor", season: false });
  expect(screenAddress({ kind: "season", season: "2", target: { kind: "library", category: "anime", slug: "harbor" } })).toEqual({ category: "anime", slug: "harbor", season: true });
  expect(screenAddress({ kind: "detail", entryId: 11 })).toEqual({ entryId: 11 });
  expect(screenAddress({ kind: "season", season: "2", target: { kind: "catalog", result: searchResult({ media_type: "tv" }) } })).toBeUndefined();
  expect(screenAddress({ kind: "home" })).toBeUndefined();
});

test("옛 주소의 답 → 그 기록, 작품의 지금 주소도 같은 기록으로 기억", async () => {
  vi.mocked(getLibraryRecordAt).mockResolvedValue(harbor);
  const { result } = resolve({ kind: "detail", category: "tv", slug: "harbor" });
  await waitFor(() => expect(result.current.entry).toEqual(harbor));
  // The redirect to the right address then draws at once, for the work and its seasons.
  expect(client.getQueryData(queryKeys.library.address({ category: "anime", slug: "harbor-2020", season: false }))).toEqual(harbor);
  expect(client.getQueryData(queryKeys.library.address({ category: "anime", slug: "harbor-2020", season: true }))).toEqual(harbor);
});

test("카드로 연 작품 → 그 카드의 줄로 바로 그리고 뒤에서 다시 확인", async () => {
  // Another tab moved the work since the card was drawn; the server's answer takes its place.
  const moved = { ...harbor, item: { ...harbor.item, classification: { automatic: "tv", override: null, effective: "tv" } } } as typeof harbor;
  vi.mocked(getLibraryRecordAt).mockResolvedValue(moved);
  rememberRecordAddress(client, harbor);
  const { result } = resolve({ kind: "detail", category: "anime", slug: "harbor-2020" });
  expect(result.current.entry).toEqual(harbor);
  await waitFor(() => expect(result.current.entry).toEqual(moved));
});

test.each([
  ["지운 작품의 주소를 다시 엶 → 남은 줄 대신 찾을 수 없음", 404, true],
  ["카드로 연 작품의 확인이 실패 → 카드 줄 대신 다시 시도", 503, false]
])("%s", async (_, status, missing) => {
  rememberRecordAddress(client, harbor);
  vi.mocked(getLibraryRecordAt).mockRejectedValue(new ApiError("작품을 확인하지 못했습니다", status));
  const { result } = resolve({ kind: "detail", category: "anime", slug: "harbor-2020" });
  await waitFor(() => expect(result.current.entry).toBeUndefined());
  expect(result.current.missing).toBe(missing);
  expect(result.current.error !== null).toBe(!missing);
});

test("서버가 없다고 함 → 찾을 수 없음, 그 밖의 실패 → 다시 시도", async () => {
  vi.mocked(getLibraryRecordAt).mockRejectedValueOnce(new ApiError("라이브러리에서 작품을 찾지 못했습니다", 404));
  const missing = resolve({ kind: "detail", category: "anime", slug: "nowhere" });
  await waitFor(() => expect(missing.result.current.missing).toBe(true));
  expect(missing.result.current.error).toBeNull();

  vi.mocked(getLibraryRecordAt).mockRejectedValueOnce(new ApiError("서버에 연결하지 못했습니다", 503));
  const failed = resolve({ kind: "detail", category: "anime", slug: "elsewhere" });
  await waitFor(() => expect(failed.result.current.error).not.toBeNull());
  expect(failed.result.current.missing).toBe(false);
});

describe("제공처 작품", () => {
  const catalog = (result = searchResult({ media_type: "tv", source: { provider: "tmdb", id: "30", url: "" } })): Screen => ({ kind: "catalog", result });
  const ask = (screen: Screen) => renderHook(() => useCatalogEntry(client, screen), { wrapper });

  test("라이브러리에 있음 → 그 기록, 작품 주소도 그 기록으로 기억", async () => {
    vi.mocked(lookupLibraryRecord).mockResolvedValue(harbor);
    const { result } = ask(catalog());
    expect(result.current.looking).toBe(true);
    await waitFor(() => expect(result.current.entry).toEqual(harbor));
    // Its library page, which the catalog page then moves to, draws at once.
    expect(client.getQueryData(queryKeys.library.address({ category: "anime", slug: "harbor-2020", season: false }))).toEqual(harbor);
  });

  test("라이브러리에 없음 → 묻기를 마치고 제공처 화면", async () => {
    vi.mocked(lookupLibraryRecord).mockResolvedValue(null);
    const { result } = ask(catalog());
    await waitFor(() => expect(result.current.looking).toBe(false));
    expect(result.current.entry).toBeUndefined();
  });

  test("변경 뒤 다시 묻는 중 → 옛 답 대신 기다림", async () => {
    // "Not in the library" from before the work was added must not offer to add it again.
    const screen = catalog();
    const key = queryKeys.library.lookup("tmdb", "30", "tv");
    client.setQueryData(key, null);
    await client.invalidateQueries({ queryKey: key, refetchType: "none" });
    let answer: (row: typeof harbor) => void = () => {};
    vi.mocked(lookupLibraryRecord).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { result } = ask(screen);
    await waitFor(() => expect(lookupLibraryRecord).toHaveBeenCalled());
    expect(result.current.looking).toBe(true);
    expect(result.current.entry).toBeUndefined();
    answer(harbor);
    await waitFor(() => expect(result.current.entry).toEqual(harbor));
  });

  test("변경 없이 다시 묻는 중(재연결 등) → 지금 답으로 화면과 열린 창 유지", async () => {
    client.setQueryData(queryKeys.library.lookup("tmdb", "30", "tv"), null, { updatedAt: 0 });
    vi.mocked(lookupLibraryRecord).mockReturnValue(new Promise(() => {}));
    const { result } = ask(catalog());
    await waitFor(() => expect(lookupLibraryRecord).toHaveBeenCalled());
    expect(result.current.looking).toBe(false);
  });

  test("묻기 실패 → 기다림 유지와 다시 시도할 오류", async () => {
    vi.mocked(lookupLibraryRecord).mockRejectedValue(new ApiError("서버에 연결하지 못했습니다", 503));
    const { result } = ask(catalog());
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.looking).toBe(true);
  });

  test("제공처 화면이 아님 → 묻지 않음", () => {
    const { result } = ask({ kind: "home" });
    expect(result.current.looking).toBe(false);
    expect(lookupLibraryRecord).not.toHaveBeenCalled();
  });
});
