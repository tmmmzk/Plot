import { ko } from "../src/i18n/ko";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { DialogFrame } from "../src/components/dialog/DialogFrame";
import { DialogPresence } from "../src/components/dialog/DialogPresence";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

type FrameProps = Partial<ComponentProps<typeof DialogFrame>>;
const onClose = vi.fn();
beforeEach(() => onClose.mockReset());

function frame(props: FrameProps = {}) {
  return (
    <DialogFrame onClose={onClose} title="리스트 수정" {...props}>
      <input aria-label="제목" defaultValue="제목" />
      <button data-dialog-close type="button">취소</button>
    </DialogFrame>
  );
}
function open(props: FrameProps = {}) {
  const view = render(<DialogPresence>{frame(props)}</DialogPresence>);
  return { update: (child: ReactNode) => view.rerender(<DialogPresence>{child}</DialogPresence>) };
}
const panel = () => document.querySelector<HTMLElement>("[role=dialog]")!;
const question = () => document.querySelector<HTMLElement>("[role=alertdialog]");
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const pressClose = () => fireEvent.click(document.querySelector<HTMLElement>("[role=dialog] [aria-label='닫기']")!);
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("창 틀", () => {
  test("DialogPresence 밖 → 바로 오류", () => {
    // React and jsdom both report the thrown error; the test only needs it thrown.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const quiet = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener("error", quiet);
    expect(() => render(frame())).toThrow(/DialogPresence/);
    window.removeEventListener("error", quiet);
  });

  test("autoFocus 입력칸 → 열릴 때 포커스가 창이 아니라 그 칸에 남음", () => {
    render(
      <DialogPresence>
        <DialogFrame onClose={onClose} title="보안 인증">
          <input aria-label="현재 비밀번호" autoFocus />
        </DialogFrame>
      </DialogPresence>
    );
    expect(screen.getByLabelText("현재 비밀번호")).toHaveFocus();
  });

  test("제목만 바뀜 → 단계 전환 모션 없음, 단계가 바뀜 → 모션", () => {
    const view = open({ stage: "details", title: "인물" });
    expect(panel()).not.toHaveClass("stageTransitioning");
    view.update(frame({ stage: "details", title: "가상 인물" }));
    expect(panel()).not.toHaveClass("stageTransitioning");
    view.update(frame({ stage: "crop", title: "가상 인물" }));
    expect(panel()).toHaveClass("stageTransitioning");
  });
});

