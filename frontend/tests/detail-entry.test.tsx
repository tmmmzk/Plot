import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { ApiError } from "../src/api/client";
import { getLibraryRecordAt, lookupLibraryRecord } from "../src/api/library";
import type { Screen } from "../src/app/routing";
import { rememberRecordAddress, screenAddress, useCatalogEntry, useDetailEntry } from "../src/app/useDetailEntry";
import { libraryChangeCount, markLibraryChanged } from "../src/lib/libraryChanges";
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

  const lookupKey = queryKeys.library.lookup("tmdb", "30", "tv");
  // An answer as the screen keeps it: the record, and the library change count it was asked under.
  const keep = (record: typeof harbor | null) => client.setQueryData(lookupKey, { record, asked: libraryChangeCount(client) }, { updatedAt: 0 });

  test("보는 중 라이브러리가 바뀜 → 옛 답 대신 기다렸다가 새 답으로", async () => {
    // "Not in the library" from before the work was added must not offer to add it again.
    keep(null);
    let answer: (row: typeof harbor) => void = () => {};
    vi.mocked(lookupLibraryRecord).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { result } = ask(catalog());
    expect(result.current.looking).toBe(false);
    act(() => markLibraryChanged(client));
    expect(result.current.looking).toBe(true);
    void client.invalidateQueries({ queryKey: lookupKey });
    await waitFor(() => expect(lookupLibraryRecord).toHaveBeenCalled());
    answer(harbor);
    await waitFor(() => expect(result.current.entry).toEqual(harbor));
  });

  test("묻기 실패 → 기다림 유지와 다시 시도할 오류", async () => {
    vi.mocked(lookupLibraryRecord).mockRejectedValue(new ApiError("서버에 연결하지 못했습니다", 503));
    const { result } = ask(catalog());
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.looking).toBe(true);
  });

  // Every state of the answer, as one table: an answer read once stands until a change in this tab makes it out of date.
  test.each([
    ["받아 둔 답 없음, 받는 중", "none", "pending", true],
    ["받아 둔 답 없음, 실패", "none", "fail", true],
    ["변경 없음, 다시 받는 중", "kept", "pending", false],
    ["변경 없음, 다시 받기 실패", "kept", "fail", false],
    ["변경 없음, 오프라인", "kept", "offline", false],
    ["변경으로 무효, 다시 받는 중", "changed", "pending", true],
    ["변경으로 무효, 다시 받기 실패", "changed", "fail", true],
    ["변경으로 무효, 오프라인", "changed", "offline", true]
  ] as const)("%s → 기다림 %s", async (_, kept, reading, waits) => {
    if (kept !== "none") keep(null);
    if (kept === "changed") markLibraryChanged(client);
    if (reading === "offline") onlineManager.setOnline(false);
    vi.mocked(lookupLibraryRecord).mockImplementation(() => reading === "fail" ? Promise.reject(new ApiError("서버에 연결하지 못했습니다", 503)) : new Promise(() => {}));
    try {
      const { result } = ask(catalog());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(result.current.looking).toBe(waits);
      // Retry is offered for a failure that stands, not for one kept while the next read waits to go online.
      expect(result.current.error !== null).toBe(reading === "fail" && waits);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test("변경 뒤 다시 묻기가 실패하고 다음 묻기가 오프라인으로 멈춤 → 이전 오류 대신 기다림만", async () => {
    // The failure the query keeps beside its old answer while the next read waits to go online is not offered again.
    keep(null);
    markLibraryChanged(client);
    vi.mocked(lookupLibraryRecord).mockRejectedValue(new ApiError("서버에 연결하지 못했습니다", 503));
    const { result } = ask(catalog());
    await waitFor(() => expect(result.current.error).not.toBeNull());
    onlineManager.setOnline(false);
    try {
      act(() => result.current.onRetry());
      await waitFor(() => expect(result.current.error).toBeNull());
      expect(result.current.looking).toBe(true);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test("제공처 화면이 아님 → 묻지 않음", () => {
    const { result } = ask({ kind: "home" });
    expect(result.current.looking).toBe(false);
    expect(lookupLibraryRecord).not.toHaveBeenCalled();
  });
});
