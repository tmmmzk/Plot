import { describe, expect, test, vi } from "vitest";

import { PartialSaveError, runOrderedSave } from "../src/lib/orderedSave";

type List = { title: string; cover: string };
const saved: List = { title: "기존 제목", cover: "기존 표지" };

describe("순서 있는 저장", () => {
  test("둘째 단계 실패 → 첫 단계 결과와 완료 단계를 담아 실패", async () => {
    const failure = runOrderedSave(saved, [
      { key: "details", run: async (current: List) => ({ ...current, title: "새 제목" }) },
      { key: "cover", run: async () => { throw new Error("표지 저장 실패"); } }
    ]);
    await expect(failure).rejects.toBeInstanceOf(PartialSaveError);
    await expect(failure).rejects.toMatchObject({ message: "표지 저장 실패", savedValue: { title: "새 제목" }, completedSteps: ["details"] });
  });

  test("남은 단계만 다시 저장 → 앞 단계는 다시 부르지 않음", async () => {
    const details = vi.fn(async (current: List) => ({ ...current, title: "새 제목" }));
    const error: unknown = await runOrderedSave(saved, [
      { key: "details", run: details },
      { key: "cover", run: async () => { throw new Error("표지 저장 실패"); } }
    ]).catch((caught: unknown) => caught);
    if (!(error instanceof PartialSaveError)) throw new Error("부분 저장 실패가 아님");
    const retried = await runOrderedSave(error.savedValue as List, [{ key: "cover", run: async (current: List) => ({ ...current, cover: "새 표지" }) }]);
    expect(details).toHaveBeenCalledOnce();
    expect(retried.value).toEqual({ title: "새 제목", cover: "새 표지" });
  });
});
