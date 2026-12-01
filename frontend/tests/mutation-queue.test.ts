import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";

import { restartReadings, readAgainWhenSettled } from "../src/lib/mutationQueue";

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
