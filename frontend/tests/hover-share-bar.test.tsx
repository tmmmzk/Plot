import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { HoverShareBar } from "../src/components/charts/HoverShareBar";

// Three shares laid out at 0–50, 52–80 and 82–100 pixels, with gaps between them.
const shares = [
  { key: "done", label: "완료", value: 50, color: "#7d9182" },
  { key: "doing", label: "진행 중", value: 30, color: "#778a9c" },
  { key: "dropped", label: "그만둠", value: 20, color: "#a68383" }
];
const boxes = [[0, 50], [52, 80], [82, 100]];

function renderBar() {
  const { container } = render(<HoverShareBar data={shares} format={(value, share) => `${value}명 · ${Math.round(share * 100)}%`} />);
  const bar = container.firstElementChild as HTMLElement;
  [...bar.querySelectorAll("span")].forEach((segment, index) => {
    const [left, right] = boxes[index];
    segment.getBoundingClientRect = () => ({ left, right, width: right - left, top: 100, bottom: 108, height: 8, x: left, y: 100, toJSON: () => ({}) });
  });
  return bar;
}

const tooltip = () => document.body.querySelector("[class*=tooltip]");

describe("비율 막대", () => {
  test("마우스 올림 → 그 몫의 이름과 값을 툴팁으로", () => {
    const bar = renderBar();
    fireEvent.pointerMove(bar, { clientX: 60 });
    expect(tooltip()).toHaveTextContent("진행 중30명 · 30%");
  });

  test("몫 사이 틈 → 앞의 몫 유지, 떠남 → 닫힘", () => {
    const bar = renderBar();
    fireEvent.pointerMove(bar, { clientX: 10 });
    fireEvent.pointerMove(bar, { clientX: 51 });
    expect(tooltip()).toHaveTextContent("완료50명 · 50%");
    fireEvent.pointerLeave(bar);
    expect(tooltip()).toBeNull();
  });

  test("빈 몫은 그리지 않음", () => {
    render(<HoverShareBar data={[...shares, { key: "paused", label: "중단", value: 0, color: "#a4a4a4" }]} format={String} />);
    expect(screen.queryByText("중단")).toBeNull();
    expect(document.querySelectorAll("[class*=track] span")).toHaveLength(3);
  });
});
