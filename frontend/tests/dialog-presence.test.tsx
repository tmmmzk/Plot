import { act, render, screen } from "@testing-library/react";
import { type ReactNode, useContext, useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { DialogPresenceContext } from "../src/components/dialog/dialogPresenceContext";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

// A dialog that shows its name and whether the presence is letting it leave.
function Probe({ name }: { name: string }) {
  const state = useContext(DialogPresenceContext);
  return <p data-leaving={state?.leaving ?? ""}>{name}</p>;
}
function presence(child: ReactNode) {
  const view = render(<DialogPresence>{child}</DialogPresence>);
  return { update: (next: ReactNode) => view.rerender(<DialogPresence>{next}</DialogPresence>) };
}
const shown = () => screen.queryAllByRole("paragraph").map((probe) => [probe.textContent, probe.dataset.leaving]);
const backdrop = () => document.querySelector<HTMLElement>("[role=presentation]");
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("다이얼로그 등장/퇴장", () => {
  test("닫음 → 닫힘 모션 180ms 동안 남았다가 사라짐", () => {
    const view = presence(<Probe key="a" name="a" />);
    view.update(null);
    expect(shown()).toEqual([["a", "close"]]);
    expect(backdrop()?.className).toMatch(/closing/);
    pass(179);
    expect(shown()).toEqual([["a", "close"]]);
    pass(1);
    expect(backdrop()).toBeNull();
  });

  test("다른 다이얼로그로 바꿈 → 배경은 그대로, 이전 패널이 나간 뒤 엶", () => {
    const view = presence(<Probe key="a" name="a" />);
    view.update(<Probe key="b" name="b" />);
    expect(shown()).toEqual([["a", "swap"]]);
    expect(backdrop()?.className).not.toMatch(/closing/);
    pass(100);
    expect(shown()).toEqual([["b", ""]]);
    expect(document.querySelectorAll("[role=presentation]")).toHaveLength(1);
  });

  test("닫히는 중에 다시 엶 → 교체로 바꾸고 새로 엶", () => {
    const view = presence(<Probe key="a-1" name="a" />);
    view.update(null);
    pass(50);
    view.update(<Probe key="a-2" name="다시 연 a" />);
    expect(shown()).toEqual([["a", "swap"]]);
    expect(backdrop()?.className).not.toMatch(/closing/);
    pass(100);
    expect(shown()).toEqual([["다시 연 a", ""]]);
  });

  test("같은 key → 닫지 않고 새 props로 갱신", () => {
    const view = presence(<Probe key="a" name="a" />);
    view.update(<Probe key="a" name="바뀐 a" />);
    expect(shown()).toEqual([["바뀐 a", ""]]);
  });

  test("key 없이 다른 컴포넌트 → 이전 다이얼로그가 나간 뒤 엶", () => {
    const First = () => <p>첫째</p>;
    const Second = () => <p>둘째</p>;
    const view = presence(<First />);
    view.update(<Second />);
    expect(shown().map(([name]) => name)).toEqual(["첫째"]);
    pass(100);
    expect(shown().map(([name]) => name)).toEqual(["둘째"]);
  });

  describe("같은 key로 다시 엶 → 이전 상태 없이 새로 마운트", () => {
    let mounts = 0;
    function Form() {
      useState(() => { mounts += 1; });
      return <p>폼</p>;
    }
    beforeEach(() => { mounts = 0; });

    test("닫힌 뒤", () => {
      const view = presence(<Form key="form" />);
      view.update(null);
      pass(180);
      view.update(<Form key="form" />);
      expect(mounts).toBe(2);
    });

    test("닫히는 중", () => {
      const view = presence(<Form key="form" />);
      view.update(null);
      pass(50);
      view.update(<Form key="form" />);
      pass(100);
      expect(mounts).toBe(2);
    });
  });

  test("다이얼로그가 정한 배경 클래스 → 닫히는 동안에도 유지", () => {
    function Sheet() {
      const state = useContext(DialogPresenceContext);
      useLayoutEffect(() => { if (!state?.leaving) state?.setBackdropClassName("sheetBackdrop"); }, [state]);
      return <p>시트</p>;
    }
    const view = presence(<Sheet />);
    expect(backdrop()?.className).toMatch(/sheetBackdrop/);
    view.update(null);
    expect(backdrop()?.className).toMatch(/sheetBackdrop/);
    expect(backdrop()?.className).toMatch(/closing/);
  });
});
