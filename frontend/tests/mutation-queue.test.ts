import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";

import { putChanged, restartReadings, readAgainWhenSettled } from "../src/lib/mutationQueue";

afterEach(() => onlineManager.setOnline(true));

test("연결이 끊겨 멈춘 읽기를 붙잡음 → 연결이 돌아와도 바꾸기가 끝날 때까지 읽지 않고, 끝난 뒤 다시 읽음", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Mounted, the client resumes paused readings once the connection comes back.
  client.mount();
  const read = vi.fn().mockResolvedValue("새 값");
  client.setQueryData(["값"], "옛 값");
  const unsubscribe = new QueryObserver(client, { queryKey: ["값"], queryFn: read, staleTime: Infinity }).subscribe(() => {});
  onlineManager.setOnline(false);
  void client.refetchQueries({ queryKey: ["값"] });
  expect(client.getQueryState(["값"])?.fetchStatus).toBe("paused");

  let land = () => {};
  const change = client.getMutationCache().build(client, {
    mutationKey: ["바꾸기"],
    networkMode: "always",
    mutationFn: () => new Promise<string>((resolve) => { land = () => resolve("바꿈"); }),
    onMutate: () => restartReadings(client, ["바꾸기"], ["값"])
  }).execute(undefined);
  await vi.waitFor(() => expect(client.getQueryState(["값"])?.fetchStatus).toBe("idle"));

  onlineManager.setOnline(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(read).not.toHaveBeenCalled();

  land();
  await change;
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(client.getQueryData(["값"])).toBe("새 값"));
  unsubscribe();
  client.unmount();
});

test("바꾸기가 없을 때 다시 읽기를 부탁함 → 바로 읽음", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const read = vi.fn().mockResolvedValue("새 값");
  client.setQueryData(["값"], "옛 값");
  const unsubscribe = new QueryObserver(client, { queryKey: ["값"], queryFn: read, staleTime: Infinity }).subscribe(() => {});
  readAgainWhenSettled(client, ["바꾸기"], ["값"]);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  unsubscribe();
});

// Settles the promise chains a late answer starts.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("읽기가 오는 중 저장 응답을 넣음 → 응답이 바로 들어가 늦게 온 그 읽기에 덮이지 않고, 한 번 더 읽은 값으로 끝남", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let answerOld!: (value: string) => void;
  let answerNext!: (value: string) => void;
  const read = vi.fn<() => Promise<string>>()
    .mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve; }))
    .mockReturnValueOnce(new Promise((resolve) => { answerNext = resolve; }));
  client.setQueryData(["값"], "옛 값");
  const unsubscribe = new QueryObserver(client, { queryKey: ["값"], queryFn: read, staleTime: Infinity }).subscribe(() => {});
  void client.refetchQueries({ queryKey: ["값"] });

  await putChanged(client, ["값"], () => "저장한 값");
  expect(client.getQueryData(["값"])).toBe("저장한 값");
  answerOld("옛 값");
  await settle();
  expect(client.getQueryData(["값"])).toBe("저장한 값");

  answerNext("다른 변경까지 담긴 값");
  await vi.waitFor(() => expect(client.getQueryData(["값"])).toBe("다른 변경까지 담긴 값"));
  expect(read).toHaveBeenCalledTimes(2);
  unsubscribe();
});

test("화면에 없는 query의 읽기가 오는 중 저장 응답을 넣음 → 늦게 온 그 읽기가 응답을 덮지 않고, 다시 열 때 읽음", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let answerOld: (value: string) => void = () => {};
  client.setQueryData(["값"], "옛 값");
  client.fetchQuery({ queryKey: ["값"], queryFn: () => new Promise<string>((resolve) => { answerOld = resolve; }) }).catch(() => {});

  await putChanged(client, ["값"], () => "저장한 값");
  answerOld("옛 값");
  await settle();

  expect(client.getQueryData(["값"])).toBe("저장한 값");
  expect(client.getQueryState(["값"])?.isInvalidated).toBe(true);
});

test("읽는 중이 아닐 때 저장 응답을 넣음 → 다시 읽지 않음", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const read = vi.fn().mockResolvedValue("서버 값");
  client.setQueryData(["값"], "옛 값");
  const unsubscribe = new QueryObserver(client, { queryKey: ["값"], queryFn: read, staleTime: Infinity }).subscribe(() => {});

  await putChanged(client, ["값"], () => "저장한 값");
  await settle();

  expect(read).not.toHaveBeenCalled();
  expect(client.getQueryData(["값"])).toBe("저장한 값");
  unsubscribe();
});
