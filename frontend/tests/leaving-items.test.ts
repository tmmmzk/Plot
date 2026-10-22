import { act, renderHook } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { useLeavingItems } from "../src/lib/leavingItems";

function list(initial: string[]) {
  const view = renderHook(({ items }) => useLeavingItems(items, (item) => item), { initialProps: { items: initial } });
  return {
    set: (items: string[]) => view.rerender({ items }),
    finish: (key: string) => act(() => view.result.current[1](key)),
    shown: () => view.result.current[0].map(({ item, leaving }) => leaving ? `${item}(나감)` : item),
    added: () => view.result.current[0].filter((entry) => entry.added && !entry.leaving).map((entry) => entry.item)
  };
}

describe("나가는 항목", () => {
  test("빠진 항목 → 제자리에 나가는 중으로 남음", () => {
    const view = list(["a", "b", "c"]);
    view.set(["a", "c"]);
    expect(view.shown()).toEqual(["a", "b(나감)", "c"]);
  });

  test("나가는 중 새 항목 → 나가는 항목은 제자리 유지", () => {
    const view = list(["a", "b", "c"]);
    view.set(["a", "c"]);
    view.set(["a", "c", "d"]);
    expect(view.shown()).toEqual(["a", "b(나감)", "c", "d"]);
  });

  test("finish → 목록에서 빠짐", () => {
    const view = list(["a", "b", "c"]);
    view.set(["a", "c"]);
    view.finish("b");
    expect(view.shown()).toEqual(["a", "c"]);
  });

  test("나가는 중 다시 추가 → 남고, 늦은 finish 무시", () => {
    const view = list(["a", "b"]);
    view.set(["a"]);
    view.set(["a", "b"]);
    expect(view.shown()).toEqual(["a", "b"]);
    view.finish("b");
    expect(view.shown()).toEqual(["a", "b"]);
  });

  test("처음부터 있던 항목 → 들어오는 효과 없음", () => {
    expect(list(["a", "b"]).added()).toEqual([]);
  });

  test("나중에 추가된 항목 → 들어오는 효과, 다시 들어온 항목도", () => {
    const view = list(["a", "b"]);
    view.set(["a", "b", "c"]);
    expect(view.added()).toEqual(["c"]);
    view.set(["a", "c"]);
    view.set(["a", "b", "c"]);
    expect(view.added()).toEqual(["b", "c"]);
  });
});
