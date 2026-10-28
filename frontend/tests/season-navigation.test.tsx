import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { SeasonNavigation } from "../src/features/detail/SeasonNavigation";
import { SeasonRail } from "../src/features/detail/StructureContent";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { StructureGroup } from "../src/types/library";

const group = (number: number, title = "공급자 시즌명"): StructureGroup => ({
  id: String(number), number, title, description: "", poster_url: "", item_count: 8
});

test("시즌 목록을 번호순으로 열고 선택하면 해당 시즌으로 전환", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<SeasonNavigation groups={[group(3, "2기: 다른 이야기"), group(0), group(1)]} season="1" onChange={onChange} />);
  await user.click(screen.getByRole("button", { name: "시즌 선택: 시즌 1" }));
  const menu = await screen.findByRole("dialog", { name: "시즌 선택" });
  expect(within(menu).getAllByRole("button").map((option) => option.textContent)).toEqual(["시즌 0", "시즌 1", "시즌 3"]);
  expect(within(menu).getByRole("button", { name: "시즌 1" })).toHaveFocus();
  await user.click(within(menu).getByRole("button", { name: "시즌 3" }));
  expect(onChange).toHaveBeenCalledWith("3");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("목록의 키보드 이동과 Escape 닫기 → 트리거로 포커스 복귀", async () => {
  const user = userEvent.setup();
  render(<SeasonNavigation groups={[group(0), group(1), group(3)]} season="1" onChange={vi.fn()} />);
  const trigger = screen.getByRole("button", { name: "시즌 선택: 시즌 1" });
  await user.click(trigger);
  const menu = await screen.findByRole("dialog", { name: "시즌 선택" });
  await user.keyboard("{ArrowDown}");
  expect(within(menu).getByRole("button", { name: "시즌 3" })).toHaveFocus();
  await user.keyboard("{Home}");
  expect(within(menu).getByRole("button", { name: "시즌 0" })).toHaveFocus();
  await user.keyboard("{End}{ArrowUp}");
  expect(within(menu).getByRole("button", { name: "시즌 1" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test("현재 시즌 선택은 이동 없이 닫히고, 바깥 클릭도 목록을 닫음", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<><SeasonNavigation groups={[group(1), group(2)]} season="1" onChange={onChange} /><button>바깥</button></>);
  const trigger = screen.getByRole("button", { name: "시즌 선택: 시즌 1" });
  await user.click(trigger);
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "시즌 1" }));
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.click(trigger);
  await screen.findByRole("dialog");
  await user.click(screen.getByRole("button", { name: "바깥" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test.each([{ groups: [] }, { groups: [group(2)] }])("전환할 다른 시즌이 없음 → 번호만 보이고 목록은 열리지 않음", async ({ groups }) => {
  render(<SeasonNavigation groups={groups} season="2" onChange={vi.fn()} />);
  const trigger = screen.getByRole("button", { name: "시즌 선택: 시즌 2" });
  expect(trigger).toBeDisabled();
  await userEvent.click(trigger);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("시즌 레일의 이름이 작품명과 같음 → 카드에는 공급자 번호를 표시", async () => {
  const onOpen = vi.fn();
  render(<SeasonRail groups={[group(2, "가상 작품명")]} posterUrl="" preferences={defaultPreferences} onOpen={onOpen} />);
  await userEvent.click(screen.getByRole("button", { name: "시즌 2: 8개 에피소드" }));
  expect(onOpen).toHaveBeenCalledWith("2");
  expect(screen.queryByText("가상 작품명")).not.toBeInTheDocument();
});
