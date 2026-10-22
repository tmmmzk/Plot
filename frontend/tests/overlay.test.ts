import { afterEach, describe, expect, test, vi } from "vitest";

import { acquireBodyScrollLock, trapOverlayTab } from "../src/lib/overlay";

afterEach(() => {
  document.body.innerHTML = "";
  document.body.style.overflow = "";
});

describe("스크롤 잠금", () => {
  test("겹친 오버레이 → 마지막 잠금이 풀릴 때 원래 스크롤로", () => {
    document.body.style.overflow = "auto";
    const releaseMenu = acquireBodyScrollLock(document);
    const releaseDialog = acquireBodyScrollLock(document);
    expect(document.body.style.overflow).toBe("hidden");
    releaseMenu();
    expect(document.body.style.overflow).toBe("hidden");
    releaseDialog();
    expect(document.body.style.overflow).toBe("auto");
  });

  test("같은 잠금을 두 번 풂 → 한 번만 셈", () => {
    document.body.style.overflow = "auto";
    const releaseMenu = acquireBodyScrollLock(document);
    const releaseDialog = acquireBodyScrollLock(document);
    releaseMenu();
    releaseMenu();
    expect(document.body.style.overflow).toBe("hidden");
    releaseDialog();
    expect(document.body.style.overflow).toBe("auto");
  });
});

describe("Tab 순환", () => {
  function overlay() {
    // jsdom lays nothing out, so every element would read as hidden; these two are on screen.
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    document.body.innerHTML = `<div tabindex="-1" id="overlay"><button>처음</button><button>끝</button></div>`;
    const container = document.getElementById("overlay")!;
    const [first, last] = container.querySelectorAll("button");
    return { container, first, last };
  }
  const tab = (shiftKey = false) => ({ key: "Tab", shiftKey, preventDefault: vi.fn() });

  test("끝에서 Tab → 처음으로", () => {
    const { container, first, last } = overlay();
    last.focus();
    const event = tab();
    trapOverlayTab(container, event);
    expect(first).toHaveFocus();
    expect(event.preventDefault).toHaveBeenCalled();
  });

  test("처음에서 Shift+Tab → 끝으로", () => {
    const { container, first, last } = overlay();
    first.focus();
    trapOverlayTab(container, tab(true));
    expect(last).toHaveFocus();
  });
});
