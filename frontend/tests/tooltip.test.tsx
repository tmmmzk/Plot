import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { OverflowText } from "../src/components/ui/OverflowText";
import { Tooltip } from "../src/components/ui/Tooltip";

// jsdom cannot tell keyboard focus from a click's, so each test says which focus it gives.
let keyboardFocus = false;
beforeEach(() => {
  vi.useFakeTimers();
  keyboardFocus = false;
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
    return selector === ":focus-visible" ? keyboardFocus : matches.call(this, selector);
  });
});
afterEach(() => {
  vi.useRealTimers();
});

const open = () => {
  const tooltip = screen.queryByRole("tooltip", { hidden: true });
  return Boolean(tooltip && !tooltip.className.includes("isClosing"));
};
const wait = () => act(() => { vi.runAllTimers(); });
function on(trigger: HTMLElement) {
  return {
    enter: (pointerType = "mouse") => fireEvent.pointerEnter(trigger, { pointerType }),
    leave: (pointerType = "mouse") => fireEvent.pointerLeave(trigger, { pointerType }),
    press: (pointerType = "mouse") => fireEvent.pointerDown(trigger, { pointerType }),
    tap: (pointerType = "touch") => {
      fireEvent.pointerDown(trigger, { pointerType });
      fireEvent.click(trigger);
    },
    focus: (keyboard: boolean) => {
      keyboardFocus = keyboard;
      fireEvent.focus(trigger);
    }
  };
}
const dateTooltip = (toggleOnTouch = false) => {
  render(<Tooltip content="날짜" toggleOnTouch={toggleOnTouch}>{(props) => <button {...props} type="button">날짜 보기</button>}</Tooltip>);
  return on(screen.getByRole("button", { name: "날짜 보기" }));
};

describe("툴팁", () => {
  test("마우스 올림 → 잠시 뒤 열림, 떠남 → 닫힘", async () => {
    const trigger = dateTooltip();
    trigger.enter();
    await wait();
    expect(open()).toBe(true);
    trigger.leave();
    await wait();
    expect(open()).toBe(false);
  });

  test("누름 → 열리려던 툴팁 취소, 클릭 포커스로도 안 열림", async () => {
    const trigger = dateTooltip();
    trigger.enter();
    trigger.press();
    trigger.focus(false);
    await wait();
    expect(open()).toBe(false);
  });

  test("열린 툴팁 누름 → 닫힘", async () => {
    const trigger = dateTooltip();
    trigger.enter();
    await wait();
    trigger.press();
    expect(open()).toBe(false);
  });

  test("키보드 포커스 → 바로 열림", () => {
    dateTooltip().focus(true);
    expect(open()).toBe(true);
  });

  test("터치로 올림 → 열리지 않음", async () => {
    const trigger = dateTooltip();
    trigger.enter("touch");
    await wait();
    expect(open()).toBe(false);
  });
});

describe("터치로 여닫는 툴팁", () => {
  test("탭 → 열림, 손을 떼도 유지", async () => {
    const trigger = dateTooltip(true);
    trigger.tap();
    trigger.leave("touch");
    await wait();
    expect(open()).toBe(true);
  });

  test("다시 탭 → 닫힘", () => {
    const trigger = dateTooltip(true);
    trigger.tap();
    trigger.tap();
    expect(open()).toBe(false);
  });

  test("바깥 탭 → 닫힘", () => {
    dateTooltip(true).tap();
    fireEvent.pointerDown(document.body);
    expect(open()).toBe(false);
  });

  test("Esc → 닫힘", () => {
    dateTooltip(true).focus(true);
    expect(open()).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(open()).toBe(false);
  });

  test("마우스 클릭 → 고정하지 않음, 떠나면 닫힘", async () => {
    const trigger = dateTooltip(true);
    trigger.enter();
    await wait();
    trigger.press();
    fireEvent.click(screen.getByRole("button", { name: "날짜 보기" }));
    expect(open()).toBe(true);
    trigger.leave();
    await wait();
    expect(open()).toBe(false);
  });
});

describe("잘린 글자 툴팁", () => {
  function title(clipped: boolean) {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(clipped ? 200 : 100);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    render(<button type="button"><OverflowText focusParent tooltip="전체 제목">전체 제목</OverflowText></button>);
    return { text: on(screen.getByText("전체 제목")), parent: on(screen.getByRole("button")) };
  }

  test("다 보임 → 올려도 안 열림", async () => {
    title(false).text.enter();
    await wait();
    expect(open()).toBe(false);
  });

  test("잘림 → 올리면 열림", async () => {
    title(true).text.enter();
    await wait();
    expect(open()).toBe(true);
  });

  test("잘림 + 부모 버튼 키보드 포커스 → 바로 열림", () => {
    title(true).parent.focus(true);
    expect(open()).toBe(true);
  });

  test("잘림 + 부모 버튼 클릭 → 열리려던 툴팁 취소", async () => {
    const { text, parent } = title(true);
    text.enter();
    parent.press();
    parent.focus(false);
    await wait();
    expect(open()).toBe(false);
  });
});