describe("닫기 요청", () => {
  test("변경 없음 → 바로 닫음", () => {
    open();
    pressClose();
    expect(onClose).toHaveBeenCalledOnce();
    expect(question()).toBeNull();
  });

  test("변경 있음 → 묻고, 입력은 그대로", () => {
    open({ dirty: true });
    pressClose();
    expect(onClose).not.toHaveBeenCalled();
    expect(question()).not.toBeNull();
    expect(screen.getByLabelText("제목")).toHaveValue("제목");
  });

  test("변경 있음 + 저장하지 않고 닫기 → 닫음", () => {
    open({ dirty: true });
    pressClose();
    fireEvent.click(within(question()!).getByRole("button", { name: ko.common.dialogFrame.close }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  test("묻는 동안 → 아래 창 입력 막음, 계속 편집 → 확인창만 닫고 다시 풂", () => {
    open({ dirty: true });
    pressClose();
    expect(panel()).toHaveAttribute("inert");
    press("계속 편집");
    pass(180);
    expect(question()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(panel()).not.toHaveAttribute("inert");
  });

  test("계속 편집 직후 다시 닫기 → 새 확인창이 포커스, 이전 확인창 타이머는 새 창을 안 닫음", () => {
    open({ dirty: true });
    pressClose();
    press("계속 편집");
    pass(50);
    pressClose();
    expect(question()).toContainElement(document.activeElement as HTMLElement);
    expect(panel()).toHaveAttribute("inert");
    pass(180);
    expect(question()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  test.each<[string, () => void]>([
    ["Esc", () => fireEvent.keyDown(screen.getByLabelText("제목"), { key: "Escape" })],
    ["배경 클릭", () => fireEvent.mouseDown(document.querySelector("[role=presentation]")!)],
    ["data-dialog-close 버튼", () => press("취소")]
  ])("변경 있음 + %s → 같은 확인", (_, request) => {
    open({ dirty: true });
    request();
    expect(question()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  test("직접 닫지 않는 창 → 닫기 버튼 없음, Esc와 배경 클릭 무시, data-dialog-close 버튼만 닫음", () => {
    open({ dismissible: false });
    expect(document.querySelector("[role=dialog] [aria-label='닫기']")).toBeNull();
    fireEvent.keyDown(screen.getByLabelText("제목"), { key: "Escape" });
    fireEvent.mouseDown(document.querySelector("[role=presentation]")!);
    expect(onClose).not.toHaveBeenCalled();
    press("취소");
    expect(onClose).toHaveBeenCalledOnce();
  });

  test("저장 중 → 닫기 무시", () => {
    open({ dirty: true, closeDisabled: true });
    pressClose();
    expect(onClose).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });

  test("다른 창으로 바뀌는 중 → 닫기와 배경 클릭 무시", () => {
    const view = open();
    view.update(<DialogFrame key="other" onClose={() => {}} title="다른 창"><p>다른 내용</p></DialogFrame>);
    pressClose();
    fireEvent.mouseDown(document.querySelector("[role=presentation]")!);
    expect(onClose).not.toHaveBeenCalled();
  });

  test("닫히는 중 + 변경 있음 → 다시 묻지 않음", () => {
    const view = open({ dirty: true });
    view.update(null);
    pressClose();
    expect(onClose).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });
});

// A focused button that turns itself off leaves focus on the page; jsdom does not move it, so blur stands in.
describe("포커스가 페이지로 빠진 뒤", () => {
  const dropFocus = () => (document.activeElement as HTMLElement).blur();

  test("Esc → 닫기 요청", () => {
    open();
    dropFocus();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  test("Tab → 포커스가 창 안으로", () => {
    open();
    dropFocus();
    fireEvent.keyDown(document.body, { key: "Tab" });
    // jsdom lays nothing out, so the trap finds no visible control and takes the panel itself.
    expect(panel().contains(document.activeElement)).toBe(true);
  });

  test("묻는 중 → 아래 창은 Esc로 닫지 않음", () => {
    open({ dirty: true });
    pressClose();
    dropFocus();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  test("창 밖 다른 칸에 포커스 → 무시", () => {
    open();
    const outside = document.body.appendChild(document.createElement("input"));
    outside.focus();
    fireEvent.keyDown(outside, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    outside.remove();
  });
});

describe("창이 묻는 질문", () => {
  const onCancel = vi.fn();
  beforeEach(() => onCancel.mockReset());
  const ask = (overrides: Record<string, unknown> = {}) => ({
    confirmLabel: "시청 기록 삭제", description: "시청 기록을 삭제합니다.", title: "시청 기록 삭제", onCancel, onConfirm() {}, ...overrides
  });

  test("질문 → 위에 한 겹, 아래 창은 입력 막고 닫지 않음", () => {
    open({ question: ask() });
    expect(question()).not.toBeNull();
    expect(panel()).toHaveAttribute("inert");
    expect(screen.getByLabelText("제목")).toBeInTheDocument();
    pressClose();
    expect(onClose).not.toHaveBeenCalled();
  });

  test("질문이 사라짐 → 닫힘 모션 뒤 치우고 아래 창 입력 다시 받음", () => {
    const view = open({ question: ask() });
    view.update(frame({ question: null }));
    expect(panel()).not.toHaveAttribute("inert");
    pass(180);
    expect(question()).toBeNull();
  });

  test("실행 중인 질문 → Esc와 바깥 클릭으로 취소 안 됨", () => {
    open({ question: ask({ loading: true }) });
    fireEvent.keyDown(question()!, { key: "Escape" });
    const backdrops = document.querySelectorAll("[role=presentation]");
    fireEvent.mouseDown(backdrops[backdrops.length - 1]);
    expect(onCancel).not.toHaveBeenCalled();
  });

  test("실행 중 아님 + Esc → 취소", () => {
    open({ question: ask() });
    fireEvent.keyDown(question()!, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  test("닫히는 중에 다시 물음 → 새 질문이 포커스, 이전 타이머는 새 질문을 안 치움", () => {
    const view = open({ question: ask() });
    view.update(frame({ question: null }));
    pass(50);
    view.update(frame({ question: ask({ title: "활동 기록 삭제" }) }));
    expect(question()).toContainElement(document.activeElement as HTMLElement);
    pass(180);
    expect(document.querySelectorAll("[role=alertdialog]")).toHaveLength(1);
  });
});
