import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { Popover, usePopover } from "../src/components/ui";
import { findOpenPopover } from "./popover";

function Card() {
  const popover = usePopover();
  return (
    <div {...popover.root}>
      <button {...popover.button}>카드</button>
      {popover.mounted && <Popover label="내용" panel={popover.panel}>내용</Popover>}
    </div>
  );
}

test("닫히는 동작이 끝나는 순간 다시 누름 → 팝오버가 열림", async () => {
  render(<Card />);
  const card = screen.getByRole("button", { name: "카드" });
  fireEvent.click(card);
  const panel = await findOpenPopover("내용");
  fireEvent.keyDown(panel, { key: "Escape" });
  expect(card.getAttribute("aria-expanded")).toBe("false");

  // The motion's end and the press land together, before React draws either.
  act(() => {
    panel.dispatchEvent(Object.assign(new Event("transitionend", { bubbles: true }), { propertyName: "transform" }));
    fireEvent.click(card);
  });

  expect(card.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("dialog", { name: "내용" }).hasAttribute("inert")).toBe(false);
});
