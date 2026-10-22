import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, test } from "vitest";

import { preferencesMutationScope } from "../src/lib/preferences";
import { queryKeys } from "../src/lib/queryKeys";

type Preferences = { theme: string; date_format: string };
type Request = { patch: Partial<Preferences>; succeed: () => void; fail: () => void };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

let client: QueryClient;
afterEach(() => client.clear());

// Two screens that each save a preference, with a server that answers when the test says.
function screens() {
  client = new QueryClient();
  const requests: Request[] = [];
  let saved: Preferences = { theme: "light", date_format: "yyyy-mm-dd" };
  client.setQueryData(queryKeys.preferences, saved);
  const save = (patch: Partial<Preferences>) => new MutationObserver(client, {
    scope: preferencesMutationScope,
    mutationFn: (sent: Partial<Preferences>) => new Promise<Preferences>((resolve, reject) => requests.push({
      patch: sent,
      succeed() { saved = { ...saved, ...sent }; resolve({ ...saved }); },
      fail() { reject(new Error("네트워크 실패")); }
    })),
    onSuccess: (updated) => client.setQueryData(queryKeys.preferences, updated)
  }).mutate(patch);
  return { requests, save };
}

describe("여러 화면의 설정 저장", () => {
  test("앞 저장이 끝나기 전 → 다음 저장은 기다림", async () => {
    const { requests, save } = screens();
    void save({ date_format: "yyyy.mm.dd" });
    void save({ theme: "dark" }).catch(() => {});
    await tick();
    expect(requests.map((request) => request.patch)).toEqual([{ date_format: "yyyy.mm.dd" }]);
  });

  test("앞 저장 성공 → 다음 저장, 두 변경 모두 남음", async () => {
    const { requests, save } = screens();
    const earlier = save({ date_format: "yyyy.mm.dd" });
    const latest = save({ theme: "dark" });
    await tick();
    requests[0].succeed();
    await earlier;
    await tick();
    requests[1].succeed();
    await latest;
    expect(client.getQueryData(queryKeys.preferences)).toEqual({ theme: "dark", date_format: "yyyy.mm.dd" });
  });

  test("앞 저장 실패 → 다음 저장은 막히지 않음", async () => {
    const { requests, save } = screens();
    const earlier = save({ date_format: "yyyy.mm.dd" });
    const latest = save({ theme: "dark" });
    await tick();
    requests[0].fail();
    await expect(earlier).rejects.toThrow("네트워크 실패");
    await tick();
    requests[1].succeed();
    await latest;
    expect(client.getQueryData(queryKeys.preferences)).toEqual({ theme: "dark", date_format: "yyyy-mm-dd" });
  });
});
