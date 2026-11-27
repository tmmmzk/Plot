import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { ApiError } from "../src/api/client";
import { getLibraryRecordAt } from "../src/api/library";
import type { Screen } from "../src/app/routing";
import { rememberRecordAddress, screenAddress, useDetailEntry } from "../src/app/useDetailEntry";
import { queryKeys } from "../src/lib/queryKeys";
import { libraryRecord, searchResult } from "./factories";

vi.mock("../src/api/library", async (original) => ({
  ...await original<typeof import("../src/api/library")>(),
  getLibraryRecordAt: vi.fn()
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
